from datetime import date, datetime
from decimal import Decimal
from typing import Literal, Optional
from pydantic import BaseModel, Field, ConfigDict


ReturnCondition = Literal["GOOD", "DAMAGED"]
ReturnSettlement = Literal["CREDIT_ADJUST", "REFUND_CASH", "REFUND_UPI"]


class CustomerReturnCreate(BaseModel):
    customer_id: str
    invoice_id: Optional[str] = None
    product_id: Optional[str] = None
    item_description: str = Field(..., min_length=1, max_length=255)
    qty: Decimal = Field(..., gt=0)
    unit_price: Decimal = Field(..., ge=0)
    condition: ReturnCondition = "GOOD"
    settlement: ReturnSettlement = "CREDIT_ADJUST"
    return_date: Optional[date] = None
    notes: Optional[str] = None


class CustomerReturnResponse(BaseModel):
    id: str
    return_number: str
    customer_id: str
    customer_name: Optional[str] = None
    invoice_id: Optional[str] = None
    invoice_number: Optional[str] = None
    product_id: Optional[str] = None
    item_description: str
    qty: Decimal
    unit_price: Decimal
    total_amount: Decimal
    condition: str
    settlement: str
    return_date: date
    payment_id: Optional[str] = None
    notes: Optional[str] = None
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)
