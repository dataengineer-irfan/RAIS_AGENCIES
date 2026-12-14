import uuid
from datetime import datetime, timezone
from decimal import Decimal
from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session, joinedload, defer

from app.core.database import get_db
from app.api.deps import get_current_user
from app.models.customer import Customer
from app.models.purchase import Purchase, PurchaseItem
from app.models.purchase_price_history import PurchasePriceHistory
from app.models.user import User
from app.schemas.purchase import PurchaseCreate, PurchaseResponse, PurchaseRejectRequest

router = APIRouter()


def _require_admin(user: User):
    if getattr(user, "role", "").upper() != "ADMIN":
        raise HTTPException(status_code=403, detail="Admin approval required")


def _to_purchase_response(p: Purchase) -> PurchaseResponse:
    res = PurchaseResponse.model_validate(p, from_attributes=True)
    res.has_attachment = bool(p.attachment_name)
    return res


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
    return [_to_purchase_response(r) for r in rows]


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

    subtotal = Decimal("0.00")
    discount_total = Decimal("0.00")
    tax_total = Decimal("0.00")
    item_models = []

    for it in data.items:
        base = (it.qty * it.unit_price).quantize(Decimal("0.01"))
        net = max(Decimal("0.00"), base - it.discount)
        tax_amt = (net * it.tax_rate / Decimal("100.00")).quantize(Decimal("0.01"))
        line_total = net + tax_amt
        subtotal += base
        discount_total += it.discount
        tax_total += tax_amt

        anomaly = False
        if it.product_id:
            prev_hist = (
                db.query(PurchasePriceHistory)
                .filter(PurchasePriceHistory.product_id == it.product_id)
                .order_by(PurchasePriceHistory.effective_date.desc(), PurchasePriceHistory.created_at.desc())
                .first()
            )
            if prev_hist and Decimal(str(it.unit_price)) > Decimal(str(prev_hist.base_unit_price)):
                anomaly = True

        item_models.append(
            PurchaseItem(
                product_id=it.product_id,
                raw_description=it.raw_description,
                brand=it.brand,
                pack_size=it.pack_size,
                qty=it.qty,
                unit=it.unit,
                unit_price=it.unit_price,
                discount=it.discount,
                tax_rate=it.tax_rate,
                line_total=line_total,
                price_anomaly_flag=anomaly,
                override_reason=it.override_reason,
            )
        )

    grand_total = max(Decimal("0.00"), subtotal - discount_total + tax_total + data.freight_charges)
    pur_no = f"PUR-{data.invoice_date.strftime('%Y%m')}-{str(uuid.uuid4())[:6].upper()}"

    if data.attachment_data and len(data.attachment_data) > 700_000:
        raise HTTPException(status_code=400, detail="Attachment too large (max ~500 KB compressed)")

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
        status="DRAFT",
        notes=data.notes,
        attachment_name=data.attachment_name,
        attachment_mime=data.attachment_mime,
        attachment_data=data.attachment_data,
        created_by_id=current_user.id,
        items=item_models,
    )
    db.add(purchase)
    db.commit()
    db.refresh(purchase)
    return _to_purchase_response(purchase)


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
    return _to_purchase_response(purchase)


@router.post("/{purchase_id}/approve", response_model=PurchaseResponse)
def approve_purchase(
    purchase_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _require_admin(current_user)
    purchase = db.query(Purchase).options(joinedload(Purchase.items)).filter(Purchase.id == purchase_id).first()
    if not purchase:
        raise HTTPException(status_code=404, detail="Purchase not found")
    if purchase.status not in ("SUBMITTED", "UNDER_REVIEW"):
        raise HTTPException(status_code=400, detail=f"Cannot approve purchase in status {purchase.status}")
    purchase.status = "APPROVED"
    purchase.approved_by_id = current_user.id
    purchase.approved_at = datetime.now(timezone.utc)
    # Record official price history only upon Admin approval
    for it in purchase.items:
        if it.product_id:
            landed = (Decimal(str(it.line_total)) / Decimal(str(it.qty))).quantize(Decimal("0.01"))
            db.add(
                PurchasePriceHistory(
                    product_id=it.product_id,
                    vendor_id=purchase.vendor_id,
                    purchase_id=purchase.id,
                    effective_date=purchase.invoice_date,
                    base_unit_price=it.unit_price,
                    landed_unit_cost=landed,
                    qty=it.qty,
                )
            )
    # Note: Stock/inventory is intentionally NOT modified (Stock Isolation).
    db.commit()
    db.refresh(purchase)
    return _to_purchase_response(purchase)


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
    return _to_purchase_response(purchase)
