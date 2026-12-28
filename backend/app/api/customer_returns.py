import uuid
from decimal import Decimal
from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session, joinedload

from app.api.deps import require_any_authenticated, require_operator_or_admin
from app.core.database import get_db
from app.core.datetime_utils import get_ist_today
from app.domain.enums import AuditAction, InvoiceStatus, PaymentMethod
from app.models.catalogue import Product
from app.models.customer import Customer
from app.models.customer_ledger import CustomerLedgerEntry
from app.models.customer_return import CustomerReturn
from app.models.inventory import StockMovement
from app.models.invoice import Invoice
from app.models.payment import Payment, PaymentAllocation
from app.models.user import User
from app.schemas.customer_return import CustomerReturnCreate, CustomerReturnResponse
from app.services.audit_service import AuditService
from app.services.customer_service import CustomerService
from app.services.reporting_service import invalidate_reporting_caches

router = APIRouter(prefix="/customer-returns", tags=["Customer Returns"])


def _to_response(r: CustomerReturn) -> CustomerReturnResponse:
    return CustomerReturnResponse(
        id=r.id,
        return_number=r.return_number,
        customer_id=r.customer_id,
        customer_name=r.customer.business_name if r.customer else None,
        invoice_id=r.invoice_id,
        invoice_number=r.invoice.invoice_number if r.invoice else None,
        product_id=r.product_id,
        item_description=r.item_description,
        qty=r.qty,
        unit_price=r.unit_price,
        total_amount=r.total_amount,
        condition=r.condition,
        settlement=r.settlement,
        return_date=r.return_date,
        payment_id=r.payment_id,
        notes=r.notes,
        created_at=r.created_at,
    )


@router.get("", response_model=List[CustomerReturnResponse])
def list_customer_returns(
    customer_id: Optional[str] = Query(None),
    limit: int = Query(50, ge=1, le=200),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_any_authenticated),
):
    q = (
        db.query(CustomerReturn)
        .options(joinedload(CustomerReturn.customer), joinedload(CustomerReturn.invoice))
        .order_by(CustomerReturn.created_at.desc())
    )
    if customer_id:
        q = q.filter(CustomerReturn.customer_id == customer_id)
    return [_to_response(r) for r in q.limit(limit).all()]


