from typing import List, Optional, Dict, Any
from collections import defaultdict
from decimal import Decimal, ROUND_HALF_UP
from datetime import date, timedelta, datetime, timezone
from sqlalchemy.orm import Session, joinedload, selectinload
from sqlalchemy import or_, func
import logging
from app.models.invoice import Invoice, InvoiceItem
from app.models.quotation import Quotation, QuotationItem
from app.models.order import Order, OrderItem
from app.models.customer import Customer
from app.models.catalogue import Product
from app.models.inventory import StockMovement
from app.schemas.invoice import (
    InvoiceCreate, InvoiceUpdate, InvoiceResponse, InvoiceItemResponse,
    InvoiceAllocationItem, InvoiceStatusUpdate
)
from app.schemas.quotation import QuotationCreate, QuotationResponse, QuotationItemResponse
from app.schemas.order import OrderCreate, OrderResponse, OrderItemResponse
from app.core.exceptions import EntityNotFoundException, RaisAppException, InvalidFinancialOperationException
from app.services.sequence_service import SequenceService
from app.services.audit_service import AuditService
from app.services.cost_resolver import build_product_cost_map, resolve_single_product_cost
from app.domain.enums import InvoiceStatus, QuotationStatus, OrderStatus, AuditAction
from app.core.datetime_utils import get_ist_today
from app.core.config import settings

def quantize_amount(val: Decimal) -> Decimal:
    return val.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)

_INVOICES_CACHE: Dict[str, Any] = {}
_INVOICES_CACHE_TTL: float = 60.0  # 60 seconds server-side in-memory TTL
_LAST_ANALYTICS_INVALIDATION: float = 0.0
logger = logging.getLogger("billing_service")

