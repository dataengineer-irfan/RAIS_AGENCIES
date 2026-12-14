from pydantic import BaseModel, ConfigDict
from typing import Optional, List, Dict, Any
from decimal import Decimal
from datetime import date, datetime

class PaymentAllocationCreate(BaseModel):
    invoice_id: str
    amount: Decimal

class PaymentCreate(BaseModel):
    customer_id: str
    payment_date: Optional[date] = None # Defaults to today
    amount: Decimal
    discount_amount: Optional[Decimal] = Decimal("0.00") # Cash concession / settlement discount / round-off
    payment_method: str = "CASH" # CASH, UPI, NEFT_RTGS, CHEQUE, CARD
    reference_number: Optional[str] = None
    notes: Optional[str] = None
    idempotency_key: Optional[str] = None # Double-click & retry protection
    allocations: List[PaymentAllocationCreate] = [] # Optional direct invoice allocations at payment creation

class PaymentUpdate(BaseModel):
    payment_date: Optional[date] = None
    amount: Optional[Decimal] = None
    payment_method: Optional[str] = None
    reference_number: Optional[str] = None
    notes: Optional[str] = None

class PaymentAllocationResponse(BaseModel):
    id: str
    payment_id: str
    invoice_id: str
    invoice_number: Optional[str] = None
    party_name: Optional[str] = None
    allocated_amount: Decimal
    allocated_at: datetime

    model_config = ConfigDict(from_attributes=True)

class PaymentResponse(BaseModel):
    id: str
    payment_number: str
    customer_id: str
    customer_name: Optional[str] = None
    customer_contact: Optional[str] = None
    customer_code: Optional[str] = None
    customer_phone: Optional[str] = None
    customer_address: Optional[str] = None
    walkin_name: Optional[str] = None
    walkin_phone: Optional[str] = None
    walkin_address: Optional[str] = None
    party_name: Optional[str] = None
    customer_outstanding_balance: Optional[Decimal] = None
    payment_date: date
    amount: Decimal
    discount_amount: Optional[Decimal] = Decimal("0.00")
    allocated_amount: Decimal
    unallocated_amount: Decimal
    payment_method: str
    reference_number: Optional[str] = None
    idempotency_key: Optional[str] = None
    notes: Optional[str] = None
    status: str = "COMPLETED"
    cancelled_at: Optional[datetime] = None
    cancellation_reason: Optional[str] = None
    created_at: datetime
    allocations: List[PaymentAllocationResponse] = []
    settled_items: List[Dict[str, Any]] = []
    restock_suggestion: Optional[Dict[str, Any]] = None

    model_config = ConfigDict(from_attributes=True)
