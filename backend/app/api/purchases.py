import re
import uuid
from datetime import datetime, timezone
from decimal import Decimal
from typing import Dict, List, Optional, Set
from fastapi import APIRouter, Body, Depends, HTTPException, Query
from sqlalchemy import func
from sqlalchemy.orm import Session, joinedload, defer

from app.core.database import get_db
from app.api.deps import get_current_user
from app.domain.enums import AuditAction
from app.models.catalogue import Product
from app.models.customer import Customer
from app.models.inventory import StockMovement
from app.models.product_alias import ProductAlias
from app.models.purchase import Purchase, PurchaseItem
from app.models.purchase_price_history import PurchasePriceHistory
from app.models.user import User
from app.models.vendor_accounting import VendorPayment, PurchaseReturn
from app.schemas.purchase import (
    PurchaseCreate,
    PurchaseUpdate,
    PurchaseApproveRequest,
    PurchaseResponse,
    PurchaseRejectRequest,
)
from app.services.audit_service import AuditService

router = APIRouter()


def _require_admin(user: User):
    if getattr(user, "role", "").upper() != "ADMIN":
        raise HTTPException(status_code=403, detail="Admin approval required")


def _encode_pack_size(
    pack_size: Optional[str],
    units_per_pack: Decimal,
    pack_divisor: Optional[Decimal] = None,
    exclude_freight: bool = False,
) -> Optional[str]:
    cleaned = re.sub(r"\s*\[(?:x|÷|/)\d+(?:\.\d+)?\]", "", (pack_size or "")).strip()
    cleaned = re.sub(r"\s*\[no-frt\]", "", cleaned, flags=re.IGNORECASE).strip()
    frt_tag = " [no-frt]" if exclude_freight else ""
    div_val = Decimal(str(pack_divisor)) if pack_divisor else Decimal("1")
    if div_val > Decimal("0") and div_val != Decimal("1"):
        d_str = str(div_val.normalize())
        if "." in d_str:
            d_str = d_str.rstrip("0").rstrip(".")
        return f"{cleaned} [÷{d_str}]{frt_tag}".strip()[:50]

    up = Decimal(str(units_per_pack or "1"))
    if up > Decimal("0") and up != Decimal("1"):
        up_str = str(up.normalize())
        if "." in up_str:
            up_str = up_str.rstrip("0").rstrip(".")
        return f"{cleaned} [x{up_str}]{frt_tag}".strip()[:50]
    combined = f"{cleaned}{frt_tag}".strip()
    return combined[:50] if combined else None


def _has_no_freight(pack_size: Optional[str]) -> bool:
    return bool(pack_size and "[no-frt]" in str(pack_size).lower())


def _extract_pack_conversion(pack_size: Optional[str]) -> tuple:
    """Returns (multiplier, divisor) so KG/NOS divide cleanly and CASE/BOX multiply cleanly."""
    if not pack_size:
        return Decimal("1"), Decimal("1")
    m_div = re.search(r"\[(?:÷|/)(\d+(?:\.\d+)?)\]", str(pack_size))
    if m_div:
        try:
            d = Decimal(m_div.group(1))
            if d > Decimal("0"):
                return Decimal("1"), d
        except Exception:
            pass
    m_mul = re.search(r"\[x(\d+(?:\.\d+)?)\]", str(pack_size))
    if m_mul:
        try:
            val = Decimal(m_mul.group(1))
            if val > Decimal("0"):
                return val, Decimal("1")
        except Exception:
            pass
    return Decimal("1"), Decimal("1")


