import re
import uuid
from datetime import date, timedelta
from decimal import Decimal
from typing import List, Optional
from pydantic import BaseModel
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session
from sqlalchemy import or_, func

from app.core.database import get_db
from app.api.deps import get_current_user, require_admin
from app.models.customer import Customer
from app.models.invoice import Invoice
from app.models.purchase import Purchase
from app.models.product_alias import ProductAlias
from app.models.user import User
from app.models.vendor_accounting import VendorPayment, ContraSettlement, PurchaseReturn
from app.services.customer_service import CustomerService
from app.schemas.vendor import (
    VendorCreate,
    VendorUpdate,
    VendorResponse,
    ProductAliasCreate,
    ProductAliasResponse,
)

router = APIRouter()


def _parse_credit_days(payment_terms: Optional[str]) -> int:
    if not payment_terms:
        return 0
    m = re.search(r"(\d+)\s*(?:day|days|d)\b", str(payment_terms), re.IGNORECASE)
    if m:
        try:
            return max(0, int(m.group(1)))
        except ValueError:
            return 0
    return 0


def _enrich_vendor_positions(db: Session, vendors: List[Customer]) -> List[VendorResponse]:
    if not vendors:
        return []
    v_ids = [v.id for v in vendors]

    pur_rows = (
        db.query(Purchase.vendor_id, func.coalesce(func.sum(Purchase.grand_total), 0))
        .filter(Purchase.vendor_id.in_(v_ids), Purchase.status == "APPROVED")
        .group_by(Purchase.vendor_id)
        .all()
    )
    pur_map = {vid: Decimal(str(amt or 0)) for vid, amt in pur_rows}

    pay_rows = (
        db.query(VendorPayment.vendor_id, func.coalesce(func.sum(VendorPayment.amount), 0))
        .filter(VendorPayment.vendor_id.in_(v_ids), VendorPayment.status == "APPROVED")
        .group_by(VendorPayment.vendor_id)
        .all()
    )
    pay_map = {vid: Decimal(str(amt or 0)) for vid, amt in pay_rows}

    ret_rows = (
        db.query(PurchaseReturn.vendor_id, func.coalesce(func.sum(PurchaseReturn.amount), 0))
        .filter(PurchaseReturn.vendor_id.in_(v_ids), PurchaseReturn.status == "APPROVED")
        .group_by(PurchaseReturn.vendor_id)
        .all()
    )
    ret_map = {vid: Decimal(str(amt or 0)) for vid, amt in ret_rows}

    con_rows = (
        db.query(ContraSettlement.party_id, func.coalesce(func.sum(ContraSettlement.amount), 0))
        .filter(ContraSettlement.party_id.in_(v_ids), ContraSettlement.status == "APPROVED")
        .group_by(ContraSettlement.party_id)
        .all()
    )
    con_map = {vid: Decimal(str(amt or 0)) for vid, amt in con_rows}

    sale_rows = (
        db.query(Invoice.customer_id, func.coalesce(func.sum(Invoice.outstanding_amount), 0))
        .filter(Invoice.customer_id.in_(v_ids), Invoice.status != "CANCELLED")
        .group_by(Invoice.customer_id)
        .all()
    )
    sale_map = {vid: Decimal(str(amt or 0)) for vid, amt in sale_rows}

    # Check overdue bills cleanly in 1 query (no N+1)
    paid_by_bill_rows = (
        db.query(VendorPayment.purchase_id, func.coalesce(func.sum(VendorPayment.amount), 0))
        .filter(
            VendorPayment.vendor_id.in_(v_ids),
            VendorPayment.purchase_id.isnot(None),
            VendorPayment.status == "APPROVED",
        )
        .group_by(VendorPayment.purchase_id)
        .all()
    )
    paid_by_bill = {pid: Decimal(str(amt or 0)) for pid, amt in paid_by_bill_rows}

    approved_bills = (
        db.query(Purchase.id, Purchase.vendor_id, Purchase.invoice_date, Purchase.receipt_date, Purchase.grand_total)
        .filter(Purchase.vendor_id.in_(v_ids), Purchase.status == "APPROVED")
        .all()
    )
    credit_days_map = {v.id: _parse_credit_days(v.payment_terms) for v in vendors}
    today = date.today()
    overdue_cnt = {}
    overdue_amt = {}
    for b_id, b_vid, b_inv_dt, b_rec_dt, b_total in approved_bills:
        total_d = Decimal(str(b_total or 0))
        paid_d = paid_by_bill.get(b_id, Decimal("0.00"))
        unpaid = max(Decimal("0.00"), total_d - paid_d)
        if unpaid <= Decimal("0.01"):
            continue
        due_dt = None
        if b_rec_dt and b_inv_dt and b_rec_dt > b_inv_dt:
            due_dt = b_rec_dt
        elif credit_days_map.get(b_vid, 0) > 0 and b_inv_dt:
            due_dt = b_inv_dt + timedelta(days=credit_days_map[b_vid])
        if due_dt and due_dt < today:
            overdue_cnt[b_vid] = overdue_cnt.get(b_vid, 0) + 1
            overdue_amt[b_vid] = overdue_amt.get(b_vid, Decimal("0.00")) + unpaid

    out = []
    for v in vendors:
        vid = v.id
        opening_pay = Decimal(str(v.opening_payable_balance or 0))
        payable = opening_pay + pur_map.get(vid, Decimal("0")) - pay_map.get(vid, Decimal("0")) - ret_map.get(vid, Decimal("0")) - con_map.get(vid, Decimal("0"))
        receivable = max(Decimal("0.00"), sale_map.get(vid, Decimal("0")) - con_map.get(vid, Decimal("0")))
        net_pos = receivable - payable
        res = VendorResponse.model_validate(v, from_attributes=True)
        res.payable_by_rais = payable.quantize(Decimal("0.01"))
        res.receivable_by_rais = receivable.quantize(Decimal("0.01"))
        res.net_position = net_pos.quantize(Decimal("0.01"))
        res.overdue_bills_count = overdue_cnt.get(vid, 0)
        res.overdue_amount = min(max(Decimal("0.00"), res.payable_by_rais), overdue_amt.get(vid, Decimal("0.00"))).quantize(Decimal("0.01"))
        out.append(res)
    return out


