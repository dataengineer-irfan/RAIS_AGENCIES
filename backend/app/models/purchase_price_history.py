import uuid
from datetime import datetime, timezone
from sqlalchemy import Column, String, Numeric, DateTime, Date, ForeignKey
from sqlalchemy.orm import relationship
from app.core.database import Base


def get_utc_now():
    return datetime.now(timezone.utc)


class PurchasePriceHistory(Base):
    """Official historical purchase prices — populated ONLY from APPROVED purchases."""
    __tablename__ = "purchase_price_history"

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    product_id = Column(String(36), ForeignKey("products.id"), nullable=False, index=True)
    vendor_id = Column(String(36), ForeignKey("customers.id"), nullable=False, index=True)
    purchase_id = Column(String(36), ForeignKey("purchases.id"), nullable=False, index=True)
    effective_date = Column(Date, nullable=False, index=True)
    base_unit_price = Column(Numeric(12, 2), nullable=False)
    landed_unit_cost = Column(Numeric(12, 2), nullable=False)
    qty = Column(Numeric(12, 3), nullable=False)
    created_at = Column(DateTime, default=get_utc_now, nullable=False)

    product = relationship("Product")
    vendor = relationship("Customer")
    purchase = relationship("Purchase")
