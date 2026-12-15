from decimal import Decimal
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session, joinedload

from app.core.database import get_db
from app.api.deps import get_current_user
from app.models.catalogue import Product
from app.models.purchase import Purchase, PurchaseItem
from app.models.purchase_price_history import PurchasePriceHistory
from app.models.user import User

router = APIRouter()


@router.get("/product/{product_id}")
def get_product_price_intelligence(
    product_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    product = db.query(Product).filter(Product.id == product_id).first()
    if not product:
        raise HTTPException(status_code=404, detail="Product not found")

    rows = (
        db.query(PurchasePriceHistory)
        .options(joinedload(PurchasePriceHistory.vendor))
        .filter(PurchasePriceHistory.product_id == product_id)
        .order_by(PurchasePriceHistory.effective_date.desc(), PurchasePriceHistory.created_at.desc())
        .limit(100)
        .all()
    )

    if not rows:
        return {
            "product_id": product.id,
            "product_name": product.name,
            "selling_price": float(product.base_price),
            "history_count": 0,
            "latest_rate": None,
            "previous_rate": None,
            "lowest_rate": None,
            "highest_rate": None,
            "average_rate": None,
            "supplier_comparison": [],
        }

    rates = [Decimal(str(r.base_unit_price)) for r in rows]
    latest = rates[0]
    previous = rates[1] if len(rates) > 1 else None
    lowest = min(rates)
    highest = max(rates)
    avg = (sum(rates) / Decimal(len(rates))).quantize(Decimal("0.01"))

    by_vendor = {}
    for r in rows:
        if r.vendor_id not in by_vendor:
            by_vendor[r.vendor_id] = {
                "vendor_id": r.vendor_id,
                "vendor_name": r.vendor.business_name if r.vendor else r.vendor_id,
                "latest_rate": float(r.base_unit_price),
                "effective_date": str(r.effective_date),
            }

    selling_price = Decimal(str(product.base_price or 0))
    margin = selling_price - latest
    margin_pct = ((margin / selling_price) * Decimal("100")).quantize(Decimal("0.01")) if selling_price > 0 else Decimal("0.00")

    return {
        "product_id": product.id,
        "product_name": product.name,
        "selling_price": float(selling_price),
        "history_count": len(rows),
        "latest_rate": float(latest),
        "previous_rate": float(previous) if previous is not None else None,
        "lowest_rate": float(lowest),
        "highest_rate": float(highest),
        "average_rate": float(avg),
        "estimated_margin": float(margin),
        "estimated_margin_pct": float(margin_pct),
        "supplier_comparison": sorted(by_vendor.values(), key=lambda x: x["latest_rate"]),
    }


@router.get("/overview")
def list_price_intelligence_overview(
    limit: int = Query(50, ge=1, le=200),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    rows = (
        db.query(PurchasePriceHistory)
        .options(joinedload(PurchasePriceHistory.product), joinedload(PurchasePriceHistory.vendor))
        .order_by(PurchasePriceHistory.effective_date.desc(), PurchasePriceHistory.created_at.desc())
        .limit(limit * 5)
        .all()
    )
    by_prod = {}
    vendor_rates_by_prod = {}
    for r in rows:
        v_name = r.vendor.business_name if r.vendor else r.vendor_id
        rate_val = float(r.base_unit_price)
        vr = vendor_rates_by_prod.setdefault(r.product_id, {})
        if r.vendor_id not in vr:
            vr[r.vendor_id] = {
                "vendor_id": r.vendor_id,
                "vendor_name": v_name,
                "latest_rate": rate_val,
                "effective_date": str(r.effective_date),
            }

        if r.product_id not in by_prod:
            sell = float(r.product.base_price or 0) if r.product else 0.0
            by_prod[r.product_id] = {
                "product_id": r.product_id,
                "product_name": r.product.name if r.product else r.product_id,
                "selling_price": sell,
                "latest_rate": rate_val,
                "latest_vendor": v_name,
                "effective_date": str(r.effective_date),
                "min_rate": rate_val,
                "max_rate": rate_val,
                "vendor_count": set([r.vendor_id]),
            }
        else:
            p = by_prod[r.product_id]
            p["min_rate"] = min(p["min_rate"], rate_val)
            p["max_rate"] = max(p["max_rate"], rate_val)
            p["vendor_count"].add(r.vendor_id)
    out = []
    for v in list(by_prod.values())[:limit]:
        v["vendor_count"] = len(v["vendor_count"])
        v["margin"] = round(v["selling_price"] - v["latest_rate"], 2)
        comps = sorted(vendor_rates_by_prod.get(v["product_id"], {}).values(), key=lambda x: x["latest_rate"])
        v["supplier_comparison"] = comps
        v["potential_savings"] = round(v["max_rate"] - v["min_rate"], 2) if len(comps) > 1 else 0.0
        out.append(v)
    return out


@router.get("/anomalies")
def list_price_anomalies(
    skip: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=200),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    items = (
        db.query(PurchaseItem)
        .options(joinedload(PurchaseItem.purchase))
        .filter(PurchaseItem.price_anomaly_flag.is_(True))
        .offset(skip)
        .limit(limit)
        .all()
    )
    return [
        {
            "id": it.id,
            "purchase_id": it.purchase_id,
            "purchase_number": it.purchase.purchase_number if it.purchase else None,
            "product_id": it.product_id,
            "raw_description": it.raw_description,
            "unit_price": float(it.unit_price),
            "override_reason": it.override_reason,
            "status": it.purchase.status if it.purchase else None,
        }
        for it in items
    ]