class BillingService:
    @staticmethod
    def invalidate_cache(force_analytics: bool = False):
        global _INVOICES_CACHE, _LAST_ANALYTICS_INVALIDATION
        _INVOICES_CACHE.clear()
        try:
            from app.services.customer_service import CustomerService
            CustomerService.invalidate_list_cache()
        except Exception:
            pass

        # Debounce heavy downstream analytical cache invalidation to at most once every 60 seconds
        now_ts = datetime.now(timezone.utc).timestamp()
        if not force_analytics and (now_ts - _LAST_ANALYTICS_INVALIDATION < 60.0):
            return

        _LAST_ANALYTICS_INVALIDATION = now_ts
        try:
            from app.services.reporting_service import invalidate_reporting_caches
            invalidate_reporting_caches()
        except Exception:
            pass
        try:
            from app.services.customer_service import CustomerService
            CustomerService.invalidate_alerts_cache()
        except Exception:
            pass
        try:
            from app.services.customer_health_service import _HEALTH_CACHE
            _HEALTH_CACHE["timestamp"] = 0
            _HEALTH_CACHE["data"] = None
        except Exception:
            pass
        try:
            from app.services.forecasting_service import _FORECAST_CACHE
            _FORECAST_CACHE["timestamp"] = 0
            _FORECAST_CACHE["data"] = None
        except Exception:
            pass
        try:
            from app.services.product_performance_service import _MATRIX_CACHE
            _MATRIX_CACHE["timestamp"] = 0
            _MATRIX_CACHE["data"] = None
        except Exception:
            pass

    @staticmethod
    def calculate_invoice_totals(
        items_data: List[Dict[str, Any]],
        invoice_level_discount: Decimal = Decimal("0.00")
    ) -> Dict[str, Any]:
        """
        Deterministic, audit-proof calculation of line items and invoice aggregates.
        """
        subtotal = Decimal("0.00")
        total_item_discounts = Decimal("0.00")
        total_taxable = Decimal("0.00")
        total_tax = Decimal("0.00")
        calculated_items = []

        for item in items_data:
            qty = Decimal(str(item["quantity"]))
            unit_price = Decimal(str(item["unit_price"]))
            discount_rate = Decimal("0.00") if qty < Decimal("0.00") else Decimal(str(item.get("discount_rate", "0.00")))
            # GST removed per business directive
            tax_rate = Decimal("0.00")

            gross_line = quantize_amount(qty * unit_price)
            discount_line = quantize_amount(gross_line * (discount_rate / Decimal("100.00")))
            taxable_line = quantize_amount(gross_line - discount_line)
            tax_line = Decimal("0.00")
            line_total = quantize_amount(taxable_line)

            subtotal += gross_line
            total_item_discounts += discount_line
            total_taxable += taxable_line
            total_tax += tax_line

            calculated_items.append({
                **item,
                "quantity": qty,
                "unit_price": unit_price,
                "discount_rate": discount_rate,
                "discount_amount": discount_line,
                "taxable_amount": taxable_line,
                "tax_rate": tax_rate,
                "tax_amount": tax_line,
                "line_total": line_total
            })

        net_discount = quantize_amount(total_item_discounts + invoice_level_discount)
        if subtotal < Decimal("0.00"):
            raise InvalidFinancialOperationException(
                "Return credit cannot exceed the new items total on this invoice. Use Billing -> Return for standalone credit notes."
            )
        if net_discount > subtotal:
            raise InvalidFinancialOperationException(
                f"Total discount (₹{net_discount}) cannot exceed invoice subtotal (₹{subtotal}). "
                "Persisted invoice totals cannot be negative."
            )

        final_taxable = quantize_amount(subtotal - net_discount)
        grand_total = quantize_amount(final_taxable) # Pure subtotal minus discount (No GST)
        if grand_total < Decimal("0.00"):
            raise InvalidFinancialOperationException("Persisted invoice totals cannot be negative.")

        return {
            "subtotal": subtotal,
            "discount_amount": net_discount,
            "taxable_amount": final_taxable,
            "tax_amount": Decimal("0.00"),
            "total_amount": grand_total,
            "items": calculated_items
        }

    @staticmethod
    def generate_upi_qr_payload(invoice_number: str, amount: Decimal) -> str:
        # UPI Dynamic QR string standard
        pa = "9347453135@ybl" # Official business contact VPA
        pn = "RAIS AGENCIES"
        return f"upi://pay?pa={pa}&pn={pn}&am={amount:.2f}&cu=INR&tn=Invoice%20{invoice_number}"

    # ----------------------------------------------------
    # INVOICE MANAGEMENT
    # ----------------------------------------------------
    @staticmethod
    def create_invoice(
        db: Session,
        data: InvoiceCreate,
        user_id: Optional[str] = None,
        username: Optional[str] = None,
        user_role: Optional[str] = None
    ) -> Invoice:
        # Verify customer
        customer = db.query(Customer).filter(Customer.id == data.customer_id).first()
        if not customer:
            raise EntityNotFoundException("Customer", data.customer_id)

        # Idempotency guard: return existing invoice if idempotency_key was already processed
        idempotency_key = getattr(data, "idempotency_key", None)
        if idempotency_key:
            existing_inv = db.query(Invoice).filter(Invoice.idempotency_key == idempotency_key).first()
            if existing_inv:
                return existing_inv

        if not data.items:
            raise InvalidFinancialOperationException("An invoice must contain at least one line item.")

        # If converting from a booked Order, lock & validate it up-front (block CANCELLED / double-convert)
        linked_order = None
        if data.order_id:
            from app.models.order import Order as OrderModel
            linked_order = db.query(OrderModel).filter(OrderModel.id == data.order_id).with_for_update().first()
            if not linked_order:
                raise EntityNotFoundException("Order", data.order_id)
            if linked_order.status == "CANCELLED":
                raise InvalidFinancialOperationException(
                    f"Cancelled order '{linked_order.order_number}' cannot be converted to an invoice."
                )
            if linked_order.status == "COMPLETED":
                existing_for_order = db.query(Invoice).filter(Invoice.order_id == linked_order.id).first()
                if existing_for_order:
                    return existing_for_order
                raise InvalidFinancialOperationException(
                    f"Order '{linked_order.order_number}' is already completed."
                )

        # Prepare items data
        prepared_items = []
        for itm in data.items:
            qty = Decimal(str(itm.quantity))
            if qty <= Decimal("0.00"):
                raise InvalidFinancialOperationException(f"Item quantity must be strictly positive (> 0), got {qty}.")
            if itm.discount_rate < Decimal("0.00") or itm.discount_rate > Decimal("100.00"):
                raise InvalidFinancialOperationException("Discount rate must be between 0% and 100%.")

            product = db.query(Product).filter(Product.id == itm.product_id).first()
            if not product:
                raise EntityNotFoundException("Product", itm.product_id)
            if not product.is_active:
                raise RaisAppException(detail=f"Product '{product.name}' is inactive.")
            
            is_ret = bool(getattr(itm, "is_return", False))
            ret_cond = (getattr(itm, "return_condition", "GOOD") or "GOOD").upper()
            combo_gid = None if is_ret else ((getattr(itm, "combo_group_id", None) or "").strip() or None)
            combo_lbl = (getattr(itm, "combo_label", None) or "").strip() or None if combo_gid else None
            combo_qty_val = (getattr(itm, "combo_qty", None) or Decimal("1.00")) if combo_gid else None
            signed_qty = -abs(qty) if is_ret else qty
            desc_text = (
                f"RETURN ({'DAMAGED' if ret_cond == 'DAMAGED' else 'GOOD'}): {product.name}"
                if is_ret else product.name
            )

            if itm.unit_price is None:
                unit_price = product.base_price
            else:
                unit_price = Decimal(str(itm.unit_price))
                if unit_price <= Decimal("0.00"):
                    raise InvalidFinancialOperationException(f"Unit price must be strictly positive (> 0), got {unit_price}.")
                if not is_ret and unit_price != product.base_price:
                    # Negotiated pricing override: log audit trail
                    base_pr = product.base_price if product.base_price and product.base_price > Decimal("0.00") else Decimal("1.00")
                    diff_pct = (((unit_price - base_pr) / base_pr) * 100).quantize(Decimal("0.1"))
                    
                    # Resolve landed cost to evaluate margin safety
                    landed_cost, _ = resolve_single_product_cost(db, product, unit_price=unit_price)
                    
                    is_below_cost = unit_price < landed_cost
                    is_severe_outlier = unit_price < (landed_cost * Decimal("0.50"))
                    
                    if is_severe_outlier:
                        logger.warning(
                            f"[CRITICAL_PRICE_WARNING] SKU {product.sku} ({product.name}) sold at severe loss: "
                            f"Price=Rs.{unit_price}, Landed Cost=Rs.{landed_cost} (Loss: -Rs.{landed_cost - unit_price}/unit)"
                        )
                    elif is_below_cost:
                        logger.info(
                            f"[PRICE_WARNING] SKU {product.sku} ({product.name}) sold below landed cost: "
                            f"Price=Rs.{unit_price}, Landed Cost=Rs.{landed_cost}"
                        )

                    AuditService.log(
                        db=db,
                        action=AuditAction.PRICE_OVERRIDE,
                        entity_name="ProductPricing",
                        entity_id=product.id,
                        user_id=user_id,
                        username=username,
                        user_role=user_role,
                        after_state={
                            "product_sku": product.sku,
                            "catalogue_base_price": str(product.base_price),
                            "landed_cost": str(landed_cost),
                            "negotiated_unit_price": str(unit_price),
                            "variance_pct": str(diff_pct),
                            "is_below_cost": is_below_cost,
                            "is_severe_outlier": is_severe_outlier,
                            "combo_label": combo_lbl
                        }
                    )

            # Resolve point-in-time landed cost to permanently freeze onto invoice line
            frozen_cost, cost_src = resolve_single_product_cost(db, product, unit_price=unit_price)

            prepared_items.append({
                "product_id": product.id,
                "item_description": desc_text,
                "brand": product.brand,
                "packaging_unit": product.packaging_unit,
                "hsn_code": product.hsn_code,
                "quantity": signed_qty,
                "unit_price": unit_price,
                "discount_rate": Decimal("0.00") if is_ret else itm.discount_rate,
                "tax_rate": product.tax_rate,
                "landed_cost": frozen_cost,
                "cost_source": cost_src,
                "is_return": is_ret,
                "return_condition": ret_cond,
                "combo_group_id": combo_gid,
                "combo_label": combo_lbl,
                "combo_qty": combo_qty_val,
            })

        calc = BillingService.calculate_invoice_totals(prepared_items, data.discount_amount)
        
        inv_number = SequenceService.get_next_sequence(db, "INV")
        inv_date = data.invoice_date or get_ist_today()
        due_date = data.due_date or inv_date # Cash business: invoice date and due date are the same
        init_status = InvoiceStatus.ISSUED.value if data.auto_issue else InvoiceStatus.DRAFT.value
        qr_code = BillingService.generate_upi_qr_payload(inv_number, calc["total_amount"])

        invoice = Invoice(
            invoice_number=inv_number,
            customer_id=customer.id,
            order_id=data.order_id,
            quotation_id=data.quotation_id,
            status=init_status,
            invoice_date=inv_date,
            due_date=due_date,
            idempotency_key=idempotency_key,
            subtotal=calc["subtotal"],
            discount_amount=calc["discount_amount"],
            taxable_amount=calc["taxable_amount"],
            tax_amount=calc["tax_amount"],
            total_amount=calc["total_amount"],
            paid_amount=Decimal("0.00"),
            outstanding_amount=calc["total_amount"],
            payment_terms=data.payment_terms or "Cash on Delivery / Immediate Settlement",
            notes=data.notes,
            walkin_name=(data.walkin_name or "").strip() or None,
            walkin_phone=(data.walkin_phone or "").strip() or None,
            walkin_address=(data.walkin_address or "").strip() or None,
            qr_payload=qr_code,
            created_by_id=user_id
        )
        db.add(invoice)
        db.flush()

        for itm in calc["items"]:
            inv_item = InvoiceItem(
                invoice_id=invoice.id,
                product_id=itm["product_id"],
                item_description=itm["item_description"],
                brand=itm["brand"],
                packaging_unit=itm["packaging_unit"],
                hsn_code=itm["hsn_code"],
                quantity=itm["quantity"],
                unit_price=itm["unit_price"],
                discount_rate=itm["discount_rate"],
                discount_amount=itm["discount_amount"],
                taxable_amount=itm["taxable_amount"],
                tax_rate=itm["tax_rate"],
                tax_amount=itm["tax_amount"],
                line_total=itm["line_total"],
                landed_cost=itm.get("landed_cost"),
                cost_source=itm.get("cost_source"),
                combo_group_id=itm.get("combo_group_id"),
                combo_label=itm.get("combo_label"),
                combo_qty=itm.get("combo_qty")
            )
            db.add(inv_item)

        # Concurrency Invariant: Deduct stock in deterministic, monotonically sorted product_id order
        # to eliminate PostgreSQL deadlocks across parallel multi-terminal billing sessions.
        from app.services.inventory_service import InventoryService
        product_deductions = defaultdict(Decimal)
        good_returns = defaultdict(Decimal)
        for itm in calc["items"]:
            q_dec = Decimal(str(itm["quantity"]))
            if q_dec > Decimal("0.00"):
                product_deductions[itm["product_id"]] += q_dec
            elif q_dec < Decimal("0.00") and itm.get("return_condition", "GOOD") == "GOOD":
                good_returns[itm["product_id"]] += abs(q_dec)

        if not data.order_id:
            for pid in sorted(product_deductions.keys()):
                InventoryService.deduct_stock_for_invoice(
                    db=db,
                    product_id=pid,
                    quantity=product_deductions[pid],
                    invoice_number=invoice.invoice_number,
                    user_id=user_id
                )
        elif linked_order is not None:
            # Order already reserved stock on booking — reconcile ONLY the delta if user adjusted items during review!
            reserved_by_pid = defaultdict(Decimal)
            for o_itm in (linked_order.items or []):
                reserved_by_pid[o_itm.product_id] += Decimal(str(o_itm.quantity or "0"))
            for pid in sorted(set(reserved_by_pid.keys()) | set(product_deductions.keys())):
                delta = product_deductions.get(pid, Decimal("0.00")) - reserved_by_pid.get(pid, Decimal("0.00"))
                if delta > Decimal("0.00"):
                    InventoryService.deduct_stock_for_invoice(
                        db=db,
                        product_id=pid,
                        quantity=delta,
                        invoice_number=invoice.invoice_number,
                        user_id=user_id
                    )
                elif delta < Decimal("0.00"):
                    InventoryService.restore_stock_for_invoice(
                        db=db,
                        product_id=pid,
                        quantity=abs(delta),
                        invoice_number=invoice.invoice_number,
                        reason=f"Order-to-Invoice edit: reduced {abs(delta)} from {linked_order.order_number}",
                        user_id=user_id
                    )
            linked_order.status = "COMPLETED"

        if True:
            for pid in sorted(good_returns.keys()):
                ret_qty = good_returns[pid]
                prod_obj = db.query(Product).filter(Product.id == pid).with_for_update().first()
                if prod_obj and ret_qty > Decimal("0.00"):
                    prev_s = Decimal(str(prod_obj.current_stock or "0.00"))
                    new_s = prev_s + ret_qty
                    prod_obj.current_stock = new_s
                    db.add(
                        StockMovement(
                            product_id=prod_obj.id,
                            movement_type="RETURN_IN",
                            quantity_change=ret_qty,
                            previous_stock=prev_s,
                            new_stock=new_s,
                            unit=prod_obj.packaging_unit or "PACKET",
                            purchase_cost=prod_obj.purchase_cost,
                            reference_type="INVOICE",
                            reference_number=invoice.invoice_number,
                            reason=f"Customer Return (Good) on Invoice {invoice.invoice_number}",
                            created_by_id=user_id,
                        )
                    )

        # ─── DOUBLE-ENTRY CUSTOMER LEDGER: Post Debit Entry for Issued Invoice ───
        if invoice.status == InvoiceStatus.ISSUED.value and invoice.total_amount > Decimal("0.00"):
            from app.services.customer_service import CustomerService
            CustomerService.record_ledger_entry(
                db=db,
                customer_id=customer.id,
                entry_date=invoice.invoice_date,
                entry_type="INVOICE",
                reference_id=invoice.id,
                reference_number=invoice.invoice_number,
                description=f"Tax Invoice issued - {len(calc['items'])} items",
                debit=invoice.total_amount,
                credit=Decimal("0.00"),
                created_by_id=user_id
            )

        # ─── AUTOMATIC IMMEDIATE COUNTER PAYMENT & CASH SETTLEMENT ───
        # Supports:
        # 1. Exact bill settlement (mark_as_paid=True or Cash customer)
        # 2. Custom counter collection (data.amount_paid > 0), e.g., ₹1,000 on a ₹550 bill
        #    where ₹550 pays off this invoice and the ₹450 surplus automatically settles
        #    the customer's previous open invoices / ledger dues via FIFO reconciliation!
        custom_amount_paid = getattr(data, "amount_paid", None)
        has_custom_payment = custom_amount_paid is not None and Decimal(str(custom_amount_paid)) > Decimal("0.00")

        from app.services.customer_service import CustomerService
        cust_name_lower = (customer.business_name or "").lower().strip()
        is_credit_cash = CustomerService.is_credit_cash_account(customer)
        # Walk-in immediate cash auto-settlement applies only to counter Cash accounts (e.g. CUST-0044),
        # never to credit-tracking accounts such as 'CASH Account - Credit' (CUST-0051).
        is_cash_customer = (
            not is_credit_cash and (
                customer.customer_code == "CUST-0044" or
                "cash" in cust_name_lower
            )
        )
        cash_val = Decimal(str(data.cash_amount)) if getattr(data, "cash_amount", None) is not None and Decimal(str(data.cash_amount)) > Decimal("0.00") else Decimal("0.00")
        upi_val = Decimal(str(data.upi_amount)) if getattr(data, "upi_amount", None) is not None and Decimal(str(data.upi_amount)) > Decimal("0.00") else Decimal("0.00")
        is_split = (cash_val > Decimal("0.00") and upi_val > Decimal("0.00"))

        fields_set = getattr(data, "model_fields_set", set())
        explicit_credit_request = (
            "mark_as_paid" in fields_set
            and data.mark_as_paid is False
            and not is_split
            and not has_custom_payment
        )

        should_settle = (
            invoice.status == InvoiceStatus.ISSUED.value and
            (is_split or has_custom_payment or bool(getattr(data, "mark_as_paid", False)) or (is_cash_customer and not explicit_credit_request))
        )

        if is_split and invoice.status == InvoiceStatus.ISSUED.value and invoice.total_amount > Decimal("0.00"):
            from app.models.payment import Payment, PaymentAllocation
            from app.domain.enums import PaymentMethod
            now_dt = datetime.now(timezone.utc)

            # 1. UPI Payment Voucher
            pay_upi_num = SequenceService.get_next_sequence(db, "PAY")
            alloc_upi = min(invoice.outstanding_amount, upi_val)
            surplus_upi = max(Decimal("0.00"), upi_val - alloc_upi)

            pay_upi = Payment(
                payment_number=pay_upi_num,
                customer_id=customer.id,
                payment_date=invoice.invoice_date,
                amount=upi_val,
                allocated_amount=alloc_upi,
                unallocated_amount=surplus_upi,
                payment_method=PaymentMethod.UPI.value,
                reference_number=f"Split UPI #{invoice.invoice_number}",
                notes=f"Split settlement (UPI: ₹{upi_val}) for Invoice #{invoice.invoice_number}",
                created_by_id=user_id
            )
            db.add(pay_upi)
            db.flush()

            alloc_upi_rec = PaymentAllocation(
                payment_id=pay_upi.id,
                invoice_id=invoice.id,
                allocated_amount=alloc_upi,
                allocated_at=now_dt
            )
            db.add(alloc_upi_rec)
            invoice.paid_amount += alloc_upi
            invoice.outstanding_amount = quantize_amount(invoice.total_amount - invoice.paid_amount)

            # Double-entry ledger credit for UPI counter payment
            from app.services.customer_service import CustomerService
            CustomerService.record_ledger_entry(
                db=db,
                customer_id=customer.id,
                entry_date=invoice.invoice_date,
                entry_type="PAYMENT",
                reference_id=pay_upi.id,
                reference_number=pay_upi_num,
                description=f"Counter payment received via UPI (Invoice #{invoice.invoice_number})",
                debit=Decimal("0.00"),
                credit=upi_val,
                created_by_id=user_id
            )

            # 2. CASH Payment Voucher
            pay_cash_num = SequenceService.get_next_sequence(db, "PAY")
            alloc_cash = min(invoice.outstanding_amount, cash_val)
            surplus_cash = max(Decimal("0.00"), cash_val - alloc_cash)

            pay_cash = Payment(
                payment_number=pay_cash_num,
                customer_id=customer.id,
                payment_date=invoice.invoice_date,
                amount=cash_val,
                allocated_amount=alloc_cash,
                unallocated_amount=surplus_cash,
                payment_method=PaymentMethod.CASH.value,
                reference_number=f"Split Cash #{invoice.invoice_number}",
                notes=f"Split settlement (Cash: ₹{cash_val}) for Invoice #{invoice.invoice_number}",
                created_by_id=user_id
            )
            db.add(pay_cash)
            db.flush()

            alloc_cash_rec = PaymentAllocation(
                payment_id=pay_cash.id,
                invoice_id=invoice.id,
                allocated_amount=alloc_cash,
                allocated_at=now_dt
            )
            db.add(alloc_cash_rec)
            invoice.paid_amount += alloc_cash
            invoice.outstanding_amount = quantize_amount(invoice.total_amount - invoice.paid_amount)

            # Double-entry ledger credit for Cash counter payment
            CustomerService.record_ledger_entry(
                db=db,
                customer_id=customer.id,
                entry_date=invoice.invoice_date,
                entry_type="PAYMENT",
                reference_id=pay_cash.id,
                reference_number=pay_cash_num,
                description=f"Counter payment received via CASH (Invoice #{invoice.invoice_number})",
                debit=Decimal("0.00"),
                credit=cash_val,
                created_by_id=user_id
            )

            if invoice.outstanding_amount <= Decimal("0.00"):
                invoice.status = InvoiceStatus.PAID.value
            else:
                invoice.status = InvoiceStatus.PARTIALLY_PAID.value

            # If customer paid surplus, apply to past dues (skip FIFO spill across shared credit accounts)
            if (surplus_upi + surplus_cash) > Decimal("0.00") and not is_credit_cash:
                from app.services.reconciliation_service import ReconciliationService
                ReconciliationService.reconcile_customer_fifo(db, customer.id, auto_commit=False)

            AuditService.log(
                db=db,
                action=AuditAction.CREATE,
                entity_name="Payment",
                entity_id=pay_upi.id,
                user_id=user_id,
                username=username,
                user_role=user_role,
                after_state={
                    "type": "SPLIT_PAYMENT",
                    "upi_payment": pay_upi_num,
                    "cash_payment": pay_cash_num,
                    "upi_amount": str(upi_val),
                    "cash_amount": str(cash_val),
                    "invoice_number": invoice.invoice_number
                }
            )

        elif should_settle and invoice.total_amount > Decimal("0.00"):
            from app.models.payment import Payment, PaymentAllocation
            from app.domain.enums import PaymentMethod
            
            terms_upper = (invoice.payment_terms or "").upper()
            pay_method = PaymentMethod.UPI.value if "UPI" in terms_upper else PaymentMethod.CASH.value
            pay_number = SequenceService.get_next_sequence(db, "PAY")
            now_dt = datetime.now(timezone.utc)

            total_received = Decimal(str(custom_amount_paid)) if has_custom_payment else invoice.total_amount
            alloc_to_this_invoice = min(invoice.total_amount, total_received)
            unalloc_surplus = max(Decimal("0.00"), total_received - alloc_to_this_invoice)

            payment = Payment(
                payment_number=pay_number,
                customer_id=customer.id,
                payment_date=invoice.invoice_date,
                amount=total_received,
                allocated_amount=alloc_to_this_invoice,
                unallocated_amount=unalloc_surplus,
                payment_method=pay_method,
                reference_number=f"Counter Settlement #{invoice.invoice_number}",
                notes=f"Counter collection for Invoice #{invoice.invoice_number} (Received: ₹{total_received})",
                created_by_id=user_id
            )
            db.add(payment)
            db.flush()

            allocation = PaymentAllocation(
                payment_id=payment.id,
                invoice_id=invoice.id,
                allocated_amount=alloc_to_this_invoice,
                allocated_at=now_dt
            )
            db.add(allocation)

            # Double-entry ledger credit for Counter payment
            from app.services.customer_service import CustomerService
            CustomerService.record_ledger_entry(
                db=db,
                customer_id=customer.id,
                entry_date=invoice.invoice_date,
                entry_type="PAYMENT",
                reference_id=payment.id,
                reference_number=pay_number,
                description=f"Counter payment received via {pay_method} (Invoice #{invoice.invoice_number})",
                debit=Decimal("0.00"),
                credit=total_received,
                created_by_id=user_id
            )

            invoice.paid_amount = alloc_to_this_invoice
            invoice.outstanding_amount = quantize_amount(invoice.total_amount - alloc_to_this_invoice)
            if invoice.outstanding_amount <= Decimal("0.00"):
                invoice.status = InvoiceStatus.PAID.value
            else:
                invoice.status = InvoiceStatus.PARTIALLY_PAID.value

            # If customer paid surplus over the current bill (e.g. ₹1500 on ₹630 bill -> ₹870 surplus):
            # Automatically apply the surplus to previous unpaid invoices chronologically (FIFO)
            # while permanently preserving this current invoice's PAID status!
            if unalloc_surplus > Decimal("0.00"):
                party_key = CustomerService.get_party_isolation_key(invoice) if is_credit_cash else None
                if is_credit_cash and not party_key:
                    open_past_invoices = []
                else:
                    open_past_invoices = db.query(Invoice).filter(
                        Invoice.customer_id == customer.id,
                        Invoice.id != invoice.id,
                        Invoice.outstanding_amount > Decimal("0.00"),
                        Invoice.status.in_([
                            InvoiceStatus.ISSUED.value,
                            InvoiceStatus.PARTIALLY_PAID.value,
                            InvoiceStatus.OVERDUE.value
                        ])
                    ).order_by(Invoice.invoice_date.asc(), Invoice.created_at.asc()).all()
                    if is_credit_cash:
                        open_past_invoices = [
                            p_inv for p_inv in open_past_invoices
                            if CustomerService.get_party_isolation_key(p_inv) == party_key
                        ]

                rem_surplus = unalloc_surplus
                for past_inv in open_past_invoices:
                    if rem_surplus <= Decimal("0.00"):
                        break
                    cov = min(past_inv.outstanding_amount, rem_surplus)
                    if cov > Decimal("0.00"):
                        surplus_alloc = PaymentAllocation(
                            payment_id=payment.id,
                            invoice_id=past_inv.id,
                            allocated_amount=cov,
                            allocated_at=now_dt
                        )
                        db.add(surplus_alloc)
                        past_inv.paid_amount = quantize_amount(past_inv.paid_amount + cov)
                        past_inv.outstanding_amount = quantize_amount(past_inv.outstanding_amount - cov)
                        if past_inv.outstanding_amount <= Decimal("0.00"):
                            past_inv.status = InvoiceStatus.PAID.value
                        else:
                            past_inv.status = InvoiceStatus.PARTIALLY_PAID.value
                        rem_surplus -= cov
                        payment.allocated_amount += cov
                        payment.unallocated_amount -= cov

            AuditService.log(
                db=db,
                action=AuditAction.CREATE,
                entity_name="Payment",
                entity_id=payment.id,
                user_id=user_id,
                username=username,
                user_role=user_role,
                after_state={
                    "payment_number": pay_number,
                    "amount": str(total_received),
                    "invoice_number": invoice.invoice_number,
                    "method": pay_method,
                    "allocated_to_invoice": str(alloc_to_this_invoice),
                    "surplus_applied_to_past_dues": str(unalloc_surplus)
                }
            )

        # Automatic Advance Settlement:
        # If customer already has unallocated advance payments in their account,
        # apply the advance chronologically to settle or reduce this new invoice.
        # Shared walk-in credit accounts (e.g. CUST-0051) are isolated per bill/party.
        if not should_settle and not is_credit_cash and invoice.status == InvoiceStatus.ISSUED.value and invoice.outstanding_amount > Decimal("0.00"):
            from app.models.payment import Payment, PaymentAllocation
            unalloc_payments = db.query(Payment).filter(
                Payment.customer_id == customer.id,
                Payment.unallocated_amount > Decimal("0.00")
            ).order_by(Payment.payment_date.asc(), Payment.created_at.asc()).all()

            if unalloc_payments:
                now_dt = datetime.now(timezone.utc)
                for p in unalloc_payments:
                    if invoice.outstanding_amount <= Decimal("0.00"):
                        break
                    alloc_amt = min(p.unallocated_amount, invoice.outstanding_amount)
                    if alloc_amt > Decimal("0.00"):
                        alloc = PaymentAllocation(
                            payment_id=p.id,
                            invoice_id=invoice.id,
                            allocated_amount=alloc_amt,
                            allocated_at=now_dt
                        )
                        db.add(alloc)
                        p.allocated_amount += alloc_amt
                        p.unallocated_amount -= alloc_amt
                        invoice.paid_amount += alloc_amt
                        invoice.outstanding_amount -= alloc_amt

                if invoice.outstanding_amount <= Decimal("0.00"):
                    invoice.status = InvoiceStatus.PAID.value
                elif invoice.paid_amount > Decimal("0.00"):
                    invoice.status = InvoiceStatus.PARTIALLY_PAID.value
                db.flush()

        AuditService.log(
            db=db,
            action=AuditAction.CREATE,
            entity_name="Invoice",
            entity_id=invoice.id,
            user_id=user_id,
            username=username,
            user_role=user_role,
            after_state={
                "invoice_number": invoice.invoice_number,
                "customer": customer.business_name,
                "total_amount": str(invoice.total_amount),
                "status": invoice.status
            }
        )
        db.commit()
        BillingService.invalidate_cache()
        db.refresh(invoice)
        return invoice

    @staticmethod
    def update_invoice(
        db: Session,
        invoice_id: str,
        data,  # InvoiceUpdate schema instance
        user_id: Optional[str] = None,
        username: Optional[str] = None,
        user_role: Optional[str] = None
    ) -> Invoice:
        """
        Edit an existing invoice:
        - Change customer
        - Change invoice date / due date / payment terms / notes
        - Replace line items (with automatic warehouse stock diff reconciliation)
        Guards: Cannot edit if payments are already allocated.
        """
        invoice = db.query(Invoice).filter(Invoice.id == invoice_id).with_for_update().first()
        if not invoice:
            raise EntityNotFoundException("Invoice", invoice_id)

        # Guard: Cannot edit if any payment has been settled against this invoice
        if invoice.paid_amount > Decimal("0.00"):
            raise InvalidFinancialOperationException(
                f"Cannot edit invoice '{invoice.invoice_number}' — payments totaling "
                f"₹{invoice.paid_amount} are already allocated. "
                f"Please unallocate or delete payments first."
            )

        before_state = {
            "invoice_number": invoice.invoice_number,
            "customer_id": invoice.customer_id,
            "total_amount": str(invoice.total_amount),
            "items_count": len(invoice.items)
        }

        # ─── Update customer if provided ───
        if data.customer_id and data.customer_id != invoice.customer_id:
            new_customer = db.query(Customer).filter(Customer.id == data.customer_id).first()
            if not new_customer:
                raise EntityNotFoundException("Customer", data.customer_id)
            invoice.customer_id = data.customer_id

        # ─── Update simple scalar fields ───
        if data.invoice_date is not None:
            invoice.invoice_date = data.invoice_date
        if data.due_date is not None:
            invoice.due_date = data.due_date
        if data.payment_terms is not None:
            invoice.payment_terms = data.payment_terms
        if data.notes is not None:
            invoice.notes = data.notes
        if data.walkin_name is not None:
            invoice.walkin_name = data.walkin_name.strip() or None
        if data.walkin_phone is not None:
            invoice.walkin_phone = data.walkin_phone.strip() or None
        if data.walkin_address is not None:
            invoice.walkin_address = data.walkin_address.strip() or None

        # ─── Replace line items if provided ───
        if data.items is not None:
            if len(data.items) == 0:
                raise InvalidFinancialOperationException("An invoice cannot have an empty list of line items.")
            from app.services.inventory_service import InventoryService

            # 1. Build previous items dict: product_id → quantity and product_id -> (landed_cost, cost_source)
            prev_items = {itm.product_id: itm.quantity for itm in invoice.items}
            prev_costs = {itm.product_id: (itm.landed_cost, itm.cost_source) for itm in invoice.items if itm.landed_cost is not None}

            # 2. Validate and prepare new items
            prepared_items = []
            for itm in data.items:
                qty = Decimal(str(itm.quantity))
                if qty <= Decimal("0.00"):
                    raise InvalidFinancialOperationException(f"Item quantity must be strictly positive (> 0), got {qty}.")
                if itm.discount_rate < Decimal("0.00") or itm.discount_rate > Decimal("100.00"):
                    raise InvalidFinancialOperationException("Discount rate must be between 0% and 100%.")

                product = db.query(Product).filter(Product.id == itm.product_id).first()
                if not product:
                    raise EntityNotFoundException("Product", itm.product_id)
                if not product.is_active:
                    raise RaisAppException(detail=f"Product '{product.name}' is inactive.")
                
                if itm.unit_price is None:
                    unit_price = product.base_price
                else:
                    unit_price = Decimal(str(itm.unit_price))
                    if unit_price <= Decimal("0.00"):
                        raise InvalidFinancialOperationException(f"Unit price must be strictly positive (> 0), got {unit_price}.")
                    if unit_price != product.base_price:
                        diff_pct = (((unit_price - product.base_price) / product.base_price) * 100).quantize(Decimal("0.1"))
                        AuditService.log(
                            db=db,
                            action=AuditAction.PRICE_OVERRIDE,
                            entity_name="ProductPricing",
                            entity_id=product.id,
                            user_id=user_id,
                            username=username,
                            user_role=user_role,
                            after_state={
                                "product_sku": product.sku,
                                "catalogue_base_price": str(product.base_price),
                                "negotiated_unit_price": str(unit_price),
                                "variance_pct": str(diff_pct)
                            }
                        )

                # Preserve frozen landed cost if product was already on invoice, else resolve
                if product.id in prev_costs:
                    frozen_cost, cost_src = prev_costs[product.id]
                else:
                    frozen_cost, cost_src = resolve_single_product_cost(db, product, unit_price=unit_price)

                combo_gid = (getattr(itm, "combo_group_id", None) or "").strip() or None
                combo_lbl = (getattr(itm, "combo_label", None) or "").strip() or None if combo_gid else None
                combo_qty_val = (getattr(itm, "combo_qty", None) or Decimal("1.00")) if combo_gid else None

                prepared_items.append({
                    "product_id": product.id,
                    "item_description": product.name,
                    "brand": product.brand,
                    "packaging_unit": product.packaging_unit,
                    "hsn_code": product.hsn_code,
                    "quantity": qty,
                    "unit_price": unit_price,
                    "discount_rate": itm.discount_rate,
                    "tax_rate": product.tax_rate,
                    "landed_cost": frozen_cost,
                    "cost_source": cost_src,
                    "combo_group_id": combo_gid,
                    "combo_label": combo_lbl,
                    "combo_qty": combo_qty_val
                })

            # 3. Calculate new totals
            inv_disc = data.discount_amount if data.discount_amount is not None else invoice.discount_amount
            calc = BillingService.calculate_invoice_totals(prepared_items, inv_disc)

            # 4. Reconcile stock: restore removed/reduced, deduct added/increased
            new_items_dict = {itm["product_id"]: itm["quantity"] for itm in prepared_items}

            # Restore stock for products removed or with reduced quantity
            for prod_id, old_qty in prev_items.items():
                new_qty = new_items_dict.get(prod_id, Decimal("0"))
                diff = old_qty - new_qty
                if diff > 0:
                    InventoryService.restore_stock_for_invoice(
                        db=db,
                        product_id=prod_id,
                        quantity=diff,
                        invoice_number=invoice.invoice_number,
                        reason=f"Edit: reduced qty by {diff} on {invoice.invoice_number}",
                        user_id=user_id
                    )

            # Deduct stock for products added or with increased quantity (sorted for deterministic locking)
            for prod_id in sorted(new_items_dict.keys()):
                new_qty = new_items_dict[prod_id]
                old_qty = prev_items.get(prod_id, Decimal("0"))
                diff = new_qty - old_qty
                if diff > 0:
                    InventoryService.deduct_stock_for_invoice(
                        db=db,
                        product_id=prod_id,
                        quantity=diff,
                        invoice_number=invoice.invoice_number,
                        user_id=user_id
                    )

            # 5. Delete old invoice items and re-create
            for old_item in list(invoice.items):
                db.delete(old_item)
            db.flush()

            for itm in calc["items"]:
                inv_item = InvoiceItem(
                    invoice_id=invoice.id,
                    product_id=itm["product_id"],
                    item_description=itm["item_description"],
                    brand=itm["brand"],
                    packaging_unit=itm["packaging_unit"],
                    hsn_code=itm["hsn_code"],
                    quantity=itm["quantity"],
                    unit_price=itm["unit_price"],
                    discount_rate=itm["discount_rate"],
                    discount_amount=itm["discount_amount"],
                    taxable_amount=itm["taxable_amount"],
                    tax_rate=itm["tax_rate"],
                    tax_amount=itm["tax_amount"],
                    line_total=itm["line_total"],
                    landed_cost=itm.get("landed_cost"),
                    cost_source=itm.get("cost_source"),
                    combo_group_id=itm.get("combo_group_id"),
                    combo_label=itm.get("combo_label"),
                    combo_qty=itm.get("combo_qty")
                )
                db.add(inv_item)

            # 6. Update invoice financials
            invoice.subtotal = calc["subtotal"]
            invoice.discount_amount = calc["discount_amount"]
            invoice.taxable_amount = calc["taxable_amount"]
            invoice.tax_amount = calc["tax_amount"]
            invoice.total_amount = calc["total_amount"]
            invoice.outstanding_amount = calc["total_amount"] - invoice.paid_amount
            invoice.qr_payload = BillingService.generate_upi_qr_payload(invoice.invoice_number, invoice.outstanding_amount)

        elif data.discount_amount is not None:
            # Only discount changed, no items replacement
            invoice.discount_amount = data.discount_amount
            invoice.outstanding_amount = invoice.total_amount - invoice.paid_amount

        # ─── DOUBLE-ENTRY CUSTOMER LEDGER: Post Adjustment if Total Amount Changed ───
        old_total = Decimal(str(before_state["total_amount"]))
        new_total = invoice.total_amount
        valid_active_statuses = [
            InvoiceStatus.ISSUED.value,
            InvoiceStatus.PARTIALLY_PAID.value,
            InvoiceStatus.PAID.value,
            InvoiceStatus.OVERDUE.value
        ]
        if invoice.status in valid_active_statuses and new_total != old_total:
            from app.services.customer_service import CustomerService
            diff = new_total - old_total
            if diff > Decimal("0.00"):
                CustomerService.record_ledger_entry(
                    db=db,
                    customer_id=invoice.customer_id,
                    entry_date=get_ist_today(),
                    entry_type="ADJUSTMENT",
                    reference_id=invoice.id,
                    reference_number=invoice.invoice_number,
                    description=f"Tax Invoice #{invoice.invoice_number} edited - bill amount increased by ₹{diff:,.2f}",
                    debit=diff,
                    credit=Decimal("0.00"),
                    created_by_id=user_id
                )
            else:
                CustomerService.record_ledger_entry(
                    db=db,
                    customer_id=invoice.customer_id,
                    entry_date=get_ist_today(),
                    entry_type="ADJUSTMENT",
                    reference_id=invoice.id,
                    reference_number=invoice.invoice_number,
                    description=f"Tax Invoice #{invoice.invoice_number} edited - bill amount reduced by ₹{abs(diff):,.2f}",
                    debit=Decimal("0.00"),
                    credit=abs(diff),
                    created_by_id=user_id
                )

        db.flush()
        AuditService.log(
            db=db,
            action=AuditAction.UPDATE,
            entity_name="Invoice",
            entity_id=invoice.id,
            user_id=user_id,
            username=username,
            user_role=user_role,
            before_state=before_state,
            after_state={
                "customer_id": invoice.customer_id,
                "total_amount": str(invoice.total_amount),
                "invoice_number": invoice.invoice_number
            }
        )
        db.commit()
        BillingService.invalidate_cache()
        db.refresh(invoice)
        return invoice

    @staticmethod
    def issue_invoice(db: Session, invoice_id: str, user_id: Optional[str] = None) -> Invoice:
        invoice = db.query(Invoice).filter(Invoice.id == invoice_id).first()
        if not invoice:
            raise EntityNotFoundException("Invoice", invoice_id)
        if invoice.status != InvoiceStatus.DRAFT.value:
            raise InvalidFinancialOperationException(f"Cannot issue invoice with status '{invoice.status}'. Only DRAFT can be issued.")
        
        invoice.status = InvoiceStatus.ISSUED.value
        db.flush()

        # Post Double-Entry Ledger Debit Entry
        if invoice.total_amount > Decimal("0.00"):
            from app.services.customer_service import CustomerService
            CustomerService.record_ledger_entry(
                db=db,
                customer_id=invoice.customer_id,
                entry_date=invoice.invoice_date,
                entry_type="INVOICE",
                reference_id=invoice.id,
                reference_number=invoice.invoice_number,
                description=f"Tax Invoice issued - {len(invoice.items)} items",
                debit=invoice.total_amount,
                credit=Decimal("0.00"),
                created_by_id=user_id
            )

        AuditService.log(db, AuditAction.STATUS_CHANGE, "Invoice", invoice.id, user_id=user_id, after_state={"status": invoice.status})
        db.commit()
        BillingService.invalidate_cache()
        db.refresh(invoice)
        return invoice

    @staticmethod
    def cancel_or_void_invoice(
        db: Session,
        invoice_id: str,
        target_status: str,
        reason: Optional[str] = None,
        user_id: Optional[str] = None
    ) -> Invoice:
        invoice = db.query(Invoice).filter(Invoice.id == invoice_id).with_for_update().first()
        if not invoice:
            raise EntityNotFoundException("Invoice", invoice_id)
        
        # Guard: Cannot cancel or void an already cancelled or void invoice (prevents duplicate stock restoration)
        if invoice.status in [InvoiceStatus.CANCELLED.value, InvoiceStatus.VOID.value]:
            raise InvalidFinancialOperationException(
                f"Invoice '{invoice.invoice_number}' is already {invoice.status}. Cannot cancel or reverse again."
            )

        if invoice.paid_amount > Decimal("0.00"):
            raise InvalidFinancialOperationException(
                f"Cannot {target_status.lower()} invoice '{invoice.invoice_number}' because payments totaling ₹{invoice.paid_amount} are already allocated. Unallocate payments first."
            )
        
        if target_status not in [InvoiceStatus.CANCELLED.value, InvoiceStatus.VOID.value]:
            raise InvalidFinancialOperationException(f"Invalid target status: {target_status}")

        before_status = invoice.status
        invoice.status = target_status
        invoice.notes = (invoice.notes or "") + f"\n[{target_status.upper()}: {reason or 'No reason provided'}]"
        invoice.outstanding_amount = Decimal("0.00")
        
        # Post Double-Entry Ledger Reversal Entry
        valid_active_statuses = [
            InvoiceStatus.ISSUED.value,
            InvoiceStatus.PARTIALLY_PAID.value,
            InvoiceStatus.PAID.value,
            InvoiceStatus.OVERDUE.value
        ]
        if before_status in valid_active_statuses and invoice.total_amount > Decimal("0.00"):
            from app.services.customer_service import CustomerService
            CustomerService.record_ledger_entry(
                db=db,
                customer_id=invoice.customer_id,
                entry_date=get_ist_today(),
                entry_type="INVOICE_REVERSAL",
                reference_id=invoice.id,
                reference_number=f"REV-{invoice.invoice_number}",
                description=f"Invoice {invoice.invoice_number} {target_status.lower()} reversal ({reason or 'No reason provided'})",
                debit=Decimal("0.00"),
                credit=invoice.total_amount,
                created_by_id=user_id
            )

        # Restore warehouse inventory for all items in the cancelled/voided invoice
        from app.services.inventory_service import InventoryService
        for itm in invoice.items:
            InventoryService.restore_stock_for_invoice(
                db=db,
                product_id=itm.product_id,
                quantity=itm.quantity,
                invoice_number=invoice.invoice_number,
                reason=f"Restored on Invoice {target_status} ({reason or 'Cancelled'})",
                user_id=user_id
            )
        
        db.flush()
        AuditService.log(
            db, AuditAction.STATUS_CHANGE, "Invoice", invoice.id,
            user_id=user_id,
            before_state={"status": before_status},
            after_state={"status": target_status, "reason": reason}
        )
        db.commit()
        BillingService.invalidate_cache()
        db.refresh(invoice)
        return invoice

    @staticmethod
    def delete_invoice(
        db: Session,
        invoice_id: str,
        user_id: Optional[str] = None,
        username: Optional[str] = None,
        user_role: Optional[str] = None
    ) -> dict:
        invoice = db.query(Invoice).filter(Invoice.id == invoice_id).with_for_update().first()
        if not invoice:
            raise EntityNotFoundException("Invoice", invoice_id)

        if invoice.paid_amount > Decimal("0.00"):
            raise InvalidFinancialOperationException(
                f"Cannot delete invoice '{invoice.invoice_number}' because payments totaling ₹{invoice.paid_amount} are allocated to it. Delete or unallocate payments first."
            )

        # Restore stock if invoice was not already cancelled
        if invoice.status not in [InvoiceStatus.CANCELLED.value, InvoiceStatus.VOID.value]:
            from app.services.inventory_service import InventoryService
            for itm in invoice.items:
                InventoryService.restore_stock_for_invoice(
                    db=db,
                    product_id=itm.product_id,
                    quantity=itm.quantity,
                    invoice_number=invoice.invoice_number,
                    reason=f"Stock Restored on Invoice Deletion ({invoice.invoice_number})",
                    user_id=user_id
                )

        inv_number = invoice.invoice_number
        cust_name = invoice.customer.business_name if invoice.customer else None
        cust_code = invoice.customer.customer_code if invoice.customer else None
        items_cnt = len(invoice.items) if invoice.items else 0
        AuditService.log(
            db=db,
            action=AuditAction.DELETE,
            entity_name="Invoice",
            entity_id=invoice.id,
            user_id=user_id,
            username=username,
            user_role=user_role,
            before_state={
                "invoice_number": inv_number,
                "total_amount": str(invoice.total_amount),
                "customer_name": cust_name,
                "customer_code": cust_code,
                "items_count": items_cnt
            }
        )

        db.delete(invoice)
        db.commit()
        BillingService.invalidate_cache()

        return {
            "success": True,
            "message": f"Invoice '{inv_number}' deleted successfully."
        }

    @staticmethod
    def get_invoice_by_id(db: Session, invoice_id: str) -> InvoiceResponse:
        from app.models.payment import PaymentAllocation
        inv = db.query(Invoice).options(
            joinedload(Invoice.customer),
            selectinload(Invoice.items),
            selectinload(Invoice.allocations).joinedload(PaymentAllocation.payment)
        ).filter(or_(Invoice.id == invoice_id, Invoice.invoice_number == invoice_id)).first()
        if not inv:
            raise EntityNotFoundException("Invoice", invoice_id)
        
        # Check if overdue
        if inv.status in [InvoiceStatus.ISSUED.value, InvoiceStatus.PARTIALLY_PAID.value]:
            if inv.due_date < get_ist_today() and inv.outstanding_amount > Decimal("0.00"):
                inv.status = InvoiceStatus.OVERDUE.value
                db.commit()
                db.refresh(inv)

        return BillingService._build_invoice_response(inv, db)

    @staticmethod
    def _build_invoice_response(
        inv: Invoice, 
        db: Optional[Session] = None, 
        balances_map: Optional[Dict[str, Decimal]] = None,
        shared_party_balances_map: Optional[Dict[Any, Decimal]] = None,
        first_inv_map: Optional[Dict[str, date]] = None,
        cost_map: Optional[Dict[str, Decimal]] = None,
        is_list: bool = False,
        include_items: Optional[bool] = None
    ) -> InvoiceResponse:
        from app.services.customer_service import CustomerService
        compute_items = include_items if include_items is not None else (not is_list)
        cust_balance = None
        cust_since = None
        is_shared_credit = bool(inv.customer and CustomerService.is_credit_cash_account(inv.customer))
        if is_shared_credit:
            inv_out_fallback = Decimal(str(inv.outstanding_amount or "0.00")) if inv.status != InvoiceStatus.DRAFT.value else Decimal("0.00")
            pkey = CustomerService.get_party_isolation_key(inv)
            if shared_party_balances_map is not None:
                cust_balance = shared_party_balances_map.get((str(inv.customer_id), pkey), inv_out_fallback) if pkey else inv_out_fallback
            elif db and inv.customer_id:
                try:
                    cust_balance = CustomerService.get_isolated_credit_invoice_balance(db, inv)
                except Exception:
                    cust_balance = inv_out_fallback
            else:
                cust_balance = inv_out_fallback
        elif balances_map is not None and inv.customer_id:
            cust_balance = balances_map.get(inv.customer_id)
        elif not is_list:
            if db and inv.customer_id:
                try:
                    _, _, cust_balance = CustomerService.get_customer_balances(db, inv.customer_id)
                except Exception:
                    cust_balance = None

            # Determine customer_since: based on earliest 1st invoice date, fallback to created_at
            if inv.customer:
                f_date = first_inv_map.get(inv.customer_id) if first_inv_map else None
                if not f_date and db and inv.customer_id:
                    try:
                        f_date = db.query(func.min(Invoice.invoice_date)).filter(
                            Invoice.customer_id == inv.customer_id,
                            Invoice.status != InvoiceStatus.CANCELLED.value
                        ).scalar()
                    except Exception:
                        f_date = None
                if f_date:
                    cust_since = datetime.combine(f_date, datetime.min.time())
                else:
                    cust_since = inv.customer.created_at
        elif inv.customer and inv.customer.created_at:
            cust_since = inv.customer.created_at

        # Resolve product unit procurement costs (COGS) for gross profit analytics
        if compute_items and cost_map is None and db and inv.items:
            try:
                p_ids = [itm.product_id for itm in inv.items if itm.product_id]
                cost_map = build_product_cost_map(db, product_ids=p_ids, fallback_ratio=Decimal("0.80")) if p_ids else {}
            except Exception:
                cost_map = {}

        total_inv_cogs = Decimal("0.00")
        items_resp = []
        if compute_items:
            for itm in (inv.items or []):
                qty = Decimal(str(itm.quantity or "0"))
                ltotal = Decimal(str(itm.line_total or "0"))
                pcost = cost_map.get(itm.product_id) if cost_map else None
                if pcost and pcost > Decimal("0"):
                    unit_c = pcost
                elif itm.unit_price and itm.unit_price > Decimal("0"):
                    unit_c = Decimal(str(itm.unit_price)) * Decimal("0.80")
                else:
                    unit_c = (ltotal / qty * Decimal("0.80")) if qty > Decimal("0") else Decimal("0.00")

                item_cogs = (unit_c * qty).quantize(Decimal("0.01"))
                item_profit = (ltotal - item_cogs).quantize(Decimal("0.01"))
                item_margin = ((item_profit / ltotal) * Decimal("100")).quantize(Decimal("0.1")) if ltotal > Decimal("0") else Decimal("0.0")
                total_inv_cogs += item_cogs

                items_resp.append(
                    InvoiceItemResponse(
                        id=itm.id,
                        product_id=itm.product_id,
                        item_description=itm.item_description,
                        brand=itm.brand,
                        packaging_unit=itm.packaging_unit,
                        hsn_code=itm.hsn_code,
                        quantity=itm.quantity,
                        unit_price=itm.unit_price,
                        discount_rate=itm.discount_rate,
                        discount_amount=itm.discount_amount,
                        taxable_amount=itm.taxable_amount,
                        tax_rate=itm.tax_rate,
                        tax_amount=itm.tax_amount,
                        line_total=itm.line_total,
                        unit_cost=unit_c.quantize(Decimal("0.01")),
                        cogs=item_cogs,
                        gross_profit=item_profit,
                        gross_margin_pct=item_margin,
                        combo_group_id=getattr(itm, "combo_group_id", None),
                        combo_label=getattr(itm, "combo_label", None),
                        combo_qty=getattr(itm, "combo_qty", None)
                    )
                )

        invoice_cogs = total_inv_cogs.quantize(Decimal("0.01")) if compute_items else None
        inv_total = Decimal(str(inv.total_amount or "0"))
        invoice_profit = (inv_total - invoice_cogs).quantize(Decimal("0.01")) if (compute_items and invoice_cogs is not None) else None
        invoice_margin = ((invoice_profit / inv_total) * Decimal("100")).quantize(Decimal("0.1")) if (compute_items and invoice_profit is not None and inv_total > Decimal("0")) else None

        allocs_resp = []
        settled_received_amount = None
        settled_applied_to_previous = None
        settled_payment_method = None
        settled_payment_number = None

        if not is_list and inv.allocations:
            seen_payment_ids = set()
            total_received_sum = Decimal("0.00")
            total_past_due_cleared = Decimal("0.00")
            for alloc in inv.allocations:
                if alloc.payment and getattr(alloc.payment, "status", "COMPLETED") not in ("CANCELLED", "VOID"):
                    if not is_list:
                        allocs_resp.append(
                            InvoiceAllocationItem(
                                payment_id=alloc.payment.id,
                                payment_number=alloc.payment.payment_number,
                                payment_date=alloc.payment.payment_date,
                                payment_method=alloc.payment.payment_method,
                                allocated_amount=alloc.allocated_amount,
                                reference_number=alloc.payment.reference_number
                            )
                        )
                    pay = alloc.payment
                    p_amt = Decimal(str(pay.amount or "0.00"))
                    p_alloc_total = Decimal(str(pay.allocated_amount or "0.00"))
                    this_alloc = Decimal(str(alloc.allocated_amount or "0.00"))
                    is_prior_advance = bool(
                        pay.payment_date and inv.invoice_date and pay.payment_date < inv.invoice_date and p_alloc_total > this_alloc
                    )
                    if is_prior_advance:
                        total_received_sum += this_alloc
                    elif pay.id not in seen_payment_ids:
                        seen_payment_ids.add(pay.id)
                        total_received_sum += p_amt
                        total_past_due_cleared += max(Decimal("0.00"), p_alloc_total - this_alloc)
                    settled_payment_method = pay.payment_method
                    settled_payment_number = pay.payment_number

            if total_received_sum > Decimal("0.00"):
                settled_received_amount = total_received_sum
                settled_applied_to_previous = total_past_due_cleared

        if not settled_payment_method:
            terms_up = (inv.payment_terms or "").upper()
            notes_up = (inv.notes or "").upper()
            settled_payment_method = "UPI" if ("UPI" in terms_up or "UPI" in notes_up) else "CASH"

        if inv.status == InvoiceStatus.PAID.value and settled_received_amount is None:
            settled_received_amount = inv.paid_amount or inv.total_amount
            settled_applied_to_previous = Decimal("0.00")

        if inv.status == InvoiceStatus.DRAFT.value and cust_balance is not None:
            settled_closing_balance = cust_balance + inv.total_amount
        else:
            settled_closing_balance = cust_balance if cust_balance is not None else (
                Decimal("0.00") if inv.status == InvoiceStatus.PAID.value and (cust_balance is None or cust_balance <= Decimal("0.00")) else None
            )

        # Calculate in-stock restock suggestion for customer (strictly fail-safe & zero prices)
        restock_sugg = None
        if not is_list:
            db_state = getattr(inv, '_sa_instance_state', None)
            active_db = getattr(db_state, 'session', None) if db_state else None
            if active_db and inv.customer_id:
                try:
                    from app.services.recommendation_service import RecommendationService
                    exclude_pids = [str(getattr(itm, 'product_id', '')) for itm in (inv.items or []) if getattr(itm, 'product_id', None)]
                    current_descs = [getattr(itm, 'item_description', '') for itm in (inv.items or []) if getattr(itm, 'item_description', None)]
                    restock_sugg = RecommendationService.get_customer_restock_suggestion(
                        db=active_db,
                        customer_id=str(inv.customer_id),
                        exclude_product_ids=exclude_pids,
                        current_item_descriptions=current_descs
                    )
                except Exception:
                    restock_sugg = None

        return InvoiceResponse(
            id=inv.id,
            invoice_number=inv.invoice_number,
            customer_id=inv.customer_id,
            customer_name=inv.customer.business_name if inv.customer else "Unknown",
            customer_contact=inv.customer.contact_person if inv.customer else "",
            customer_code=inv.customer.customer_code if inv.customer else "",
            customer_phone=inv.customer.phone if inv.customer else "",
            customer_address=f"{inv.customer.address_line1}, {inv.customer.city} - {inv.customer.pincode}" if inv.customer else "",
            customer_gstin=inv.customer.gstin if inv.customer else "",
            customer_since=cust_since,
            order_id=inv.order_id,
            quotation_id=inv.quotation_id,
            status=inv.status,
            invoice_date=inv.invoice_date,
            due_date=inv.due_date,
            subtotal=inv.subtotal,
            discount_amount=inv.discount_amount,
            taxable_amount=inv.taxable_amount,
            tax_amount=inv.tax_amount,
            total_amount=inv.total_amount,
            paid_amount=inv.paid_amount,
            outstanding_amount=inv.outstanding_amount,
            customer_outstanding_balance=cust_balance,
            received_amount=settled_received_amount,
            applied_to_previous=settled_applied_to_previous,
            payment_method=settled_payment_method,
            settled_payment_number=settled_payment_number,
            closing_balance=settled_closing_balance,
            payment_terms=inv.payment_terms,
            notes=inv.notes,
            walkin_name=getattr(inv, "walkin_name", None),
            walkin_phone=getattr(inv, "walkin_phone", None),
            walkin_address=getattr(inv, "walkin_address", None),
            qr_payload=inv.qr_payload,
            created_at=inv.created_at,
            updated_at=inv.updated_at,
            cogs=invoice_cogs,
            gross_profit=invoice_profit,
            gross_margin_pct=invoice_margin,
            items=items_resp,
            allocations=allocs_resp,
            restock_suggestion=restock_sugg
        )

    @staticmethod
    def list_invoices(
        db: Session,
        customer_id: Optional[str] = None,
        status: Optional[str] = None,
        search: Optional[str] = None,
        from_date: Optional[date] = None,
        to_date: Optional[date] = None,
        skip: int = 0,
        limit: int = 100,
        include_items: Optional[bool] = None
    ) -> List[InvoiceResponse]:
        if include_items is None:
            # Lean by default for global lists; include items when filtered by specific customer
            include_items = bool(customer_id)
        import time
        db_bind_id = id(db.get_bind()) if db.get_bind() is not None else "no_bind"
        cache_key = f"{db_bind_id}_{customer_id}_{status}_{search}_{from_date}_{to_date}_{skip}_{limit}_{include_items}"
        now = time.time()
        if cache_key in _INVOICES_CACHE:
            ts, cached_data = _INVOICES_CACHE[cache_key]
            if now - ts < _INVOICES_CACHE_TTL:
                return cached_data

        if include_items:
            query = db.query(Invoice).options(
                joinedload(Invoice.customer),
                selectinload(Invoice.items)
            )
        else:
            query = db.query(Invoice).options(
                joinedload(Invoice.customer)
            )
        if customer_id:
            query = query.filter(Invoice.customer_id == customer_id)
        if status:
            query = query.filter(Invoice.status == status)
        if from_date:
            query = query.filter(Invoice.invoice_date >= from_date)
        if to_date:
            query = query.filter(Invoice.invoice_date <= to_date)
        if search:
            pattern = f"%{search}%"
            query = query.join(Customer).filter(
                or_(
                    Invoice.invoice_number.ilike(pattern),
                    Invoice.walkin_name.ilike(pattern),
                    Invoice.walkin_phone.ilike(pattern),
                    Customer.business_name.ilike(pattern),
                    Customer.customer_code.ilike(pattern)
                )
            )
        
        invoices = query.order_by(Invoice.invoice_date.desc(), Invoice.created_at.desc()).offset(skip).limit(limit).all()

        cust_ids = list({inv.customer_id for inv in invoices if inv.customer_id})
        balances_map = {}
        shared_party_balances_map = {}
        if cust_ids:
            try:
                from app.services.customer_service import CustomerService
                balances_map = CustomerService.get_customer_balances_map(db, cust_ids)
                shared_cust_ids = list({
                    inv.customer_id for inv in invoices
                    if inv.customer and CustomerService.is_credit_cash_account(inv.customer)
                })
                if shared_cust_ids:
                    shared_party_balances_map = CustomerService.get_shared_credit_party_balances_map(db, shared_cust_ids)
            except Exception:
                balances_map = {}
                shared_party_balances_map = {}

        cost_map = {}
        if include_items:
            all_p_ids = list({itm.product_id for inv in invoices for itm in (inv.items or []) if itm.product_id})
            if all_p_ids:
                try:
                    cost_map = build_product_cost_map(db, product_ids=all_p_ids, fallback_ratio=Decimal("0.80"))
                except Exception:
                    cost_map = {}

        res = [BillingService._build_invoice_response(inv, db, balances_map=balances_map, shared_party_balances_map=shared_party_balances_map, cost_map=cost_map, is_list=True, include_items=include_items) for inv in invoices]
        _INVOICES_CACHE[cache_key] = (now, res)
        return res

    # ----------------------------------------------------
    # QUOTATION MANAGEMENT
    # ----------------------------------------------------
    @staticmethod
    def create_quotation(db: Session, data: QuotationCreate, user_id: Optional[str] = None) -> Quotation:
        customer = db.query(Customer).filter(Customer.id == data.customer_id).first()
        if not customer:
            raise EntityNotFoundException("Customer", data.customer_id)

        items_prep = []
        for itm in data.items:
            product = db.query(Product).filter(Product.id == itm.product_id).first()
            if not product:
                raise EntityNotFoundException("Product", itm.product_id)
            unit_price = itm.unit_price if itm.unit_price is not None else product.base_price
            items_prep.append({
                "product_id": product.id,
                "item_name": product.name,
                "packaging_unit": product.packaging_unit,
                "quantity": itm.quantity,
                "unit_price": unit_price,
                "discount_rate": itm.discount_rate,
                "tax_rate": product.tax_rate
            })

        calc = BillingService.calculate_invoice_totals(items_prep, data.discount_amount)
        quo_num = SequenceService.get_next_sequence(db, "QUO")

        quo = Quotation(
            quotation_number=quo_num,
            customer_id=customer.id,
            status=QuotationStatus.ISSUED.value,
            quotation_date=get_ist_today(),
            valid_until=data.valid_until,
            subtotal=calc["subtotal"],
            discount_amount=calc["discount_amount"],
            taxable_amount=calc["taxable_amount"],
            tax_amount=calc["tax_amount"],
            total_amount=calc["total_amount"],
            terms_and_conditions=data.terms_and_conditions,
            notes=data.notes,
            created_by_id=user_id
        )
        db.add(quo)
        db.flush()

        for itm in calc["items"]:
            q_item = QuotationItem(
                quotation_id=quo.id,
                product_id=itm["product_id"],
                item_name=itm["item_name"],
                packaging_unit=itm["packaging_unit"],
                quantity=itm["quantity"],
                unit_price=itm["unit_price"],
                discount_rate=itm["discount_rate"],
                tax_rate=itm["tax_rate"],
                tax_amount=itm["tax_amount"],
                line_total=itm["line_total"]
            )
            db.add(q_item)

        AuditService.log(db, AuditAction.CREATE, "Quotation", quo.id, user_id=user_id, after_state={"quotation_number": quo_num})
        db.commit()
        db.refresh(quo)
        return quo

    @staticmethod
    def convert_quotation_to_invoice(db: Session, quotation_id: str, user_id: Optional[str] = None) -> Invoice:
        quo = db.query(Quotation).filter(Quotation.id == quotation_id).first()
        if not quo:
            raise EntityNotFoundException("Quotation", quotation_id)
        
        inv_items = [
            InvoiceItemCreate(
                product_id=itm.product_id,
                quantity=itm.quantity,
                unit_price=itm.unit_price,
                discount_rate=itm.discount_rate
            ) for itm in quo.items
        ]

        inv_create = InvoiceCreate(
            customer_id=quo.customer_id,
            quotation_id=quo.id,
            invoice_date=get_ist_today(),
            due_date=get_ist_today() + timedelta(days=15),
            discount_amount=quo.discount_amount,
            notes=f"Generated from Quotation #{quo.quotation_number}",
            auto_issue=True,
            items=inv_items
        )

        invoice = BillingService.create_invoice(db, inv_create, user_id=user_id)
        quo.status = QuotationStatus.ACCEPTED.value
        db.commit()
        return invoice
