import uuid
from datetime import datetime, timezone
from sqlalchemy import Column, String, Numeric, DateTime, Date, Text, ForeignKey
from sqlalchemy.orm import relationship
from app.core.database import Base


def get_utc_now():
    return datetime.now(timezone.utc)


class VendorPayment(Base):
    __tablename__ = "vendor_payments"

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    payment_number = Column(String(30), unique=True, nullable=False, index=True)
    vendor_id = Column(String(36), ForeignKey("customers.id"), nullable=False, index=True)
    purchase_id = Column(String(36), ForeignKey("purchases.id"), nullable=True, index=True)
    payment_date = Column(Date, nullable=False)
    amount = Column(Numeric(12, 2), nullable=False)
    payment_mode = Column(String(20), nullable=False)  # CASH, UPI, BANK
    reference_number = Column(String(100), nullable=True)
    notes = Column(Text, nullable=True)
    status = Column(String(20), default="DRAFT", nullable=False, index=True)  # DRAFT, SUBMITTED, APPROVED, REJECTED
    approved_by_id = Column(String(36), ForeignKey("users.id"), nullable=True)
    approved_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, default=get_utc_now, nullable=False)

    vendor = relationship("Customer")
    purchase = relationship("Purchase")


class ContraSettlement(Base):
    __tablename__ = "contra_settlements"

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    contra_number = Column(String(30), unique=True, nullable=False, index=True)
    party_id = Column(String(36), ForeignKey("customers.id"), nullable=False, index=True)
    settlement_date = Column(Date, nullable=False)
    amount = Column(Numeric(12, 2), nullable=False)
    notes = Column(Text, nullable=True)
    status = Column(String(20), default="DRAFT", nullable=False, index=True)
    approved_by_id = Column(String(36), ForeignKey("users.id"), nullable=True)
    approved_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, default=get_utc_now, nullable=False)

    party = relationship("Customer")


class PurchaseReturn(Base):
    __tablename__ = "purchase_returns"

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    return_number = Column(String(30), unique=True, nullable=False, index=True)
    purchase_id = Column(String(36), ForeignKey("purchases.id"), nullable=False, index=True)
    vendor_id = Column(String(36), ForeignKey("customers.id"), nullable=False, index=True)
    return_date = Column(Date, nullable=False)
    reason = Column(String(40), nullable=False)  # DAMAGED, SHORT, EXPIRED, RATE_DISPUTE, OTHER
    amount = Column(Numeric(12, 2), nullable=False)
    notes = Column(Text, nullable=True)
    status = Column(String(20), default="DRAFT", nullable=False, index=True)
    approved_by_id = Column(String(36), ForeignKey("users.id"), nullable=True)
    approved_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, default=get_utc_now, nullable=False)

    purchase = relationship("Purchase")
    vendor = relationship("Customer")
