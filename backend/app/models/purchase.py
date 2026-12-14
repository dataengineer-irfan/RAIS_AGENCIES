import uuid
from datetime import datetime, timezone
from sqlalchemy import Column, String, Numeric, DateTime, Date, Text, Boolean, ForeignKey
from sqlalchemy.orm import relationship
from app.core.database import Base


def get_utc_now():
    return datetime.now(timezone.utc)


class Purchase(Base):
    __tablename__ = "purchases"

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    purchase_number = Column(String(30), unique=True, nullable=False, index=True)
    vendor_id = Column(String(36), ForeignKey("customers.id"), nullable=False, index=True)
    supplier_invoice_no = Column(String(60), nullable=True, index=True)
    invoice_date = Column(Date, nullable=False)
    receipt_date = Column(Date, nullable=True)
    entry_mode = Column(String(20), default="STRUCTURED", nullable=False)  # STRUCTURED, QUICK, DOCUMENT

    subtotal = Column(Numeric(12, 2), default=0.00, nullable=False)
    discount_total = Column(Numeric(12, 2), default=0.00, nullable=False)
    tax_total = Column(Numeric(12, 2), default=0.00, nullable=False)
    freight_charges = Column(Numeric(12, 2), default=0.00, nullable=False)
    grand_total = Column(Numeric(12, 2), default=0.00, nullable=False)

    status = Column(String(20), default="DRAFT", nullable=False, index=True)  # DRAFT, SUBMITTED, UNDER_REVIEW, APPROVED, REJECTED
    notes = Column(Text, nullable=True)
    attachment_name = Column(String(255), nullable=True)
    attachment_mime = Column(String(100), nullable=True)
    attachment_data = Column(Text, nullable=True)
    created_by_id = Column(String(36), ForeignKey("users.id"), nullable=True)
    approved_by_id = Column(String(36), ForeignKey("users.id"), nullable=True)
    approved_at = Column(DateTime, nullable=True)
    rejection_reason = Column(Text, nullable=True)

    created_at = Column(DateTime, default=get_utc_now, nullable=False)
    updated_at = Column(DateTime, default=get_utc_now, onupdate=get_utc_now, nullable=False)

    vendor = relationship("Customer")
    items = relationship("PurchaseItem", back_populates="purchase", cascade="all, delete-orphan")


class PurchaseItem(Base):
    __tablename__ = "purchase_items"

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    purchase_id = Column(String(36), ForeignKey("purchases.id"), nullable=False, index=True)
    product_id = Column(String(36), ForeignKey("products.id"), nullable=True, index=True)
    raw_description = Column(String(255), nullable=False)
    brand = Column(String(100), nullable=True)
    pack_size = Column(String(50), nullable=True)
    qty = Column(Numeric(12, 3), nullable=False)
    unit = Column(String(30), default="PACKET", nullable=False)
    unit_price = Column(Numeric(12, 2), nullable=False)
    discount = Column(Numeric(12, 2), default=0.00, nullable=False)
    tax_rate = Column(Numeric(6, 2), default=0.00, nullable=False)
    line_total = Column(Numeric(12, 2), nullable=False)
    price_anomaly_flag = Column(Boolean, default=False, nullable=False)
    override_reason = Column(Text, nullable=True)

    purchase = relationship("Purchase", back_populates="items")
    product = relationship("Product")
