from decimal import Decimal
from typing import Optional, Literal
from pydantic import BaseModel, Field, ConfigDict


PartyType = Literal["CUSTOMER", "SUPPLIER", "BOTH"]


class VendorCreate(BaseModel):
    business_name: str = Field(..., min_length=1, max_length=150)
    contact_person: str = Field(..., min_length=1, max_length=100)
    phone: str = Field(..., min_length=5, max_length=20)
    email: Optional[str] = None
    address_line1: str = Field(default="Rayachoty", max_length=255)
    city: str = "Rayachoty"
    state: str = "Andhra Pradesh"
    pincode: str = "516269"
    party_type: PartyType = "SUPPLIER"
    gstin: Optional[str] = None
    payment_terms: Optional[str] = None
    preferred_payment_method: Optional[str] = None
    opening_payable_balance: Decimal = Decimal("0.00")
    notes: Optional[str] = None


class VendorUpdate(BaseModel):
    business_name: Optional[str] = None
    contact_person: Optional[str] = None
    phone: Optional[str] = None
    email: Optional[str] = None
    address_line1: Optional[str] = None
    party_type: Optional[PartyType] = None
    gstin: Optional[str] = None
    payment_terms: Optional[str] = None
    preferred_payment_method: Optional[str] = None
    opening_payable_balance: Optional[Decimal] = None
    notes: Optional[str] = None
    status: Optional[str] = None


class VendorResponse(BaseModel):
    id: str
    customer_code: str
    business_name: str
    contact_person: str
    phone: str
    email: Optional[str] = None
    address_line1: str
    party_type: str
    gstin: Optional[str] = None
    payment_terms: Optional[str] = None
    preferred_payment_method: Optional[str] = None
    opening_balance: Decimal
    opening_payable_balance: Decimal
    payable_by_rais: Decimal = Decimal("0.00")
    receivable_by_rais: Decimal = Decimal("0.00")
    net_position: Decimal = Decimal("0.00")
    overdue_bills_count: int = 0
    overdue_amount: Decimal = Decimal("0.00")
    status: str
    notes: Optional[str] = None

    model_config = ConfigDict(from_attributes=True)


class ProductAliasCreate(BaseModel):
    vendor_id: str
    product_id: str
    raw_name: str = Field(..., min_length=1, max_length=255)
    pack_size: Optional[str] = None
    unit: Optional[str] = None
    confirmed_by_admin: bool = False


class ProductAliasResponse(BaseModel):
    id: str
    vendor_id: str
    product_id: str
    raw_name: str
    pack_size: Optional[str] = None
    unit: Optional[str] = None
    confirmed_by_admin: bool

    class Config:
        from_attributes = True
