import uuid
from datetime import datetime, timezone
from sqlalchemy import Column, String, DateTime, Boolean, ForeignKey
from sqlalchemy.orm import relationship
from app.core.database import Base


def get_utc_now():
    return datetime.now(timezone.utc)


class ProductAlias(Base):
    """Maps vendor-specific product descriptions to canonical RAIS Product records."""
    __tablename__ = "product_aliases"

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    vendor_id = Column(String(36), ForeignKey("customers.id"), nullable=False, index=True)
    product_id = Column(String(36), ForeignKey("products.id"), nullable=False, index=True)
    raw_name = Column(String(255), nullable=False, index=True)
    pack_size = Column(String(50), nullable=True)
    unit = Column(String(30), nullable=True)
    confirmed_by_admin = Column(Boolean, default=False, nullable=False)
    created_at = Column(DateTime, default=get_utc_now, nullable=False)

    vendor = relationship("Customer")
    product = relationship("Product")
