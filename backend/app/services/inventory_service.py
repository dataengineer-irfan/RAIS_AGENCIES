from decimal import Decimal
from datetime import timezone
from typing import List, Optional
from sqlalchemy import func
from sqlalchemy.orm import Session, joinedload
from app.models.catalogue import Product
from app.models.inventory import StockMovement
from app.models.invoice import Invoice, InvoiceItem
from app.models.order import Order
from app.schemas.inventory import ReceiveStockRequest, AdjustStockRequest, BulkAuditStockRequest
from app.services.sequence_service import SequenceService
from app.services.audit_service import AuditService
from app.services.cost_resolver import build_product_cost_map
from app.services.reporting_service import invalidate_reporting_caches
from app.core.exceptions import EntityNotFoundException, InvalidFinancialOperationException

class InventoryService:

    @staticmethod
    def get_stock_overview(db: Session, category_id: Optional[str] = None, search: Optional[str] = None) -> List[dict]:
        query = db.query(Product).options(joinedload(Product.category)).filter(Product.is_active == True)
        if category_id and category_id != 'ALL':
            query = query.filter(Product.category_id == category_id)
        
        products = query.order_by(Product.name).all()

        last_cost_map = build_product_cost_map(db, products=products)

        results = []
        for p in products:
            curr = Decimal(str(p.current_stock or 0))
            min_thresh = Decimal(str(p.min_stock_alert or 10))
            
            if curr <= 0:
                status = "OUT_OF_STOCK"
            elif curr <= min_thresh:
                status = "LOW_STOCK"
            else:
                status = "IN_STOCK"

            if search:
                s = search.lower()
                if not (s in p.name.lower() or s in p.sku.lower() or s in p.brand.lower()):
                    continue

            base_price = Decimal(str(p.base_price))
            # Authoritative cost: Product.purchase_cost (kept synced on all receipts & edits), else latest inward receipt, else 75% fallback
            recorded_cost = last_cost_map.get(p.id)
            is_estimated = False
            if recorded_cost is not None and recorded_cost > Decimal("0"):
                last_cost = recorded_cost
            else:
                last_cost = (base_price * Decimal("0.75")).quantize(Decimal("0.01"))
                is_estimated = True

            margin_amt = base_price - last_cost
            margin_pct = ((margin_amt / base_price) * 100).quantize(Decimal("0.1")) if base_price > 0 else Decimal("0.0")

            results.append({
                "product_id": p.id,
                "sku": p.sku,
                "name": p.name,
                "category_name": p.category.name if p.category else "Uncategorized",
                "brand": p.brand,
                "packaging_unit": p.packaging_unit,
                "unit_quantity": Decimal(str(p.unit_quantity or 1.00)),
                "hsn_code": p.hsn_code or "1905",
                "current_stock": curr,
                "min_stock_alert": min_thresh,
                "stock_status": status,
                "base_price": base_price,
                "tax_rate": Decimal(str(p.tax_rate)),
                "purchase_cost": last_cost,
                "is_cost_estimated": is_estimated,
                "margin_amount": margin_amt,
                "margin_percent": margin_pct
            })
        return results

    @staticmethod
    def receive_stock(db: Session, req: ReceiveStockRequest, user_id: Optional[str] = None) -> dict:
        # 1. Technical Idempotency Check: Return existing receipt if already processed
        raw_key = getattr(req, "idempotency_key", None)
        clean_key = str(raw_key).strip() if raw_key and str(raw_key).strip() else None
        if clean_key:
            existing_rec = db.query(StockMovement).filter(
                StockMovement.idempotency_key == clean_key
            ).first()
            if existing_rec:
                prod = existing_rec.product or db.query(Product).filter(Product.id == existing_rec.product_id).first()
                return {
                    "success": True,
                    "message": f"Idempotent return: Stock already received under {existing_rec.reference_number}",
                    "receipt_number": existing_rec.reference_number,
                    "product_name": prod.name if prod else "Product",
                    "previous_stock": float(existing_rec.previous_stock),
                    "received_quantity": float(existing_rec.quantity_change),
                    "new_stock": float(existing_rec.new_stock),
                    "unit": existing_rec.unit,
                    "idempotent": True
                }

        # 2. Physical Delivery Duplicate Protection: Check supplier invoice / challan number
        supp_inv = (getattr(req, "supplier_invoice_number", None) or "").strip()
        supp_name = (req.supplier or "").strip()
        if supp_inv and supp_name:
            prior_delivery = db.query(StockMovement).filter(
                StockMovement.product_id == req.product_id,
                StockMovement.movement_type == "RECEIPT",
                StockMovement.supplier.ilike(supp_name),
                StockMovement.supplier_invoice_number == supp_inv
            ).first()
            if prior_delivery:
                raise InvalidFinancialOperationException(
                    f"Duplicate physical delivery blocked: Supplier invoice/challan '{supp_inv}' from '{supp_name}' "
                    f"was already received on {prior_delivery.created_at.strftime('%d-%m-%Y')} "
                    f"(Receipt: {prior_delivery.reference_number})."
                )

        product = db.query(Product).filter(Product.id == req.product_id).populate_existing().with_for_update().first()
        if not product:
            raise EntityNotFoundException("Product", req.product_id)

        qty = Decimal(str(req.quantity))
        prev_stock = Decimal(str(product.current_stock or 0))
        new_stock = prev_stock + qty
        product.current_stock = new_stock

        rec_number = SequenceService.get_next_sequence(db, "REC")

        cost_dec = Decimal(str(req.purchase_cost)) if req.purchase_cost and Decimal(str(req.purchase_cost)) > Decimal("0") else None
        if cost_dec is not None:
            product.purchase_cost = cost_dec

        movement = StockMovement(
            product_id=product.id,
            movement_type="RECEIPT",
            quantity_change=qty,
            previous_stock=prev_stock,
            new_stock=new_stock,
            unit=req.unit or product.packaging_unit,
            purchase_cost=cost_dec,
            supplier=req.supplier,
            supplier_invoice_number=supp_inv if supp_inv else None,
            idempotency_key=clean_key,
            batch_number=req.batch_number,
            expiry_date=req.expiry_date,
            reference_type="RECEIPT",
            reference_number=rec_number,
            reason="Supplier Stock Delivery",
            notes=req.notes,
            created_by_id=user_id
        )
        db.add(movement)

        AuditService.log_action(
            db=db,
            user_id=user_id,
            entity_name="StockMovement",
            entity_id=movement.id,
            action="RECEIVE_STOCK",
            before_state={"current_stock": float(prev_stock)},
            after_state={"current_stock": float(new_stock), "received": float(qty), "reference": rec_number}
        )

        db.commit()
        db.refresh(movement)
        db.refresh(product)
        invalidate_reporting_caches()

        return {
            "success": True,
            "message": f"Successfully received {qty} of {product.name}",
            "receipt_number": rec_number,
            "product_name": product.name,
            "previous_stock": float(prev_stock),
            "received_quantity": float(qty),
            "new_stock": float(new_stock),
            "unit": product.packaging_unit
        }

    @staticmethod
    def batch_receive_stock(db: Session, items: List[ReceiveStockRequest], supplier: Optional[str] = None, notes: Optional[str] = None, user_id: Optional[str] = None) -> dict:
        results = []
        batch_rec_number = SequenceService.get_next_sequence(db, "REC")
        
        for item in items:
            product = db.query(Product).filter(Product.id == item.product_id).populate_existing().with_for_update().first()
            if not product:
                continue
            qty = Decimal(str(item.quantity))
            if qty <= 0:
                continue
            prev_stock = Decimal(str(product.current_stock or 0))
            new_stock = prev_stock + qty
            product.current_stock = new_stock
            
            cost_dec = Decimal(str(item.purchase_cost)) if item.purchase_cost and Decimal(str(item.purchase_cost)) > Decimal("0") else None
            if cost_dec is not None:
                product.purchase_cost = cost_dec

            movement = StockMovement(
                product_id=product.id,
                movement_type="RECEIPT",
                quantity_change=qty,
                previous_stock=prev_stock,
                new_stock=new_stock,
                unit=product.packaging_unit or "1 KG PACKET",
                purchase_cost=cost_dec,
                supplier=supplier or item.supplier,
                batch_number=item.batch_number,
                expiry_date=item.expiry_date,
                reference_type="RECEIPT",
                reference_number=batch_rec_number,
                reason="Truck Arrival Batch Intake",
                notes=notes or item.notes or "Truck Arrival Batch Intake",
                created_by_id=user_id
            )
            db.add(movement)
            results.append({
                "product_id": product.id,
                "name": product.name,
                "received": float(qty),
                "new_stock": float(new_stock)
            })
            
        db.commit()
        invalidate_reporting_caches()
        return {
            "success": True,
            "receipt_number": batch_rec_number,
            "items_count": len(results),
            "items": results
        }

    @staticmethod
    def adjust_stock(db: Session, req: AdjustStockRequest, user_id: Optional[str] = None) -> dict:
        product = db.query(Product).filter(Product.id == req.product_id).populate_existing().with_for_update().first()
        if not product:
            raise EntityNotFoundException("Product", req.product_id)

        qty = Decimal(str(req.quantity))
        prev_stock = Decimal(str(product.current_stock or 0))

        if req.adjustment_type.upper() == "INCREASE":
            change = qty
            new_stock = prev_stock + qty
            mtype = "ADJUSTMENT_INCREASE"
        elif req.adjustment_type.upper() == "DECREASE":
            if prev_stock < qty:
                raise InvalidFinancialOperationException(
                    f"Cannot decrease {qty} units. Current stock is only {prev_stock}."
                )
            change = -qty
            new_stock = prev_stock - qty
            mtype = "ADJUSTMENT_DECREASE"
        else:
            raise InvalidFinancialOperationException("Adjustment type must be INCREASE or DECREASE.")

        product.current_stock = new_stock
        adj_number = SequenceService.get_next_sequence(db, "ADJ")

        movement = StockMovement(
            product_id=product.id,
            movement_type=mtype,
            quantity_change=change,
            previous_stock=prev_stock,
            new_stock=new_stock,
            unit=product.packaging_unit,
            reference_type="MANUAL_ADJUSTMENT",
            reference_number=adj_number,
            reason=req.reason.replace("_", " ").title(),
            notes=req.notes,
            created_by_id=user_id
        )
        db.add(movement)

        AuditService.log_action(
            db=db,
            user_id=user_id,
            entity_name="StockMovement",
            entity_id=movement.id,
            action="ADJUST_STOCK",
            before_state={"current_stock": float(prev_stock)},
            after_state={"current_stock": float(new_stock), "change": float(change), "reason": req.reason}
        )

        db.commit()
        db.refresh(movement)
        db.refresh(product)
        invalidate_reporting_caches()

        return {
            "success": True,
            "message": f"Successfully adjusted stock for {product.name}",
            "adjustment_number": adj_number,
            "product_name": product.name,
            "previous_stock": float(prev_stock),
            "quantity_change": float(change),
            "new_stock": float(new_stock),
            "reason": req.reason
        }

    @staticmethod
    def get_stock_movements(db: Session, product_id: Optional[str] = None, limit: int = 100) -> List[dict]:
        query = db.query(StockMovement).options(joinedload(StockMovement.product)).order_by(StockMovement.created_at.desc(), StockMovement.id.desc())
        if product_id:
            query = query.filter(StockMovement.product_id == product_id)
        
        movements = query.limit(limit).all()

        # Batch resolve references for customer, invoice and pricing info (O(1) database trips)
        inv_numbers = [m.reference_number for m in movements if m.reference_number and str(m.reference_number).startswith("INV-")]
        ord_numbers = [m.reference_number for m in movements if m.reference_number and str(m.reference_number).startswith("ORD-")]

        invoices_map = {}
        if inv_numbers:
            invoices = db.query(Invoice).options(
                joinedload(Invoice.customer),
                joinedload(Invoice.items)
            ).filter(Invoice.invoice_number.in_(inv_numbers)).all()
            for inv in invoices:
                invoices_map[inv.invoice_number] = inv

        orders_map = {}
        if ord_numbers:
            orders = db.query(Order).options(joinedload(Order.customer)).filter(Order.order_number.in_(ord_numbers)).all()
            for o in orders:
                orders_map[o.order_number] = o

        results = []
        for m in movements:
            cust_name = None
            cust_code = None
            inv_id = None
            unit_price = None
            total_val = None

            if m.reference_number and m.reference_number in invoices_map:
                inv = invoices_map[m.reference_number]
                inv_id = inv.id
                if inv.customer:
                    cust_name = inv.customer.business_name
                    cust_code = inv.customer.customer_code
                if inv.items:
                    matched = next((it for it in inv.items if it.product_id == m.product_id), None)
                    if matched and matched.unit_price is not None:
                        unit_price = Decimal(str(matched.unit_price))
                        total_val = abs(Decimal(str(m.quantity_change))) * unit_price
            elif m.reference_number and m.reference_number in orders_map:
                o = orders_map[m.reference_number]
                if o.customer:
                    cust_name = o.customer.business_name
                    cust_code = o.customer.customer_code

            if total_val is None and m.purchase_cost:
                total_val = abs(Decimal(str(m.quantity_change))) * Decimal(str(m.purchase_cost))

            results.append({
                "id": m.id,
                "product_id": m.product_id,
                "product_name": m.product.name if m.product else "Unknown Product",
                "sku": m.product.sku if m.product else "-",
                "movement_type": m.movement_type,
                "quantity_change": Decimal(str(m.quantity_change)),
                "previous_stock": Decimal(str(m.previous_stock)),
                "new_stock": Decimal(str(m.new_stock)),
                "unit": m.unit,
                "purchase_cost": Decimal(str(m.purchase_cost)) if m.purchase_cost else None,
                "supplier": m.supplier,
                "batch_number": m.batch_number,
                "expiry_date": m.expiry_date,
                "reference_type": m.reference_type,
                "reference_number": m.reference_number,
                "customer_name": cust_name,
                "customer_code": cust_code,
                "invoice_id": inv_id,
                "unit_price": unit_price,
                "total_value": total_val,
                "reason": m.reason,
                "notes": m.notes,
                "created_at": m.created_at.replace(tzinfo=timezone.utc) if m.created_at and m.created_at.tzinfo is None else m.created_at
            })
        return results

    @staticmethod
    def deduct_stock_for_order(db: Session, product_id: str, quantity: Decimal, order_number: str, user_id: Optional[str] = None):
        qty = Decimal(str(quantity))
        if qty <= Decimal("0.00"):
            raise InvalidFinancialOperationException(f"Order stock deduction quantity must be strictly positive (> 0), got {qty}.")

        product = db.query(Product).filter(Product.id == product_id).populate_existing().with_for_update().first()
        if not product:
            raise EntityNotFoundException("Product", product_id)
        
        prev_stock = Decimal(str(product.current_stock or 0))
        if prev_stock < qty:
            raise InvalidFinancialOperationException(
                f"Insufficient stock for product '{product.name}' (SKU: {product.sku}). "
                f"Available in warehouse: {prev_stock} {product.packaging_unit}, ordered: {qty} {product.packaging_unit}."
            )

        new_stock = prev_stock - qty
        product.current_stock = new_stock

        movement = StockMovement(
            product_id=product.id,
            movement_type="ORDER_DEDUCTION",
            quantity_change=-qty,
            previous_stock=prev_stock,
            new_stock=new_stock,
            unit=product.packaging_unit,
            reference_type="ORDER",
            reference_number=order_number,
            reason=f"Customer Order {order_number}",
            created_by_id=user_id
        )
        db.add(movement)

    @staticmethod
    def deduct_stock_for_invoice(db: Session, product_id: str, quantity: Decimal, invoice_number: str, user_id: Optional[str] = None):
        qty = Decimal(str(quantity))
        if qty <= Decimal("0.00"):
            raise InvalidFinancialOperationException(f"Stock deduction quantity must be strictly positive (> 0), got {qty}.")

        product = db.query(Product).filter(Product.id == product_id).populate_existing().with_for_update().first()
        if not product:
            raise EntityNotFoundException("Product", product_id)
        
        prev_stock = Decimal(str(product.current_stock or 0))
        if prev_stock < qty:
            raise InvalidFinancialOperationException(
                f"Insufficient stock for product '{product.name}' (SKU: {product.sku}). "
                f"Available in warehouse: {prev_stock} {product.packaging_unit}, requested: {qty} {product.packaging_unit}."
            )

        new_stock = prev_stock - qty
        product.current_stock = new_stock

        movement = StockMovement(
            product_id=product.id,
            movement_type="INVOICE_DEDUCTION",
            quantity_change=-qty,
            previous_stock=prev_stock,
            new_stock=new_stock,
            unit=product.packaging_unit,
            reference_type="INVOICE",
            reference_number=invoice_number,
            reason=f"Sales Invoice {invoice_number}",
            created_by_id=user_id
        )
        db.add(movement)

    @staticmethod
    def restore_stock_for_invoice(db: Session, product_id: str, quantity: Decimal, invoice_number: str, reason: Optional[str] = None, user_id: Optional[str] = None):
        qty = Decimal(str(quantity))
        if qty <= Decimal("0.00"):
            return

        product = db.query(Product).filter(Product.id == product_id).populate_existing().with_for_update().first()
        if not product:
            return

        # Calculate total stock deducted for this product from this invoice (and its source order if converted)
        from app.models.invoice import Invoice
        from app.models.order import Order

        # Deductions directly under INVOICE
        inv_deductions = db.query(func.coalesce(func.sum(func.abs(StockMovement.quantity_change)), 0)).filter(
            StockMovement.product_id == product_id,
            StockMovement.reference_type == "INVOICE",
            StockMovement.reference_number == invoice_number
        ).scalar() or 0

        # If converted from an order, also check deductions recorded under ORDER
        order_deductions = 0
        inv = db.query(Invoice).filter(Invoice.invoice_number == invoice_number).first()
        if inv and inv.order_id:
            ord_obj = db.query(Order).filter(Order.id == inv.order_id).first()
            if ord_obj:
                order_deductions = db.query(func.coalesce(func.sum(func.abs(StockMovement.quantity_change)), 0)).filter(
                    StockMovement.product_id == product_id,
                    StockMovement.reference_type == "ORDER",
                    StockMovement.reference_number == ord_obj.order_number
                ).scalar() or 0

        total_deducted = Decimal(str(inv_deductions)) + Decimal(str(order_deductions))
        if total_deducted <= Decimal("0.00"):
            # No recorded deduction for this product; do not fabricate stock
            return

        # Calculate total stock already restored for this invoice
        inv_restored = db.query(func.coalesce(func.sum(StockMovement.quantity_change), 0)).filter(
            StockMovement.product_id == product_id,
            StockMovement.reference_type == "INVOICE_RESTORE",
            StockMovement.reference_number == invoice_number
        ).scalar() or 0

        total_restored = Decimal(str(inv_restored))
        max_restorable = max(Decimal("0.00"), total_deducted - total_restored)
        qty_to_restore = min(qty, max_restorable)

        if qty_to_restore <= Decimal("0.00"):
            # All deducted stock has already been restored; prevent duplicate restoration
            return

        prev_stock = Decimal(str(product.current_stock or 0))
        new_stock = prev_stock + qty_to_restore
        product.current_stock = new_stock

        movement = StockMovement(
            product_id=product.id,
            movement_type="INVOICE_RESTORE",
            quantity_change=qty_to_restore,
            previous_stock=prev_stock,
            new_stock=new_stock,
            unit=product.packaging_unit,
            reference_type="INVOICE_RESTORE",
            reference_number=invoice_number,
            reason=reason or f"Stock Restored on Invoice Cancellation ({invoice_number})",
            created_by_id=user_id
        )
        db.add(movement)

    @staticmethod
    def restore_stock_for_order(db: Session, product_id: str, quantity: Decimal, order_number: str, reason: Optional[str] = None, user_id: Optional[str] = None):
        qty = Decimal(str(quantity))
        if qty <= Decimal("0.00"):
            return

        product = db.query(Product).filter(Product.id == product_id).populate_existing().with_for_update().first()
        if not product:
            return

        # Calculate total stock deducted for this order
        total_deducted_query = db.query(func.coalesce(func.sum(func.abs(StockMovement.quantity_change)), 0)).filter(
            StockMovement.product_id == product_id,
            StockMovement.reference_type == "ORDER",
            StockMovement.reference_number == order_number
        ).scalar() or 0
        total_deducted = Decimal(str(total_deducted_query))

        if total_deducted <= Decimal("0.00"):
            return

        # Calculate total stock already restored for this order
        total_restored_query = db.query(func.coalesce(func.sum(StockMovement.quantity_change), 0)).filter(
            StockMovement.product_id == product_id,
            StockMovement.reference_type == "ORDER_RESTORE",
            StockMovement.reference_number == order_number
        ).scalar() or 0
        total_restored = Decimal(str(total_restored_query))

        max_restorable = max(Decimal("0.00"), total_deducted - total_restored)
        qty_to_restore = min(qty, max_restorable)

        if qty_to_restore <= Decimal("0.00"):
            return

        prev_stock = Decimal(str(product.current_stock or 0))
        new_stock = prev_stock + qty_to_restore
        product.current_stock = new_stock

        movement = StockMovement(
            product_id=product.id,
            movement_type="ORDER_RESTORE",
            quantity_change=qty_to_restore,
            previous_stock=prev_stock,
            new_stock=new_stock,
            unit=product.packaging_unit,
            reference_type="ORDER_RESTORE",
            reference_number=order_number,
            reason=reason or f"Stock Restored on Order Cancellation ({order_number})",
            created_by_id=user_id
        )
        db.add(movement)

    @staticmethod
    def bulk_physical_audit(db: Session, req: BulkAuditStockRequest, user_id: Optional[str] = None) -> dict:
        """
        Single-request physical stock count baseline update (zero polling/egress bloat).
        Updates only products whose physical count differs from current_stock.
        """
        updated_items = []
        adj_prefix = SequenceService.get_next_sequence(db, "AUD")
        prod_ids = [it.product_id for it in req.items]
        products = db.query(Product).filter(Product.id.in_(prod_ids)).with_for_update().all()
        prod_map = {p.id: p for p in products}

        for item in req.items:
            prod = prod_map.get(item.product_id)
            if not prod:
                continue
            prev_stock = Decimal(str(prod.current_stock or "0.00"))
            target_stock = Decimal(str(item.actual_stock)).quantize(Decimal("0.01"))
            delta = (target_stock - prev_stock).quantize(Decimal("0.01"))
            if abs(delta) < Decimal("0.01"):
                continue

            prod.current_stock = target_stock
            mtype = "ADJUSTMENT_INCREASE" if delta > Decimal("0.00") else "ADJUSTMENT_DECREASE"
            mov = StockMovement(
                product_id=prod.id,
                movement_type=mtype,
                quantity_change=delta,
                previous_stock=prev_stock,
                new_stock=target_stock,
                unit=prod.packaging_unit or "PACKET",
                reference_type="MANUAL_ADJUSTMENT",
                reference_number=adj_prefix,
                reason=req.reason.replace("_", " ").title(),
                notes=req.notes or f"Physical depot stock audit ({prev_stock} -> {target_stock})",
                created_by_id=user_id,
            )
            db.add(mov)
            updated_items.append({
                "product_id": prod.id,
                "name": prod.name,
                "previous_stock": float(prev_stock),
                "new_stock": float(target_stock),
                "delta": float(delta),
            })

        if updated_items:
            AuditService.log(
                db=db,
                action="BULK_PHYSICAL_AUDIT",
                entity_name="StockMovement",
                entity_id=adj_prefix,
                user_id=user_id,
                after_state={"audit_ref": adj_prefix, "updated_count": len(updated_items)},
            )
        db.commit()
        invalidate_reporting_caches()
        return {
            "success": True,
            "audit_number": adj_prefix,
            "updated_count": len(updated_items),
            "items": updated_items,
        }