def _to_purchase_response(
    p: Purchase,
    synced_refs: Optional[Set[str]] = None,
    paid_map: Optional[Dict[str, Decimal]] = None,
    db: Optional[Session] = None,
) -> PurchaseResponse:
    res = PurchaseResponse.model_validate(p, from_attributes=True)
    res.has_attachment = bool(p.attachment_name)
    res.round_off = (
        Decimal(str(res.grand_total))
        - (Decimal(str(res.subtotal)) - Decimal(str(res.discount_total)) + Decimal(str(res.tax_total)) + Decimal(str(res.freight_charges)))
    ).quantize(Decimal("0.01"))
    for item_res in res.items:
        mul, div = _extract_pack_conversion(item_res.pack_size)
        item_res.units_per_pack = mul
        item_res.pack_divisor = div
        item_res.exclude_freight = _has_no_freight(item_res.pack_size)
        item_res.stock_qty = ((Decimal(str(item_res.qty)) * mul) / div).quantize(Decimal("0.01"))

    if synced_refs is not None:
        res.stock_synced = p.purchase_number in synced_refs
    elif db is not None:
        res.stock_synced = (
            db.query(StockMovement.id)
            .filter(StockMovement.reference_number == p.purchase_number, StockMovement.movement_type == "RECEIPT")
            .first()
            is not None
        )

    if paid_map is not None:
        res.paid_amount = paid_map.get(p.id, Decimal("0.00"))
    elif db is not None:
        paid_val = (
            db.query(func.coalesce(func.sum(VendorPayment.amount), 0))
            .filter(VendorPayment.purchase_id == p.id, VendorPayment.status == "APPROVED")
            .scalar()
        )
        res.paid_amount = Decimal(str(paid_val or "0.00"))
    return res


def _build_purchase_items(db: Session, items_in) -> tuple:
    subtotal = Decimal("0.00")
    discount_total = Decimal("0.00")
    tax_total = Decimal("0.00")
    item_models = []

    for it in items_in:
        rate_incl_gst = bool(getattr(it, "rate_includes_gst", False)) and Decimal(str(it.tax_rate)) > Decimal("0.00")
        if rate_incl_gst:
            factor = Decimal("1.00") + (Decimal(str(it.tax_rate)) / Decimal("100.00"))
            inclusive_gross = (it.qty * it.unit_price).quantize(Decimal("0.01"))
            inclusive_net = max(Decimal("0.00"), inclusive_gross - it.discount)
            net_excl = (inclusive_net / factor).quantize(Decimal("0.01"))
            tax_amt = (inclusive_net - net_excl).quantize(Decimal("0.01"))
            base = (inclusive_gross / factor).quantize(Decimal("0.01"))
            disc_excl = max(Decimal("0.00"), base - net_excl)
            stored_unit_price = (inclusive_gross / factor / it.qty).quantize(Decimal("0.01")) if it.qty > 0 else it.unit_price
            line_total = inclusive_net
            subtotal += base
            discount_total += disc_excl
            tax_total += tax_amt
        else:
            base = (it.qty * it.unit_price).quantize(Decimal("0.01"))
            net = max(Decimal("0.00"), base - it.discount)
            tax_amt = (net * it.tax_rate / Decimal("100.00")).quantize(Decimal("0.01"))
            stored_unit_price = it.unit_price
            line_total = net + tax_amt
            subtotal += base
            discount_total += it.discount
            tax_total += tax_amt

        anomaly = False
        if it.product_id:
            up = Decimal(str(getattr(it, "units_per_pack", Decimal("1")) or Decimal("1")))
            div_val = Decimal(str(getattr(it, "pack_divisor", None) or Decimal("1")))
            eff_unit_rate = ((Decimal(str(stored_unit_price)) * div_val) / up).quantize(Decimal("0.01")) if up > 0 else Decimal(str(stored_unit_price))
            prev_hist = (
                db.query(PurchasePriceHistory)
                .filter(PurchasePriceHistory.product_id == it.product_id)
                .order_by(PurchasePriceHistory.effective_date.desc(), PurchasePriceHistory.created_at.desc())
                .first()
            )
            if prev_hist and eff_unit_rate > Decimal(str(prev_hist.base_unit_price)):
                anomaly = True

        item_models.append(
            PurchaseItem(
                product_id=it.product_id or None,
                raw_description=it.raw_description.strip(),
                brand=it.brand,
                pack_size=_encode_pack_size(
                    it.pack_size,
                    getattr(it, "units_per_pack", Decimal("1")),
                    getattr(it, "pack_divisor", None),
                    bool(getattr(it, "exclude_freight", False)),
                ),
                qty=it.qty,
                unit=it.unit,
                unit_price=stored_unit_price,
                discount=disc_excl if rate_incl_gst else it.discount,
                tax_rate=it.tax_rate,
                line_total=line_total,
                price_anomaly_flag=anomaly,
                override_reason=it.override_reason,
            )
        )
    return subtotal, discount_total, tax_total, item_models


