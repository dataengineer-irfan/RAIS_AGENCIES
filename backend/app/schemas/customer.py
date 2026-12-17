from pydantic import BaseModel, ConfigDict
from typing import Optional, List
from decimal import Decimal
from datetime import datetime, date

class CustomerBase(BaseModel):
    business_name: str
    contact_person: str
    phone: str
    secondary_phone: Optional[str] = None
    email: Optional[str] = None
    address_line1: str
    address_line2: Optional[str] = None
    city: str = "Rayachoty"
    state: str = "Andhra Pradesh"
    pincode: str = "516269"
    gstin: Optional[str] = None
    credit_limit: Decimal = Decimal("0.00")
    opening_balance: Decimal = Decimal("0.00")  # Pre-system outstanding (carried forward)
    notes: Optional[str] = None

class CustomerCreate(CustomerBase):
    pass

class CustomerUpdate(BaseModel):
    business_name: Optional[str] = None
    contact_person: Optional[str] = None
    phone: Optional[str] = None
    secondary_phone: Optional[str] = None
    email: Optional[str] = None
    address_line1: Optional[str] = None
    address_line2: Optional[str] = None
    city: Optional[str] = None
    state: Optional[str] = None
    pincode: Optional[str] = None
    gstin: Optional[str] = None
    credit_limit: Optional[Decimal] = None
    opening_balance: Optional[Decimal] = None
    party_type: Optional[str] = None
    status: Optional[str] = None
    notes: Optional[str] = None

class CustomerResponse(CustomerBase):
    id: str
    customer_code: str
    party_type: str = "CUSTOMER"
    status: str
    opening_balance: Decimal = Decimal("0.00")
    total_invoiced: Decimal = Decimal("0.00")
    total_paid: Decimal = Decimal("0.00")
    outstanding_balance: Decimal = Decimal("0.00")  # = opening_balance + total_invoiced - total_paid
    gross_profit: Decimal = Decimal("0.00")
    top_items: List[str] = []
    first_invoice_date: Optional[date] = None
    customer_since: Optional[datetime] = None
    created_at: datetime
    updated_at: datetime

    model_config = ConfigDict(from_attributes=True)

class CustomerSummary(BaseModel):
    id: str
    customer_code: str
    business_name: str
    contact_person: str
    phone: str
    city: str
    outstanding_balance: Decimal = Decimal("0.00")
    status: str

    model_config = ConfigDict(from_attributes=True)
