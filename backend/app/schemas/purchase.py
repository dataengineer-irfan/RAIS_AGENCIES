from datetime import date, datetime
from decimal import Decimal
from typing import List, Optional, Literal
from pydantic import BaseModel, Field, ConfigDict


EntryMode = Literal["STRUCTURED", "QUICK", "DOCUMENT"]


class PurchaseItemCreate(BaseModel):
    product_id: Optional[str] = None
    raw_description: str = Field(..., min_length=1, max_length=255)
    brand: Optional[str] = None
    pack_size: Optional[str] = None
    qty: Decimal = Field(..., gt=0)
    units_per_pack: Decimal = Field(default=Decimal("1"), gt=0)
    pack_divisor: Optional[Decimal] = Field(default=None, gt=0)
    unit: str = "PACKET"
    unit_price: Decimal = Field(..., ge=0)
    discount: Decimal = Decimal("0.00")
    tax_rate: Decimal = Decimal("0.00")
    rate_includes_gst: bool = False
    exclude_freight: bool = False
    override_reason: Optional[str] = None


class PurchaseCreate(BaseModel):
    vendor_id: str
    supplier_invoice_no: Optional[str] = None
    invoice_date: date
    receipt_date: Optional[date] = None
    entry_mode: EntryMode = "STRUCTURED"
    freight_charges: Decimal = Decimal("0.00")
    round_off: Decimal = Decimal("0.00")
    spread_freight: bool = False
    notes: Optional[str] = None
    attachment_name: Optional[str] = None
    attachment_mime: Optional[str] = None
    attachment_data: Optional[str] = None
    auto_approve: bool = False
    sync_stock: bool = False
    update_cost: bool = True
    remember_aliases: bool = True
    items: List[PurchaseItemCreate] = Field(..., min_length=1)


class PurchaseUpdate(BaseModel):
    vendor_id: Optional[str] = None
    supplier_invoice_no: Optional[str] = None
    invoice_date: Optional[date] = None
    receipt_date: Optional[date] = None
    entry_mode: Optional[EntryMode] = None
    freight_charges: Decimal = Decimal("0.00")
    round_off: Decimal = Decimal("0.00")
    spread_freight: bool = False
    notes: Optional[str] = None
    attachment_name: Optional[str] = None
    attachment_mime: Optional[str] = None
    attachment_data: Optional[str] = None
    keep_existing_attachment: bool = True
    sync_stock: Optional[bool] = None
    update_cost: bool = True
    remember_aliases: bool = True
    items: List[PurchaseItemCreate] = Field(..., min_length=1)


class PurchaseApproveRequest(BaseModel):
    sync_stock: bool = False
    update_cost: bool = True
    remember_aliases: bool = True
    spread_freight: bool = False


class PurchaseRejectRequest(BaseModel):
    reason: str = Field(..., min_length=1)


class PurchaseItemResponse(BaseModel):
    id: str
    product_id: Optional[str] = None
    raw_description: str
    brand: Optional[str] = None
    pack_size: Optional[str] = None
    qty: Decimal
    units_per_pack: Decimal = Decimal("1")
    pack_divisor: Decimal = Decimal("1")
    stock_qty: Optional[Decimal] = None
    unit: str
    unit_price: Decimal
    discount: Decimal
    tax_rate: Decimal
    line_total: Decimal
    exclude_freight: bool = False
    price_anomaly_flag: bool
    override_reason: Optional[str] = None

    model_config = ConfigDict(from_attributes=True)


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
    round_off: Decimal = Decimal("0.00")
    grand_total: Decimal
    status: str
    notes: Optional[str] = None
    attachment_name: Optional[str] = None
    has_attachment: bool = False
    stock_synced: bool = False
    paid_amount: Decimal = Decimal("0.00")
    rejection_reason: Optional[str] = None
    approved_at: Optional[datetime] = None
    items: List[PurchaseItemResponse] = []

    model_config = ConfigDict(from_attributes=True)
