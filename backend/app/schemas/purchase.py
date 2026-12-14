from datetime import date, datetime
from decimal import Decimal
from typing import List, Optional, Literal
from pydantic import BaseModel, Field


EntryMode = Literal["STRUCTURED", "QUICK", "DOCUMENT"]


class PurchaseItemCreate(BaseModel):
    product_id: Optional[str] = None
    raw_description: str = Field(..., min_length=1, max_length=255)
    brand: Optional[str] = None
    pack_size: Optional[str] = None
    qty: Decimal = Field(..., gt=0)
    unit: str = "PACKET"
    unit_price: Decimal = Field(..., ge=0)
    discount: Decimal = Decimal("0.00")
    tax_rate: Decimal = Decimal("0.00")
    override_reason: Optional[str] = None


class PurchaseCreate(BaseModel):
    vendor_id: str
    supplier_invoice_no: Optional[str] = None
    invoice_date: date
    receipt_date: Optional[date] = None
    entry_mode: EntryMode = "STRUCTURED"
    freight_charges: Decimal = Decimal("0.00")
    notes: Optional[str] = None
    attachment_name: Optional[str] = None
    attachment_mime: Optional[str] = None
    attachment_data: Optional[str] = None
    items: List[PurchaseItemCreate] = Field(..., min_length=1)


class PurchaseRejectRequest(BaseModel):
    reason: str = Field(..., min_length=1)


class PurchaseItemResponse(BaseModel):
    id: str
    product_id: Optional[str] = None
    raw_description: str
    brand: Optional[str] = None
    pack_size: Optional[str] = None
    qty: Decimal
    unit: str
    unit_price: Decimal
    discount: Decimal
    tax_rate: Decimal
    line_total: Decimal
    price_anomaly_flag: bool
    override_reason: Optional[str] = None

    class Config:
        from_attributes = True


class PurchaseResponse(BaseModel):
    id: str
    purchase_number: str
    vendor_id: str
    supplier_invoice_no: Optional[str] = None
    invoice_date: date
    receipt_date: Optional[date] = None
    entry_mode: str
    subtotal: Decimal
    discount_total: Decimal
    tax_total: Decimal
    freight_charges: Decimal
    grand_total: Decimal
    status: str
    notes: Optional[str] = None
    attachment_name: Optional[str] = None
    has_attachment: bool = False
    rejection_reason: Optional[str] = None
    approved_at: Optional[datetime] = None
    items: List[PurchaseItemResponse] = []

    class Config:
        from_attributes = True