def _apply_approval_effects(
    db: Session,
    purchase: Purchase,
    user_id: Optional[str],
    sync_stock: bool = False,
    update_cost: bool = True,
    remember_aliases: bool = True,
    spread_freight: bool = False,
) -> None:
    vendor = purchase.vendor or db.query(Customer).filter(Customer.id == purchase.vendor_id).first()
    vendor_name = vendor.business_name if vendor else "Supplier"

    freight_pool = Decimal(str(purchase.freight_charges or "0.00")) if spread_freight else Decimal("0.00")
    mapped_items = [x for x in purchase.items if x.product_id]
    freight_eligible_items = [x for x in mapped_items if not _has_no_freight(x.pack_size)]
    eligible_value_sum = sum((Decimal(str(x.line_total or "0.00")) for x in freight_eligible_items), Decimal("0.00"))

    for it in purchase.items:
        if not it.product_id:
            continue
        mul, div = _extract_pack_conversion(it.pack_size)
        stock_qty = ((Decimal(str(it.qty)) * mul) / div).quantize(Decimal("0.01"))
        if stock_qty <= Decimal("0.00"):
            continue
        base_per_unit = ((Decimal(str(it.unit_price)) * div) / mul).quantize(Decimal("0.01"))
        freight_share = Decimal("0.00")
        if freight_pool > Decimal("0.00") and not _has_no_freight(it.pack_size) and len(freight_eligible_items) > 0:
            if eligible_value_sum > Decimal("0.00"):
                freight_share = freight_pool * (Decimal(str(it.line_total or "0.00")) / eligible_value_sum)
            else:
                freight_share = freight_pool / Decimal(str(len(freight_eligible_items)))
        landed = ((Decimal(str(it.line_total)) + freight_share) / stock_qty).quantize(Decimal("0.01"))

        db.add(
            PurchasePriceHistory(
                product_id=it.product_id,
                vendor_id=purchase.vendor_id,
                purchase_id=purchase.id,
                effective_date=purchase.invoice_date,
                base_unit_price=base_per_unit,
                landed_unit_cost=landed,
                qty=stock_qty,
            )
        )

        prod = db.query(Product).filter(Product.id == it.product_id).with_for_update().first()
        if prod and update_cost:
            prod.purchase_cost = landed

        if remember_aliases and it.raw_description:
            raw_clean = it.raw_description.strip()
            existing_alias = (
                db.query(ProductAlias)
                .filter(
                    ProductAlias.vendor_id == purchase.vendor_id,
                    func.lower(ProductAlias.raw_name) == raw_clean.lower(),
                )
                .first()
            )
            if existing_alias:
                existing_alias.product_id = it.product_id
                existing_alias.pack_size = it.pack_size or existing_alias.pack_size
                existing_alias.unit = it.unit or existing_alias.unit
            else:
                db.add(
                    ProductAlias(
                        vendor_id=purchase.vendor_id,
                        product_id=it.product_id,
                        raw_name=raw_clean[:255],
                        pack_size=it.pack_size,
                        unit=it.unit,
                        confirmed_by_admin=True,
                    )
                )

        if sync_stock and prod:
            dup_by_pur = (
                db.query(StockMovement.id)
                .filter(
                    StockMovement.product_id == prod.id,
                    StockMovement.reference_number == purchase.purchase_number,
                    StockMovement.movement_type == "RECEIPT",
                )
                .first()
            )
            dup_by_supp_inv = None
            if purchase.supplier_invoice_no:
                dup_by_supp_inv = (
                    db.query(StockMovement.id)
                    .filter(
                        StockMovement.product_id == prod.id,
                        StockMovement.movement_type == "RECEIPT",
                        StockMovement.supplier.ilike(vendor_name),
                        StockMovement.supplier_invoice_number == purchase.supplier_invoice_no.strip(),
                    )
                    .first()
                )
            if not dup_by_pur and not dup_by_supp_inv:
                prev_stock = Decimal(str(prod.current_stock or "0.00"))
                new_stock = prev_stock + stock_qty
                prod.current_stock = new_stock
                note_extra = ""
                if div != Decimal("1"):
                    note_extra = f" [{it.qty} {it.unit} ÷ {div.normalize()} = {stock_qty} units]"
                elif mul != Decimal("1"):
                    note_extra = f" [x{mul.normalize()} units/pack]"
                db.add(
                    StockMovement(
                        product_id=prod.id,
                        movement_type="RECEIPT",
                        quantity_change=stock_qty,
                        previous_stock=prev_stock,
                        new_stock=new_stock,
                        unit=prod.packaging_unit or it.unit or "PACKET",
                        purchase_cost=landed,
                        supplier=vendor_name,
                        reference_type="PURCHASE",
                        reference_number=purchase.purchase_number,
                        supplier_invoice_number=(purchase.supplier_invoice_no or "").strip() or None,
                        reason="Purchase Bill Approved",
                        notes=f"Auto-synced from {vendor_name} ({purchase.purchase_number}){note_extra}",
                        created_by_id=user_id,
                    )
                )


