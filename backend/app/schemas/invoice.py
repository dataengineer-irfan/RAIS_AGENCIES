from pydantic import BaseModel, Field, ConfigDict
from typing import Optional, List, Dict, Any
from decimal import Decimal
from datetime import date, datetime

class InvoiceItemCreate(BaseModel):
    product_id: str
    quantity: Decimal = Field(..., gt=Decimal("0.00"), description="Quantity must be strictly positive (> 0)")
    unit_price: Optional[Decimal] = Field(None, gt=Decimal("0.00"), description="Unit price must be strictly positive (> 0) if provided")
    discount_rate: Decimal = Field(Decimal("0.00"), ge=Decimal("0.00"), le=Decimal("100.00"), description="Discount rate between 0% and 100%")
    is_return: bool = False
    return_condition: str = "GOOD"
    combo_group_id: Optional[str] = Field(None, max_length=36)
    combo_label: Optional[str] = Field(None, max_length=150)
    combo_qty: Optional[Decimal] = Field(None, gt=Decimal("0.00"))

class InvoiceItemResponse(BaseModel):
    id: str
    product_id: str
    item_description: str
    brand: Optional[str] = None
    packaging_unit: str
    hsn_code: Optional[str] = None
    quantity: Decimal
    unit_price: Decimal
    discount_rate: Decimal
    discount_amount: Decimal
    taxable_amount: Decimal
    tax_rate: Decimal
    tax_amount: Decimal
    line_total: Decimal
    landed_cost: Optional[Decimal] = None
    cost_source: Optional[str] = None
    unit_cost: Optional[Decimal] = None
    cogs: Optional[Decimal] = None
    gross_profit: Optional[Decimal] = None
    gross_margin_pct: Optional[Decimal] = None
    combo_group_id: Optional[str] = None
    combo_label: Optional[str] = None
    combo_qty: Optional[Decimal] = None

    model_config = ConfigDict(from_attributes=True)

class InvoiceCreate(BaseModel):
    customer_id: str
    order_id: Optional[str] = None
    quotation_id: Optional[str] = None
    invoice_date: Optional[date] = None # Defaults to today
    due_date: Optional[date] = None     # Defaults to invoice_date (Cash business)
    discount_amount: Decimal = Field(Decimal("0.00"), ge=Decimal("0.00"), description="Invoice-level discount cannot be negative")
    payment_terms: Optional[str] = "Cash on Delivery / Immediate Settlement"
    notes: Optional[str] = None
    walkin_name: Optional[str] = Field(None, max_length=150)
    walkin_phone: Optional[str] = Field(None, max_length=30)
    walkin_address: Optional[str] = Field(None, max_length=255)
    auto_issue: bool = False # If True, mark as ISSUED immediately
    mark_as_paid: Optional[bool] = False # If True, atomically record cash settlement into cash/UPI register
    amount_paid: Optional[Decimal] = Field(None, ge=Decimal("0.00"), description="Optional counter amount paid now during billing")
    cash_amount: Optional[Decimal] = Field(None, ge=Decimal("0.00"), description="Optional cash amount in split settlement")
    upi_amount: Optional[Decimal] = Field(None, ge=Decimal("0.00"), description="Optional UPI amount in split settlement")
    idempotency_key: Optional[str] = Field(None, max_length=64, description="Client idempotency key for safe retries")
    items: List[InvoiceItemCreate] = Field(..., min_length=1, description="Invoice must contain at least one item")

class InvoiceUpdate(BaseModel):
    customer_id: Optional[str] = None
    invoice_date: Optional[date] = None
    due_date: Optional[date] = None
    discount_amount: Optional[Decimal] = Field(None, ge=Decimal("0.00"))
    payment_terms: Optional[str] = None
    notes: Optional[str] = None
    walkin_name: Optional[str] = Field(None, max_length=150)
    walkin_phone: Optional[str] = Field(None, max_length=30)
    walkin_address: Optional[str] = Field(None, max_length=255)
    items: Optional[List[InvoiceItemCreate]] = Field(None, min_length=1, description="If provided, replaces all line items and cannot be empty list")

class InvoiceStatusUpdate(BaseModel):
    status: str
    reason: Optional[str] = None

class InvoiceAllocationItem(BaseModel):
    payment_id: str
    payment_number: str
    payment_date: date
    payment_method: str
    allocated_amount: Decimal
    reference_number: Optional[str] = None

class InvoiceResponse(BaseModel):
    id: str
    invoice_number: str
    customer_id: str
    customer_name: Optional[str] = None
    customer_contact: Optional[str] = None
    customer_code: Optional[str] = None
    customer_phone: Optional[str] = None
    customer_address: Optional[str] = None
    customer_gstin: Optional[str] = None
    customer_since: Optional[datetime] = None
    order_id: Optional[str] = None
    quotation_id: Optional[str] = None
    status: str
    invoice_date: date
    due_date: date
    subtotal: Decimal
    discount_amount: Decimal
    taxable_amount: Decimal
    tax_amount: Decimal
    total_amount: Decimal
    paid_amount: Decimal
    outstanding_amount: Decimal
    customer_outstanding_balance: Optional[Decimal] = None  # Live customer total account due balance
    received_amount: Optional[Decimal] = None               # Total cash/UPI received during settlement
    applied_to_previous: Optional[Decimal] = None           # Surplus amount adjusted to previous dues
    payment_method: Optional[str] = None                    # CASH / UPI / SPLIT
    settled_payment_number: Optional[str] = None            # Payment voucher ref (e.g. PAY-202611-00002)
    closing_balance: Optional[Decimal] = None               # Final ledger balance after settlement
    payment_terms: Optional[str] = None
    notes: Optional[str] = None
    walkin_name: Optional[str] = None
    walkin_phone: Optional[str] = None
    walkin_address: Optional[str] = None
    qr_payload: Optional[str] = None
    idempotency_key: Optional[str] = None
    created_at: datetime
    updated_at: datetime
    cogs: Optional[Decimal] = None
    gross_profit: Optional[Decimal] = None
    gross_margin_pct: Optional[Decimal] = None
    items: List[InvoiceItemResponse] = []
    allocations: List[InvoiceAllocationItem] = []
    restock_suggestion: Optional[Dict[str, Any]] = None

    model_config = ConfigDict(from_attributes=True)

class InvoiceSummary(BaseModel):
    id: str
    invoice_number: str
    customer_id: str
    customer_name: str
    customer_contact: Optional[str] = None
    status: str
    invoice_date: date
    due_date: date
    total_amount: Decimal
    paid_amount: Decimal
    outstanding_amount: Decimal
    created_at: Optional[datetime] = None
    cogs: Optional[Decimal] = None
    gross_profit: Optional[Decimal] = None
    gross_margin_pct: Optional[Decimal] = None
    combo_group_id: Optional[str] = None
    combo_label: Optional[str] = None
    combo_qty: Optional[Decimal] = None

    model_config = ConfigDict(from_attributes=True)
