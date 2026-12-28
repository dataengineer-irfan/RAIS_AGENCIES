import uuid
from datetime import datetime, timezone
from sqlalchemy import Column, String, Numeric, DateTime, Date, Text, ForeignKey
from sqlalchemy.orm import relationship
from app.core.database import Base
from app.core.datetime_utils import get_ist_today


def get_utc_now():
    return datetime.now(timezone.utc)


class CustomerReturn(Base):
    __tablename__ = "customer_returns"

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    return_number = Column(String(50), unique=True, index=True, nullable=False)
    customer_id = Column(String(36), ForeignKey("customers.id", ondelete="RESTRICT"), nullable=False, index=True)
    invoice_id = Column(String(36), ForeignKey("invoices.id", ondelete="SET NULL"), nullable=True, index=True)
    product_id = Column(String(36), ForeignKey("products.id", ondelete="SET NULL"), nullable=True, index=True)

    item_description = Column(String(255), nullable=False)
    qty = Column(Numeric(12, 3), nullable=False)
    unit_price = Column(Numeric(12, 2), nullable=False)
    total_amount = Column(Numeric(12, 2), nullable=False)

    # GOOD (resellable -> back to depot stock) | DAMAGED (thawed/spoiled -> write-off)
    condition = Column(String(20), default="GOOD", nullable=False)
    # CREDIT_ADJUST (reduces open due / adds credit) | REFUND_CASH | REFUND_UPI
    settlement = Column(String(20), default="CREDIT_ADJUST", nullable=False)

    return_date = Column(Date, default=get_ist_today, nullable=False, index=True)
    payment_id = Column(String(36), ForeignKey("payments.id", ondelete="SET NULL"), nullable=True)
    notes = Column(Text, nullable=True)

    created_by_id = Column(String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime, default=get_utc_now, nullable=False)

    customer = relationship("Customer", foreign_keys=[customer_id])
    invoice = relationship("Invoice", foreign_keys=[invoice_id])
    product = relationship("Product", foreign_keys=[product_id])
