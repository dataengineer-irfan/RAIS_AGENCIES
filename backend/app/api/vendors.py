import uuid
from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session
from sqlalchemy import or_

from app.core.database import get_db
from app.api.deps import get_current_user
from app.models.customer import Customer
from app.models.product_alias import ProductAlias
from app.models.user import User
from app.schemas.vendor import (
    VendorCreate,
    VendorUpdate,
    VendorResponse,
    ProductAliasCreate,
    ProductAliasResponse,
)

router = APIRouter()


@router.get("", response_model=List[VendorResponse])
def list_vendors(
    party_type: Optional[str] = Query(None, description="Filter: SUPPLIER, BOTH, or ALL"),
    search: Optional[str] = Query(None),
    skip: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=200),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    q = db.query(Customer)
    if party_type and party_type != "ALL":
        if party_type == "SUPPLIER":
            q = q.filter(Customer.party_type.in_(["SUPPLIER", "BOTH"]))
        else:
            q = q.filter(Customer.party_type == party_type)
    else:
        q = q.filter(Customer.party_type.in_(["SUPPLIER", "BOTH"]))

    if search:
        like = f"%{search.strip()}%"
        q = q.filter(
            or_(
                Customer.business_name.ilike(like),
                Customer.customer_code.ilike(like),
                Customer.phone.ilike(like),
            )
        )
    return q.order_by(Customer.business_name.asc()).offset(skip).limit(limit).all()


@router.post("", response_model=VendorResponse)
def create_vendor(
    data: VendorCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    code = f"VEND-{str(uuid.uuid4())[:6].upper()}"
    vendor = Customer(
        customer_code=code,
        business_name=data.business_name,
        contact_person=data.contact_person,
        phone=data.phone,
        email=data.email,
        address_line1=data.address_line1,
        city=data.city,
        state=data.state,
        pincode=data.pincode,
        party_type=data.party_type,
        gstin=data.gstin,
        payment_terms=data.payment_terms,
        preferred_payment_method=data.preferred_payment_method,
        opening_payable_balance=data.opening_payable_balance,
        notes=data.notes,
    )
    db.add(vendor)
    db.commit()
    db.refresh(vendor)
    return vendor


@router.put("/{vendor_id}", response_model=VendorResponse)
def update_vendor(
    vendor_id: str,
    data: VendorUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    vendor = db.query(Customer).filter(Customer.id == vendor_id).first()
    if not vendor:
        raise HTTPException(status_code=404, detail="Vendor not found")
    for field, value in data.model_dump(exclude_unset=True).items():
        setattr(vendor, field, value)
    db.commit()
    db.refresh(vendor)
    return vendor


@router.get("/aliases", response_model=List[ProductAliasResponse])
def list_product_aliases(
    vendor_id: Optional[str] = None,
    skip: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=200),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    q = db.query(ProductAlias)
    if vendor_id:
        q = q.filter(ProductAlias.vendor_id == vendor_id)
    return q.offset(skip).limit(limit).all()


@router.post("/aliases", response_model=ProductAliasResponse)
def create_product_alias(
    data: ProductAliasCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    is_admin = getattr(current_user, "role", "").upper() == "ADMIN"
    alias = ProductAlias(
        vendor_id=data.vendor_id,
        product_id=data.product_id,
        raw_name=data.raw_name,
        pack_size=data.pack_size,
        unit=data.unit,
        confirmed_by_admin=data.confirmed_by_admin if is_admin else False,
    )
    db.add(alias)
    db.commit()
    db.refresh(alias)
    return alias
