import uuid
from datetime import date, datetime, timezone
from decimal import Decimal
from typing import Literal, Optional
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.api.deps import get_current_user
from app.models.customer import Customer
from app.models.invoice import Invoice
from app.models.purchase import Purchase
from app.models.user import User
from app.models.vendor_accounting import VendorPayment, ContraSettlement, PurchaseReturn

router = APIRouter()


def _require_admin(user: User):
    if getattr(user, "role", "").upper() != "ADMIN":
        raise HTTPException(status_code=403, detail="Admin approval required")


class VendorPaymentCreate(BaseModel):
    vendor_id: str
    purchase_id: Optional[str] = None
    payment_date: date
    amount: Decimal = Field(..., gt=0)
    payment_mode: Literal["CASH", "UPI", "BANK"]
    reference_number: Optional[str] = None
    notes: Optional[str] = None
    auto_approve: bool = False


class ContraCreate(BaseModel):
    party_id: str
    settlement_date: date
    amount: Decimal = Field(..., gt=0)
    notes: Optional[str] = None
    auto_approve: bool = False


class PurchaseReturnCreate(BaseModel):
    purchase_id: str
    vendor_id: str
    return_date: date
    reason: Literal["DAMAGED", "SHORT", "EXPIRED", "RATE_DISPUTE", "OTHER"]
    amount: Decimal = Field(..., gt=0)
    notes: Optional[str] = None
    auto_approve: bool = False