def _reverse_approval_effects(db: Session, purchase: Purchase) -> bool:
    """Reverses PriceHistory and Purchase StockMovements atomically. Returns whether stock was synced."""
    db.query(PurchasePriceHistory).filter(PurchasePriceHistory.purchase_id == purchase.id).delete(synchronize_session=False)

    movements = (
        db.query(StockMovement)
        .filter(
            StockMovement.reference_number == purchase.purchase_number,
            StockMovement.movement_type == "RECEIPT",
        )
        .all()
    )
    was_synced = len(movements) > 0
    for mov in movements:
        prod = db.query(Product).filter(Product.id == mov.product_id).with_for_update().first()
        if prod:
            prev_stock = Decimal(str(prod.current_stock or "0.00"))
            prod.current_stock = max(Decimal("0.00"), prev_stock - Decimal(str(mov.quantity_change or "0.00")))
        db.delete(mov)
    db.flush()
    return was_synced


@router.get("", response_model=List[PurchaseResponse])
def list_purchases(
    vendor_id: Optional[str] = None,
    status: Optional[str] = None,
    entry_mode: Optional[str] = None,
    skip: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=200),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    q = db.query(Purchase).options(defer(Purchase.attachment_data), joinedload(Purchase.items))
    if vendor_id:
        q = q.filter(Purchase.vendor_id == vendor_id)
    if status:
        q = q.filter(Purchase.status == status)
    if entry_mode:
        q = q.filter(Purchase.entry_mode == entry_mode)
    rows = q.order_by(Purchase.invoice_date.desc(), Purchase.created_at.desc()).offset(skip).limit(limit).all()

    pur_nums = [r.purchase_number for r in rows if r.purchase_number]
    pur_ids = [r.id for r in rows]
    synced_refs: Set[str] = set()
    paid_map: Dict[str, Decimal] = {}

    if pur_nums:
        synced_rows = (
            db.query(StockMovement.reference_number)
            .filter(StockMovement.reference_number.in_(pur_nums), StockMovement.movement_type == "RECEIPT")
            .distinct()
            .all()
        )
        synced_refs = {row[0] for row in synced_rows if row[0]}

    if pur_ids:
        paid_rows = (
            db.query(VendorPayment.purchase_id, func.coalesce(func.sum(VendorPayment.amount), 0))
            .filter(VendorPayment.purchase_id.in_(pur_ids), VendorPayment.status == "APPROVED")
            .group_by(VendorPayment.purchase_id)
            .all()
        )
        paid_map = {row[0]: Decimal(str(row[1] or "0.00")) for row in paid_rows if row[0]}

    return [_to_purchase_response(r, synced_refs=synced_refs, paid_map=paid_map) for r in rows]