@router.post("", response_model=CustomerReturnResponse)
def create_customer_return(
    data: CustomerReturnCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_operator_or_admin),
):
    customer = db.query(Customer).filter(Customer.id == data.customer_id).first()
    if not customer:
        raise HTTPException(status_code=404, detail="Customer not found")

    invoice = None
    if data.invoice_id:
        invoice = db.query(Invoice).filter(Invoice.id == data.invoice_id).first()
        if not invoice or invoice.customer_id != customer.id:
            raise HTTPException(status_code=400, detail="Invoice does not belong to this customer")

    prod = None
    if data.product_id:
        prod = db.query(Product).filter(Product.id == data.product_id).with_for_update().first()
        if not prod:
            raise HTTPException(status_code=404, detail="Product not found")

    ret_date = data.return_date or get_ist_today()
    qty = Decimal(str(data.qty)).quantize(Decimal("0.001"))
    unit_price = Decimal(str(data.unit_price)).quantize(Decimal("0.01"))
    total_amount = (qty * unit_price).quantize(Decimal("0.01"))
    ret_number = f"RET-{ret_date.strftime('%Y%m')}-{uuid.uuid4().hex[:5].upper()}"

    # 1. Restock ONLY if item returned in GOOD / resellable condition
    if data.condition == "GOOD" and prod is not None:
        prev_stock = Decimal(str(prod.current_stock or "0.00"))
        new_stock = prev_stock + qty
        prod.current_stock = new_stock
        db.add(
            StockMovement(
                product_id=prod.id,
                movement_type="RETURN_IN",
                quantity_change=qty,
                previous_stock=prev_stock,
                new_stock=new_stock,
                unit=prod.packaging_unit or "PACKET",
                purchase_cost=prod.purchase_cost,
                reference_type="CUSTOMER_RETURN",
                reference_number=ret_number,
                reason=f"Customer Return (Good) — {customer.business_name}",
                notes=data.notes or f"Returned by {customer.business_name}",
                created_by_id=current_user.id,
            )
        )

    payment_id = None
    _, _, prev_outstanding = CustomerService.get_customer_balances(db, customer.id)

    # 2. Financial settlement
    if data.settlement == "CREDIT_ADJUST" and total_amount > Decimal("0.00"):
        alloc_amt = Decimal("0.00")
        if invoice is not None:
            inv_due = Decimal(str(invoice.outstanding_amount or "0.00"))
            alloc_amt = min(total_amount, max(Decimal("0.00"), inv_due))

        cn_number = f"CN-{ret_date.strftime('%Y%m')}-{uuid.uuid4().hex[:5].upper()}"
        credit_payment = Payment(
            payment_number=cn_number,
            customer_id=customer.id,
            payment_date=ret_date,
            amount=total_amount,
            allocated_amount=alloc_amt,
            unallocated_amount=max(Decimal("0.00"), total_amount - alloc_amt),
            payment_method=PaymentMethod.CREDIT_NOTE.value,
            reference_number=ret_number,
            status="COMPLETED",
            notes=f"Credit Note for Return ({data.condition}): {data.item_description} x {qty}",
            created_by_id=current_user.id,
        )
        db.add(credit_payment)
        db.flush()
        payment_id = credit_payment.id

        # Allocate onto the selected invoice if it has open balance
        if invoice is not None and alloc_amt > Decimal("0.00"):
            inv_due = Decimal(str(invoice.outstanding_amount or "0.00"))
            db.add(
                PaymentAllocation(
                    payment_id=credit_payment.id,
                    invoice_id=invoice.id,
                    allocated_amount=alloc_amt,
                )
            )
            invoice.paid_amount = Decimal(str(invoice.paid_amount or "0.00")) + alloc_amt
            invoice.outstanding_amount = max(Decimal("0.00"), inv_due - alloc_amt)
            if invoice.outstanding_amount <= Decimal("0.00"):
                invoice.status = InvoiceStatus.PAID.value
            elif invoice.paid_amount > Decimal("0.00"):
                invoice.status = InvoiceStatus.PARTIALLY_PAID.value

        new_bal = prev_outstanding - total_amount
        db.add(
            CustomerLedgerEntry(
                customer_id=customer.id,
                entry_date=ret_date,
                entry_type="CREDIT_NOTE",
                reference_id=credit_payment.id,
                reference_number=ret_number,
                description=f"Customer Return Credit ({data.condition}): {data.item_description} × {qty.normalize()}",
                debit=Decimal("0.00"),
                credit=total_amount,
                running_balance=new_bal,
                created_by_id=current_user.id,
            )
        )
    else:
        # Cash/UPI refund for already-paid item: net customer due unchanged
        db.add(
            CustomerLedgerEntry(
                customer_id=customer.id,
                entry_date=ret_date,
                entry_type="SALES_RETURN_REFUND",
                reference_id=invoice.id if invoice else None,
                reference_number=ret_number,
                description=f"Return Refund ({data.settlement.replace('REFUND_', '')}, {data.condition}): {data.item_description} × {qty.normalize()} (₹{total_amount})",
                debit=Decimal("0.00"),
                credit=Decimal("0.00"),
                running_balance=prev_outstanding,
                created_by_id=current_user.id,
            )
        )

    ret_row = CustomerReturn(
        return_number=ret_number,
        customer_id=customer.id,
        invoice_id=invoice.id if invoice else None,
        product_id=prod.id if prod else None,
        item_description=data.item_description.strip(),
        qty=qty,
        unit_price=unit_price,
        total_amount=total_amount,
        condition=data.condition,
        settlement=data.settlement,
        return_date=ret_date,
        payment_id=payment_id,
        notes=data.notes,
        created_by_id=current_user.id,
    )
    db.add(ret_row)
    db.flush()

    AuditService.log(
        db=db,
        action=AuditAction.CREATE,
        entity_name="CustomerReturn",
        entity_id=ret_row.id,
        user_id=current_user.id,
        username=getattr(current_user, "username", None),
        user_role=getattr(current_user, "role", None),
        after_state={
            "return_number": ret_number,
            "customer": customer.business_name,
            "item": ret_row.item_description,
            "qty": str(qty),
            "total_amount": str(total_amount),
            "condition": data.condition,
            "settlement": data.settlement,
        },
    )

    db.commit()
    db.refresh(ret_row)
    invalidate_reporting_caches()
    CustomerService.invalidate_alerts_cache()
    return _to_response(ret_row)