@router.post("/payments")
def create_vendor_payment(
    data: VendorPaymentCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    approve_now = bool(data.auto_approve) and getattr(current_user, "role", "").upper() == "ADMIN"
    vp = VendorPayment(
        payment_number=f"VPAY-{data.payment_date.strftime('%Y%m')}-{str(uuid.uuid4())[:6].upper()}",
        vendor_id=data.vendor_id,
        purchase_id=data.purchase_id,
        payment_date=data.payment_date,
        amount=data.amount,
        payment_mode=data.payment_mode,
        reference_number=data.reference_number,
        notes=data.notes,
        status="APPROVED" if approve_now else "SUBMITTED",
        approved_by_id=current_user.id if approve_now else None,
        approved_at=datetime.now(timezone.utc) if approve_now else None,
    )
    db.add(vp)
    db.commit()
    db.refresh(vp)
    return {"id": vp.id, "payment_number": vp.payment_number, "status": vp.status, "amount": float(vp.amount)}


@router.post("/payments/{payment_id}/approve")
def approve_vendor_payment(
    payment_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _require_admin(current_user)
    vp = db.query(VendorPayment).filter(VendorPayment.id == payment_id).first()
    if not vp:
        raise HTTPException(status_code=404, detail="Vendor payment not found")
    vp.status = "APPROVED"
    vp.approved_by_id = current_user.id
    vp.approved_at = datetime.now(timezone.utc)
    db.commit()
    return {"id": vp.id, "status": vp.status}


@router.post("/contra")
def create_contra(
    data: ContraCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    approve_now = bool(data.auto_approve) and getattr(current_user, "role", "").upper() == "ADMIN"
    c = ContraSettlement(
        contra_number=f"CONTRA-{data.settlement_date.strftime('%Y%m')}-{str(uuid.uuid4())[:6].upper()}",
        party_id=data.party_id,
        settlement_date=data.settlement_date,
        amount=data.amount,
        notes=data.notes,
        status="APPROVED" if approve_now else "SUBMITTED",
        approved_by_id=current_user.id if approve_now else None,
        approved_at=datetime.now(timezone.utc) if approve_now else None,
    )
    db.add(c)
    db.commit()
    db.refresh(c)
    return {"id": c.id, "contra_number": c.contra_number, "status": c.status, "amount": float(c.amount)}


@router.post("/contra/{contra_id}/approve")
def approve_contra(
    contra_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _require_admin(current_user)
    c = db.query(ContraSettlement).filter(ContraSettlement.id == contra_id).first()
    if not c:
        raise HTTPException(status_code=404, detail="Contra settlement not found")
    c.status = "APPROVED"
    c.approved_by_id = current_user.id
    c.approved_at = datetime.now(timezone.utc)
    db.commit()
    return {"id": c.id, "status": c.status}


@router.post("/returns")
def create_purchase_return(
    data: PurchaseReturnCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    approve_now = bool(data.auto_approve) and getattr(current_user, "role", "").upper() == "ADMIN"
    pr = PurchaseReturn(
        return_number=f"PRET-{data.return_date.strftime('%Y%m')}-{str(uuid.uuid4())[:6].upper()}",
        purchase_id=data.purchase_id,
        vendor_id=data.vendor_id,
        return_date=data.return_date,
        reason=data.reason,
        amount=data.amount,
        notes=data.notes,
        status="APPROVED" if approve_now else "SUBMITTED",
        approved_by_id=current_user.id if approve_now else None,
        approved_at=datetime.now(timezone.utc) if approve_now else None,
    )
    db.add(pr)
    db.commit()
    db.refresh(pr)
    return {"id": pr.id, "return_number": pr.return_number, "status": pr.status, "amount": float(pr.amount)}


@router.post("/returns/{return_id}/approve")
def approve_purchase_return(
    return_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _require_admin(current_user)
    pr = db.query(PurchaseReturn).filter(PurchaseReturn.id == return_id).first()
    if not pr:
        raise HTTPException(status_code=404, detail="Purchase return not found")
    pr.status = "APPROVED"
    pr.approved_by_id = current_user.id
    pr.approved_at = datetime.now(timezone.utc)
    db.commit()
    return {"id": pr.id, "status": pr.status}


@router.delete("/payments/{payment_id}")
def delete_vendor_payment(
    payment_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _require_admin(current_user)
    vp = db.query(VendorPayment).filter(VendorPayment.id == payment_id).first()
    if not vp:
        raise HTTPException(status_code=404, detail="Vendor payment not found")
    db.delete(vp)
    db.commit()
    return {"deleted": True, "id": payment_id}


@router.delete("/contra/{contra_id}")
def delete_contra(
    contra_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _require_admin(current_user)
    c = db.query(ContraSettlement).filter(ContraSettlement.id == contra_id).first()
    if not c:
        raise HTTPException(status_code=404, detail="Contra settlement not found")
    db.delete(c)
    db.commit()
    return {"deleted": True, "id": contra_id}


class VendorPaymentUpdate(BaseModel):
    purchase_id: Optional[str] = None
    payment_date: Optional[date] = None
    amount: Optional[Decimal] = Field(default=None, gt=0)
    payment_mode: Optional[Literal["CASH", "UPI", "BANK"]] = None
    reference_number: Optional[str] = None
    notes: Optional[str] = None


class ContraUpdate(BaseModel):
    settlement_date: Optional[date] = None
    amount: Optional[Decimal] = Field(default=None, gt=0)
    notes: Optional[str] = None


class PurchaseReturnUpdate(BaseModel):
    purchase_id: Optional[str] = None
    return_date: Optional[date] = None
    reason: Optional[Literal["DAMAGED", "SHORT", "EXPIRED", "RATE_DISPUTE", "OTHER"]] = None
    amount: Optional[Decimal] = Field(default=None, gt=0)
    notes: Optional[str] = None


@router.delete("/returns/{return_id}")
def delete_purchase_return(
    return_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _require_admin(current_user)
    pr = db.query(PurchaseReturn).filter(PurchaseReturn.id == return_id).first()
    if not pr:
        raise HTTPException(status_code=404, detail="Purchase return not found")
    db.delete(pr)
    db.commit()
    return {"deleted": True, "id": return_id}


@router.put("/payments/{payment_id}")
def update_vendor_payment(
    payment_id: str,
    data: VendorPaymentUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _require_admin(current_user)
    vp = db.query(VendorPayment).filter(VendorPayment.id == payment_id).first()
    if not vp:
        raise HTTPException(status_code=404, detail="Vendor payment not found")
    for k, v in data.model_dump(exclude_unset=True).items():
        setattr(vp, k, v)
    db.commit()
    db.refresh(vp)
    return {"id": vp.id, "payment_number": vp.payment_number, "status": vp.status, "amount": float(vp.amount)}


@router.put("/contra/{contra_id}")
def update_contra(
    contra_id: str,
    data: ContraUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _require_admin(current_user)
    c = db.query(ContraSettlement).filter(ContraSettlement.id == contra_id).first()
    if not c:
        raise HTTPException(status_code=404, detail="Contra settlement not found")
    for k, v in data.model_dump(exclude_unset=True).items():
        setattr(c, k, v)
    db.commit()
    db.refresh(c)
    return {"id": c.id, "contra_number": c.contra_number, "status": c.status, "amount": float(c.amount)}


@router.put("/returns/{return_id}")
def update_purchase_return(
    return_id: str,
    data: PurchaseReturnUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _require_admin(current_user)
    pr = db.query(PurchaseReturn).filter(PurchaseReturn.id == return_id).first()
    if not pr:
        raise HTTPException(status_code=404, detail="Purchase return not found")
    for k, v in data.model_dump(exclude_unset=True).items():
        setattr(pr, k, v)
    db.commit()
    db.refresh(pr)
    return {"id": pr.id, "return_number": pr.return_number, "status": pr.status, "amount": float(pr.amount)}


@router.get("/payments")
def list_vendor_payments(
    vendor_id: Optional[str] = None,
    status: Optional[str] = None,
    skip: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=200),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    q = db.query(VendorPayment)
    if vendor_id:
        q = q.filter(VendorPayment.vendor_id == vendor_id)
    if status:
        q = q.filter(VendorPayment.status == status)
    rows = q.order_by(VendorPayment.payment_date.desc(), VendorPayment.created_at.desc()).offset(skip).limit(limit).all()
    return [
        {
            "id": r.id,
            "payment_number": r.payment_number,
            "vendor_id": r.vendor_id,
            "purchase_id": r.purchase_id,
            "payment_date": str(r.payment_date),
            "amount": float(r.amount),
            "payment_mode": r.payment_mode,
            "reference_number": r.reference_number,
            "notes": r.notes,
            "status": r.status,
        }
        for r in rows
    ]


@router.get("/contra")
def list_contra(
    party_id: Optional[str] = None,
    status: Optional[str] = None,
    skip: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=200),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    q = db.query(ContraSettlement)
    if party_id:
        q = q.filter(ContraSettlement.party_id == party_id)
    if status:
        q = q.filter(ContraSettlement.status == status)
    rows = q.order_by(ContraSettlement.settlement_date.desc(), ContraSettlement.created_at.desc()).offset(skip).limit(limit).all()
    return [
        {
            "id": r.id,
            "contra_number": r.contra_number,
            "party_id": r.party_id,
            "settlement_date": str(r.settlement_date),
            "amount": float(r.amount),
            "notes": r.notes,
            "status": r.status,
        }
        for r in rows
    ]


@router.get("/returns")
def list_purchase_returns(
    vendor_id: Optional[str] = None,
    status: Optional[str] = None,
    skip: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=200),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    q = db.query(PurchaseReturn)
    if vendor_id:
        q = q.filter(PurchaseReturn.vendor_id == vendor_id)
    if status:
        q = q.filter(PurchaseReturn.status == status)
    rows = q.order_by(PurchaseReturn.return_date.desc(), PurchaseReturn.created_at.desc()).offset(skip).limit(limit).all()
    return [
        {
            "id": r.id,
            "return_number": r.return_number,
            "purchase_id": r.purchase_id,
            "vendor_id": r.vendor_id,
            "return_date": str(r.return_date),
            "reason": r.reason,
            "amount": float(r.amount),
            "notes": r.notes,
            "status": r.status,
        }
        for r in rows
    ]


@router.get("/gst-register")
def get_gst_purchase_register(
    month: Optional[str] = Query(None, description="YYYY-MM e.g. 2026-12"),
    start_date: Optional[date] = None,
    end_date: Optional[date] = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    q = db.query(Purchase).filter(Purchase.status == "APPROVED")
    if month and len(month) == 7 and "-" in month:
        try:
            yr, mo = map(int, month.split("-"))
            m_start = date(yr, mo, 1)
            m_end = date(yr + 1, 1, 1) if mo == 12 else date(yr, mo + 1, 1)
            q = q.filter(Purchase.invoice_date >= m_start, Purchase.invoice_date < m_end)
        except Exception:
            pass
    if start_date:
        q = q.filter(Purchase.invoice_date >= start_date)
    if end_date:
        q = q.filter(Purchase.invoice_date <= end_date)

    bills = q.order_by(Purchase.invoice_date.asc(), Purchase.created_at.asc()).all()
    v_ids = list({b.vendor_id for b in bills if b.vendor_id})
    vendors = {
        c.id: c for c in (db.query(Customer).filter(Customer.id.in_(v_ids)).all() if v_ids else [])
    }

    rows = []
    tot_taxable = Decimal("0.00")
    tot_tax = Decimal("0.00")
    tot_freight = Decimal("0.00")
    tot_grand = Decimal("0.00")

    for b in bills:
        v = vendors.get(b.vendor_id)
        sub_d = Decimal(str(b.subtotal or 0))
        disc_d = Decimal(str(b.discount_total or 0))
        taxable_d = max(Decimal("0.00"), sub_d - disc_d).quantize(Decimal("0.01"))
        tax_d = Decimal(str(b.tax_total or 0)).quantize(Decimal("0.01"))
        cgst_d = (tax_d / Decimal("2")).quantize(Decimal("0.01"))
        sgst_d = (tax_d - cgst_d).quantize(Decimal("0.01"))
        frt_d = Decimal(str(b.freight_charges or 0)).quantize(Decimal("0.01"))
        grand_d = Decimal(str(b.grand_total or 0)).quantize(Decimal("0.01"))

        tot_taxable += taxable_d
        tot_tax += tax_d
        tot_freight += frt_d
        tot_grand += grand_d

        rows.append({
            "id": b.id,
            "invoice_date": str(b.invoice_date),
            "purchase_number": b.purchase_number,
            "supplier_invoice_no": b.supplier_invoice_no or "",
            "vendor_id": b.vendor_id,
            "vendor_name": v.business_name if v else b.vendor_id,
            "vendor_gstin": (v.gstin or "") if v else "",
            "subtotal": float(sub_d),
            "discount": float(disc_d),
            "taxable_value": float(taxable_d),
            "cgst": float(cgst_d),
            "sgst": float(sgst_d),
            "total_gst": float(tax_d),
            "freight": float(frt_d),
            "grand_total": float(grand_d),
        })

    tot_cgst = (tot_tax / Decimal("2")).quantize(Decimal("0.01"))
    tot_sgst = (tot_tax - tot_cgst).quantize(Decimal("0.01"))
    return {
        "rows": rows,
        "summary": {
            "total_bills": len(rows),
            "total_taxable": float(tot_taxable),
            "total_cgst": float(tot_cgst),
            "total_sgst": float(tot_sgst),
            "total_itc": float(tot_tax),
            "total_freight": float(tot_freight),
            "total_invoice_value": float(tot_grand),
        },
    }


@router.get("/party/{party_id}/ledger")
def get_party_ledger(
    party_id: str,
    start_date: Optional[date] = None,
    end_date: Optional[date] = None,
    limit: int = Query(100, ge=1, le=300),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    pos = get_party_position(party_id=party_id, db=db, current_user=current_user)
    party = db.query(Customer).filter(Customer.id == party_id).first()
    opening_pay = Decimal(str(getattr(party, "opening_payable_balance", 0) or 0))
    entries = []
    for p in db.query(Purchase).filter(Purchase.vendor_id == party_id).order_by(Purchase.invoice_date.desc()).limit(100).all():
        entries.append({
            "id": p.id,
            "date": str(p.invoice_date),
            "created_at": str(p.created_at or p.invoice_date),
            "type": "PURCHASE",
            "ref": p.purchase_number,
            "detail": p.supplier_invoice_no or p.entry_mode,
            "amount": float(p.grand_total),
            "direction": "PAYABLE+",
            "status": p.status,
            "notes": p.notes,
        })
    for inv in db.query(Invoice).filter(Invoice.customer_id == party_id, Invoice.status != "CANCELLED").order_by(Invoice.invoice_date.desc()).limit(100).all():
        entries.append({
            "id": inv.id,
            "date": str(inv.invoice_date),
            "created_at": str(inv.created_at or inv.invoice_date),
            "type": "SALE_INVOICE",
            "ref": inv.invoice_number,
            "detail": f"Due ₹{float(inv.outstanding_amount):.2f}",
            "amount": float(inv.total_amount),
            "direction": "RECEIVABLE+",
            "status": inv.status,
        })
    for vp in db.query(VendorPayment).filter(VendorPayment.vendor_id == party_id).order_by(VendorPayment.payment_date.desc()).limit(100).all():
        entries.append({
            "id": vp.id,
            "date": str(vp.payment_date),
            "created_at": str(vp.created_at or vp.payment_date),
            "type": "VENDOR_PAYMENT",
            "ref": vp.payment_number,
            "detail": f"{vp.payment_mode} {vp.reference_number or ''}".strip(),
            "amount": float(vp.amount),
            "direction": "PAYABLE-",
            "status": vp.status,
            "payment_mode": vp.payment_mode,
            "reference_number": vp.reference_number,
            "purchase_id": vp.purchase_id,
            "notes": vp.notes,
        })
    for c in db.query(ContraSettlement).filter(ContraSettlement.party_id == party_id).order_by(ContraSettlement.settlement_date.desc()).limit(100).all():
        entries.append({
            "id": c.id,
            "date": str(c.settlement_date),
            "created_at": str(c.created_at or c.settlement_date),
            "type": "CONTRA",
            "ref": c.contra_number,
            "detail": c.notes or "Mutual offset",
            "amount": float(c.amount),
            "direction": "OFFSET",
            "status": c.status,
            "notes": c.notes,
        })
    for pr in db.query(PurchaseReturn).filter(PurchaseReturn.vendor_id == party_id).order_by(PurchaseReturn.return_date.desc()).limit(100).all():
        entries.append({
            "id": pr.id,
            "date": str(pr.return_date),
            "created_at": str(pr.created_at or pr.return_date),
            "type": "PURCHASE_RETURN",
            "ref": pr.return_number,
            "detail": pr.reason,
            "amount": float(pr.amount),
            "direction": "PAYABLE-",
            "status": pr.status,
            "reason": pr.reason,
            "purchase_id": pr.purchase_id,
            "notes": pr.notes,
        })

    # Compute chronological running_payable balance from oldest to newest
    entries.sort(key=lambda x: (x["date"], x["created_at"]))
    run_pay = opening_pay
    for e in entries:
        if e["status"] == "APPROVED":
            amt_d = Decimal(str(e["amount"] or 0))
            if e["type"] == "PURCHASE":
                run_pay += amt_d
            elif e["type"] in ("VENDOR_PAYMENT", "PURCHASE_RETURN", "CONTRA"):
                run_pay -= amt_d
        e["running_payable"] = float(run_pay.quantize(Decimal("0.01")))

    if start_date:
        entries = [e for e in entries if e["date"] >= str(start_date)]
    if end_date:
        entries = [e for e in entries if e["date"] <= str(end_date)]

    entries.sort(key=lambda x: (x["date"], x["created_at"]), reverse=True)
    return {**pos, "opening_payable_balance": float(opening_pay), "entries": entries[:limit]}


@router.get("/party/{party_id}/position")
def get_party_position(
    party_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    party = db.query(Customer).filter(Customer.id == party_id).first()
    if not party:
        raise HTTPException(status_code=404, detail="Party not found")

    pur_total = db.query(func.coalesce(func.sum(Purchase.grand_total), 0)).filter(
        Purchase.vendor_id == party_id, Purchase.status == "APPROVED"
    ).scalar()
    pay_total = db.query(func.coalesce(func.sum(VendorPayment.amount), 0)).filter(
        VendorPayment.vendor_id == party_id, VendorPayment.status == "APPROVED"
    ).scalar()
    ret_total = db.query(func.coalesce(func.sum(PurchaseReturn.amount), 0)).filter(
        PurchaseReturn.vendor_id == party_id, PurchaseReturn.status == "APPROVED"
    ).scalar()
    contra_total = db.query(func.coalesce(func.sum(ContraSettlement.amount), 0)).filter(
        ContraSettlement.party_id == party_id, ContraSettlement.status == "APPROVED"
    ).scalar()
    sales_due = db.query(func.coalesce(func.sum(Invoice.outstanding_amount), 0)).filter(
        Invoice.customer_id == party_id, Invoice.status != "CANCELLED"
    ).scalar()

    opening_pay = Decimal(str(party.opening_payable_balance or 0))
    payable = opening_pay + Decimal(str(pur_total)) - Decimal(str(pay_total)) - Decimal(str(ret_total)) - Decimal(str(contra_total))
    receivable = max(Decimal("0.00"), Decimal(str(sales_due)) - Decimal(str(contra_total)))
    net_position = receivable - payable  # >0 = receivable by RAIS; <0 = payable by RAIS

    return {
        "party_id": party.id,
        "business_name": party.business_name,
        "party_type": party.party_type,
        "payable_by_rais": float(payable),
        "receivable_by_rais": float(receivable),
        "net_position": float(net_position),
    }
