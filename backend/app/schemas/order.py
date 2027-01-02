from pydantic import BaseModel, ConfigDict, Field
from typing import Optional, List
from decimal import Decimal
from datetime import date, datetime

class OrderItemCreate(BaseModel):
    product_id: str
    quantity: Decimal = Field(..., gt=Decimal("0.00"), description="Quantity must be strictly positive (> 0)")
    unit_price: Optional[Decimal] = Field(None, gt=Decimal("0.00"), description="Unit price must be strictly positive (> 0) if provided")

class OrderItemResponse(BaseModel):
    id: str
    product_id: str
    item_name: str
    product_sku: Optional[str] = None
    brand: Optional[str] = None
    packaging_unit: str
    quantity: Decimal
    unit_price: Decimal
    line_total: Decimal

    model_config = ConfigDict(from_attributes=True)

class OrderCreate(BaseModel):
    customer_id: str
    quotation_id: Optional[str] = None
    status: Optional[str] = "CONFIRMED"
    order_date: Optional[date] = None
    expected_delivery_date: Optional[date] = None
    delivery_address: Optional[str] = None
    notes: Optional[str] = None
    items: List[OrderItemCreate] = Field(..., min_length=1, description="Order must contain at least one item")

class OrderUpdate(BaseModel):
    customer_id: Optional[str] = None
    status: Optional[str] = None
    order_date: Optional[date] = None
    expected_delivery_date: Optional[date] = None
    delivery_address: Optional[str] = None
    notes: Optional[str] = None
    items: Optional[List[OrderItemCreate]] = Field(None, min_length=1, description="If provided, replaces all line items")


class OrderStatusUpdate(BaseModel):
    status: str
    notes: Optional[str] = None

class OrderResponse(BaseModel):
    id: str
    order_number: str
    customer_id: str
    customer_name: Optional[str] = None
    customer_contact: Optional[str] = None
    customer_phone: Optional[str] = None
    quotation_id: Optional[str] = None
    status: str
    order_date: date
    expected_delivery_date: Optional[date] = None
    subtotal: Decimal
    tax_amount: Decimal
    total_amount: Decimal
    delivery_address: Optional[str] = None
    notes: Optional[str] = None
    created_at: datetime
    items: List[OrderItemResponse] = []

    model_config = ConfigDict(from_attributes=True)
