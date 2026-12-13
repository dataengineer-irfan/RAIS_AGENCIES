import uuid
from datetime import date, datetime, timezone
from decimal import Decimal
from typing import Literal, Optional
from fastapi import APIRouter, Depends, HTTPException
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


class ContraCreate(BaseModel):
    party_id: str
    settlement_date: date
    amount: Decimal = Field(..., gt=0)
    notes: Optional[str] = None


class PurchaseReturnCreate(BaseModel):
    purchase_id: str
    vendor_id: str
    return_date: date
    reason: Literal["DAMAGED", "SHORT", "EXPIRED", "RATE_DISPUTE", "OTHER"]
    amount: Decimal = Field(..., gt=0)
    notes: Optional[str] = None


@router.post("/payments")
def create_vendor_payment(
    data: VendorPaymentCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    vp = VendorPayment(
        payment_number=f"VPAY-{data.payment_date.strftime('%Y%m')}-{str(uuid.uuid4())[:6].upper()}",
        vendor_id=data.vendor_id,
        purchase_id=data.purchase_id,
        payment_date=data.payment_date,
        amount=data.amount,
        payment_mode=data.payment_mode,
        reference_number=data.reference_number,
        notes=data.notes,
        status="SUBMITTED",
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
    c = ContraSettlement(
        contra_number=f"CONTRA-{data.settlement_date.strftime('%Y%m')}-{str(uuid.uuid4())[:6].upper()}",
        party_id=data.party_id,
        settlement_date=data.settlement_date,
        amount=data.amount,
        notes=data.notes,
        status="SUBMITTED",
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
    pr = PurchaseReturn(
        return_number=f"PRET-{data.return_date.strftime('%Y%m')}-{str(uuid.uuid4())[:6].upper()}",
        purchase_id=data.purchase_id,
        vendor_id=data.vendor_id,
        return_date=data.return_date,
        reason=data.reason,
        amount=data.amount,
        notes=data.notes,
        status="SUBMITTED",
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