@router.get("", response_model=List[VendorResponse])
def list_vendors(
    party_type: Optional[str] = Query(None, description="Filter: SUPPLIER, BOTH, or ALL"),
    search: Optional[str] = Query(None),
    skip: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=200),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    q = db.query(Customer)
    if party_type and party_type != "ALL":
        if party_type == "SUPPLIER":
            q = q.filter(Customer.party_type.in_(["SUPPLIER", "BOTH"]))
        else:
            q = q.filter(Customer.party_type == party_type)
    else:
        q = q.filter(Customer.party_type.in_(["SUPPLIER", "BOTH"]))

    if search:
        like = f"%{search.strip()}%"
        q = q.filter(
            or_(
                Customer.business_name.ilike(like),
                Customer.customer_code.ilike(like),
                Customer.phone.ilike(like),
            )
        )
    vendors = q.order_by(Customer.business_name.asc()).offset(skip).limit(limit).all()
    return _enrich_vendor_positions(db, vendors)


class PartyMergeRequest(BaseModel):
    target_id: str
    source_id: str


@router.post("/merge", response_model=VendorResponse)
def merge_vendor_into_party(
    data: PartyMergeRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
):
    """Admin-only merge of a duplicate vendor/customer row into a single canonical party."""
    merged = CustomerService.merge_parties(db, data.target_id, data.source_id)
    return _enrich_vendor_positions(db, [merged])[0]


@router.post("", response_model=VendorResponse)
def create_vendor(
    data: VendorCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    # Prevent creating a duplicate VEND- row when the party already exists under Customers/Vendors
    existing = CustomerService.find_party_by_normalized_name(db, data.business_name)
    if existing:
        existing_pt = (existing.party_type or "CUSTOMER").upper()
        if existing_pt in ("CUSTOMER", "BOTH") or data.party_type == "BOTH":
            existing.party_type = "BOTH"
        elif not existing.party_type:
            existing.party_type = data.party_type

        for field in ("gstin", "payment_terms", "preferred_payment_method", "email"):
            val = getattr(data, field, None)
            if val and not getattr(existing, field, None):
                setattr(existing, field, val)
        if data.notes and data.notes.strip():
            prev_notes = (existing.notes or "").strip()
            if data.notes.strip() not in prev_notes:
                existing.notes = f"{prev_notes}\n{data.notes.strip()}".strip() if prev_notes else data.notes.strip()
        if Decimal(str(existing.opening_payable_balance or "0.00")) == Decimal("0.00") and Decimal(str(data.opening_payable_balance or "0.00")) > Decimal("0.00"):
            existing.opening_payable_balance = data.opening_payable_balance

        db.commit()
        db.refresh(existing)
        CustomerService.invalidate_alerts_cache()
        return _enrich_vendor_positions(db, [existing])[0]

    code = f"VEND-{str(uuid.uuid4())[:6].upper()}"
    vendor = Customer(
        customer_code=code,
        business_name=data.business_name,
        contact_person=data.contact_person,
        phone=data.phone,
        email=data.email,
        address_line1=data.address_line1,
        city=data.city,
        state=data.state,
        pincode=data.pincode,
        party_type=data.party_type,
        gstin=data.gstin,
        payment_terms=data.payment_terms,
        preferred_payment_method=data.preferred_payment_method,
        opening_payable_balance=data.opening_payable_balance,
        notes=data.notes,
    )
    db.add(vendor)
    db.commit()
    db.refresh(vendor)
    CustomerService.invalidate_alerts_cache()
    return _enrich_vendor_positions(db, [vendor])[0]


@router.put("/{vendor_id}", response_model=VendorResponse)
def update_vendor(
    vendor_id: str,
    data: VendorUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    vendor = db.query(Customer).filter(Customer.id == vendor_id).first()
    if not vendor:
        raise HTTPException(status_code=404, detail="Vendor not found")
    for field, value in data.model_dump(exclude_unset=True).items():
        setattr(vendor, field, value)
    db.commit()
    db.refresh(vendor)
    CustomerService.invalidate_alerts_cache()
    return _enrich_vendor_positions(db, [vendor])[0]


@router.get("/aliases", response_model=List[ProductAliasResponse])
def list_product_aliases(
    vendor_id: Optional[str] = None,
    skip: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=200),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    q = db.query(ProductAlias)
    if vendor_id:
        q = q.filter(ProductAlias.vendor_id == vendor_id)
    return q.offset(skip).limit(limit).all()


@router.post("/aliases", response_model=ProductAliasResponse)
def create_product_alias(
    data: ProductAliasCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    is_admin = getattr(current_user, "role", "").upper() == "ADMIN"
    alias = ProductAlias(
        vendor_id=data.vendor_id,
        product_id=data.product_id,
        raw_name=data.raw_name,
        pack_size=data.pack_size,
        unit=data.unit,
        confirmed_by_admin=data.confirmed_by_admin if is_admin else False,
    )
    db.add(alias)
    db.commit()
    db.refresh(alias)
    return alias