@router.get("/{purchase_id}/attachment")
def get_purchase_attachment(
    purchase_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    purchase = db.query(Purchase).filter(Purchase.id == purchase_id).first()
    if not purchase or not purchase.attachment_data:
        raise HTTPException(status_code=404, detail="Attachment not found")
    return {
        "purchase_id": purchase.id,
        "purchase_number": purchase.purchase_number,
        "attachment_name": purchase.attachment_name,
        "attachment_mime": purchase.attachment_mime,
        "attachment_data": purchase.attachment_data,
    }


@router.post("", response_model=PurchaseResponse)
def create_purchase(
    data: PurchaseCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    vendor = db.query(Customer).filter(Customer.id == data.vendor_id).first()
    if not vendor or vendor.party_type not in ("SUPPLIER", "BOTH"):
        raise HTTPException(status_code=400, detail="Invalid supplier/vendor")

    if data.attachment_data and len(data.attachment_data) > 700_000:
        raise HTTPException(status_code=400, detail="Attachment too large (max ~500 KB compressed)")

    subtotal, discount_total, tax_total, item_models = _build_purchase_items(db, data.items)
    grand_total = max(Decimal("0.00"), subtotal - discount_total + tax_total + data.freight_charges + data.round_off)
    pur_no = f"PUR-{data.invoice_date.strftime('%Y%m')}-{str(uuid.uuid4())[:6].upper()}"

    is_admin = getattr(current_user, "role", "").upper() == "ADMIN"
    if data.auto_approve and not is_admin:
        raise HTTPException(status_code=403, detail="Admin role required to auto-approve purchase bill")

    purchase = Purchase(
        purchase_number=pur_no,
        vendor_id=data.vendor_id,
        supplier_invoice_no=data.supplier_invoice_no,
        invoice_date=data.invoice_date,
        receipt_date=data.receipt_date,
        entry_mode=data.entry_mode,
        subtotal=subtotal,
        discount_total=discount_total,
        tax_total=tax_total,
        freight_charges=data.freight_charges,
        grand_total=grand_total,
        status="APPROVED" if data.auto_approve else "DRAFT",
        notes=data.notes,
        attachment_name=data.attachment_name,
        attachment_mime=data.attachment_mime,
        attachment_data=data.attachment_data,
        created_by_id=current_user.id,
        approved_by_id=current_user.id if data.auto_approve else None,
        approved_at=datetime.now(timezone.utc) if data.auto_approve else None,
        items=item_models,
    )
    db.add(purchase)
    db.flush()

    if data.auto_approve:
        _apply_approval_effects(
            db,
            purchase,
            user_id=current_user.id,
            sync_stock=data.sync_stock,
            update_cost=data.update_cost,
            remember_aliases=data.remember_aliases,
            spread_freight=data.spread_freight,
        )

    db.commit()
    db.refresh(purchase)
    if data.auto_approve:
        from app.services.reporting_service import invalidate_reporting_caches
        invalidate_reporting_caches()
    return _to_purchase_response(purchase, db=db)


@router.put("/{purchase_id}", response_model=PurchaseResponse)
def update_purchase(
    purchase_id: str,
    data: PurchaseUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    purchase = db.query(Purchase).options(joinedload(Purchase.items)).filter(Purchase.id == purchase_id).first()
    if not purchase:
        raise HTTPException(status_code=404, detail="Purchase not found")

    is_admin = getattr(current_user, "role", "").upper() == "ADMIN"
    was_approved = purchase.status == "APPROVED"
    if was_approved and not is_admin:
        raise HTTPException(status_code=403, detail="Only Admin can modify an approved purchase bill")

    if data.vendor_id and data.vendor_id != purchase.vendor_id:
        vendor = db.query(Customer).filter(Customer.id == data.vendor_id).first()
        if not vendor or vendor.party_type not in ("SUPPLIER", "BOTH"):
            raise HTTPException(status_code=400, detail="Invalid supplier/vendor")
        purchase.vendor_id = data.vendor_id

    if data.attachment_data and len(data.attachment_data) > 700_000:
        raise HTTPException(status_code=400, detail="Attachment too large (max ~500 KB compressed)")

    was_synced = False
    if was_approved:
        was_synced = _reverse_approval_effects(db, purchase)

    before_total = str(purchase.grand_total)
    if data.supplier_invoice_no is not None:
        purchase.supplier_invoice_no = data.supplier_invoice_no
    if data.invoice_date is not None:
        purchase.invoice_date = data.invoice_date
    if data.receipt_date is not None:
        purchase.receipt_date = data.receipt_date
    if data.entry_mode is not None:
        purchase.entry_mode = data.entry_mode
    purchase.freight_charges = data.freight_charges
    purchase.notes = data.notes
    if not data.keep_existing_attachment or data.attachment_data is not None:
        purchase.attachment_name = data.attachment_name
        purchase.attachment_mime = data.attachment_mime
        purchase.attachment_data = data.attachment_data

    # Replace items cleanly (clear relationship so delete-orphan removes from DB AND in-memory list)
    purchase.items.clear()
    db.flush()

    subtotal, discount_total, tax_total, new_items = _build_purchase_items(db, data.items)
    purchase.items.extend(new_items)

    purchase.subtotal = subtotal
    purchase.discount_total = discount_total
    purchase.tax_total = tax_total
    purchase.grand_total = max(Decimal("0.00"), subtotal - discount_total + tax_total + purchase.freight_charges + data.round_off)
    db.flush()

    if was_approved:
        target_sync = data.sync_stock if data.sync_stock is not None else was_synced
        _apply_approval_effects(
            db,
            purchase,
            user_id=current_user.id,
            sync_stock=target_sync,
            update_cost=data.update_cost,
            remember_aliases=data.remember_aliases,
            spread_freight=data.spread_freight,
        )

    AuditService.log(
        db=db,
        action=AuditAction.UPDATE,
        entity_name="Purchase",
        entity_id=purchase.id,
        user_id=current_user.id,
        username=getattr(current_user, "username", None),
        user_role=getattr(current_user, "role", None),
        before_state={"grand_total": before_total, "status": purchase.status},
        after_state={"grand_total": str(purchase.grand_total), "items_count": len(new_items)},
    )
    db.commit()
    db.refresh(purchase)
    if was_approved:
        from app.services.reporting_service import invalidate_reporting_caches
        invalidate_reporting_caches()
    return _to_purchase_response(purchase, db=db)


@router.delete("/{purchase_id}")
def delete_purchase(
    purchase_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    purchase = db.query(Purchase).options(joinedload(Purchase.items)).filter(Purchase.id == purchase_id).first()
    if not purchase:
        raise HTTPException(status_code=404, detail="Purchase not found")

    is_admin = getattr(current_user, "role", "").upper() == "ADMIN"
    if purchase.status == "APPROVED" and not is_admin:
        raise HTTPException(status_code=403, detail="Only Admin can delete an approved purchase bill")

    linked_pay = (
        db.query(VendorPayment.id)
        .filter(VendorPayment.purchase_id == purchase.id, VendorPayment.status == "APPROVED")
        .first()
    )
    if linked_pay:
        raise HTTPException(status_code=400, detail="Cannot delete bill with approved vendor payments linked to it.")

    linked_ret = (
        db.query(PurchaseReturn.id)
        .filter(PurchaseReturn.purchase_id == purchase.id, PurchaseReturn.status == "APPROVED")
        .first()
    )
    if linked_ret:
        raise HTTPException(status_code=400, detail="Cannot delete bill with approved purchase returns linked to it.")

    was_synced = _reverse_approval_effects(db, purchase)
    db.query(VendorPayment).filter(VendorPayment.purchase_id == purchase.id).update({"purchase_id": None}, synchronize_session=False)
    db.query(PurchaseReturn).filter(PurchaseReturn.purchase_id == purchase.id).delete(synchronize_session=False)

    AuditService.log(
        db=db,
        action=AuditAction.DELETE,
        entity_name="Purchase",
        entity_id=purchase.id,
        user_id=current_user.id,
        username=getattr(current_user, "username", None),
        user_role=getattr(current_user, "role", None),
        before_state={
            "purchase_number": purchase.purchase_number,
            "grand_total": str(purchase.grand_total),
            "status": purchase.status,
            "stock_reversed": was_synced,
        },
    )
    db.delete(purchase)
    db.commit()
    return {"success": True, "deleted_id": purchase_id, "stock_reversed": was_synced}


@router.post("/{purchase_id}/submit", response_model=PurchaseResponse)
def submit_purchase(
    purchase_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    purchase = db.query(Purchase).options(joinedload(Purchase.items)).filter(Purchase.id == purchase_id).first()
    if not purchase:
        raise HTTPException(status_code=404, detail="Purchase not found")
    if purchase.status not in ("DRAFT", "REJECTED"):
        raise HTTPException(status_code=400, detail=f"Cannot submit purchase in status {purchase.status}")
    purchase.status = "SUBMITTED"
    purchase.rejection_reason = None
    db.commit()
    db.refresh(purchase)
    return _to_purchase_response(purchase, db=db)


@router.post("/{purchase_id}/approve", response_model=PurchaseResponse)
def approve_purchase(
    purchase_id: str,
    req: Optional[PurchaseApproveRequest] = Body(default=None),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _require_admin(current_user)
    purchase = db.query(Purchase).options(joinedload(Purchase.items)).filter(Purchase.id == purchase_id).first()
    if not purchase:
        raise HTTPException(status_code=404, detail="Purchase not found")
    if purchase.status not in ("DRAFT", "SUBMITTED", "UNDER_REVIEW"):
        raise HTTPException(status_code=400, detail=f"Cannot approve purchase in status {purchase.status}")

    purchase.status = "APPROVED"
    purchase.approved_by_id = current_user.id
    purchase.approved_at = datetime.now(timezone.utc)
    _apply_approval_effects(
        db,
        purchase,
        user_id=current_user.id,
        sync_stock=bool(req.sync_stock) if req else False,
        update_cost=bool(req.update_cost) if req else True,
        remember_aliases=bool(req.remember_aliases) if req else True,
        spread_freight=bool(req.spread_freight) if req else False,
    )
    db.commit()
    db.refresh(purchase)
    from app.services.reporting_service import invalidate_reporting_caches
    invalidate_reporting_caches()
    return _to_purchase_response(purchase, db=db)


@router.post("/{purchase_id}/reject", response_model=PurchaseResponse)
def reject_purchase(
    purchase_id: str,
    body: PurchaseRejectRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _require_admin(current_user)
    purchase = db.query(Purchase).options(joinedload(Purchase.items)).filter(Purchase.id == purchase_id).first()
    if not purchase:
        raise HTTPException(status_code=404, detail="Purchase not found")
    if purchase.status not in ("SUBMITTED", "UNDER_REVIEW"):
        raise HTTPException(status_code=400, detail=f"Cannot reject purchase in status {purchase.status}")
    purchase.status = "REJECTED"
    purchase.rejection_reason = body.reason
    db.commit()
    db.refresh(purchase)
    return _to_purchase_response(purchase, db=db)
