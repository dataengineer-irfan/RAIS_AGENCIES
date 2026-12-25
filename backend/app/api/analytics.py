from fastapi import APIRouter, Depends, Query, HTTPException, Body
from sqlalchemy.orm import Session
from sqlalchemy import func
from typing import Dict, Any, Optional
from app.core.database import get_db
from app.models.user import User
from app.models.invoice import Invoice, InvoiceItem
from app.models.catalogue import Category, Product
from app.models.customer import Customer
from app.api.deps import require_any_authenticated, require_operator_or_admin
from app.services.product_performance_service import ProductPerformanceService
from app.services.customer_health_service import CustomerHealthService
from app.services.forecasting_service import ForecastingService
from app.services.thermal_print_service import ThermalPrintService
from datetime import date
from app.core.datetime_utils import get_ist_today
from app.core.weight_utils import extract_unit_weight_kg

router = APIRouter(prefix="/analytics", tags=["Analytics & Intelligence"])

@router.get("/product-matrix")
def get_product_performance_matrix(
    period: Optional[str] = Query("30d"),
    start_date: Optional[date] = Query(None),
    end_date: Optional[date] = Query(None),
    force_refresh: bool = Query(False),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_any_authenticated)
):
    """
    Returns Product Performance Intelligence: Winner, Steady, Declining, Zero-Mover matrix and freezer dead stock value.
    Supports filtering by period (today, yesterday, this_week, past_week, this_month, past_month, 7d, 30d, 60d, 90d, all_time, custom).
    """
    return ProductPerformanceService.get_product_matrix(
        db=db,
        force_refresh=force_refresh,
        period=period,
        start_date=start_date,
        end_date=end_date
    )

@router.get("/customer-health")
def get_customer_health(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_any_authenticated)
):
    """
    Returns Customer Health Traffic Light Scores & Proactive At-Risk Alerts.
    """
    return CustomerHealthService.get_customer_health_analysis(db)

@router.get("/forecast")
def get_sales_forecast(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_any_authenticated)
):
    """
    Returns Sales Forecast vs Actual, month-end projection, and plain-language story statement.
    """
    return ForecastingService.get_sales_forecast(db)

@router.post("/targets")
def set_monthly_revenue_target(
    year_month: str = Body(..., embed=True),
    target_amount: float = Body(..., embed=True),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_operator_or_admin)
):
    """
    Sets or updates monthly revenue target.
    """
    target = ForecastingService.set_monthly_target(db, year_month, target_amount, user_id=current_user.id)
    return {
        "year_month": target.year_month,
        "target_revenue": float(target.target_revenue),
        "message": f"Monthly revenue target for {year_month} updated to ₹{target_amount:,.2f}"
    }

@router.get("/receipt/{invoice_id}")
def get_thermal_receipt(
    invoice_id: str,
    paper_width: int = Query(58, description="58 or 80 mm"),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_any_authenticated)
):
    """
    Returns structured ESC/POS thermal receipt data and UPI QR code payload.
    """
    invoice = db.query(Invoice).filter(Invoice.id == invoice_id).first()
    if not invoice:
        raise HTTPException(status_code=404, detail="Invoice not found")
    
    return ThermalPrintService.build_thermal_receipt_payload(invoice, paper_width=paper_width)

import time
from datetime import date, timedelta
from collections import defaultdict
from decimal import Decimal
from app.models.inventory import StockMovement

# High-speed in-memory drilldown cache (60s TTL)
_DRILLDOWN_CACHE = {}
_DRILLDOWN_CACHE_TTL = 60.0

def invalidate_drilldown_cache():
    _DRILLDOWN_CACHE.clear()

@router.get("/drilldown")
def get_metric_drilldown(
    metric: str = Query("revenue", description="revenue, profit, receivables, stock"),
    level: str = Query("category", description="category, product, customer"),
    category_id: Optional[str] = None,
    customer_id: Optional[str] = None,
    period: Optional[str] = Query(None, description="today, yesterday, this_week, last_week, this_month, last_month, all_time"),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_any_authenticated)
):
    """
    Multi-level progressive disclosure drill-down:
    Category -> Product -> Breakdown.
    Single-query SQL aggregation + Python memory mapping for instant <50ms response over WAN.
    """
    cache_key = f"{metric}_{level}_{category_id}_{customer_id}_{period}"
    now = time.time()
    if cache_key in _DRILLDOWN_CACHE:
        ts, cached_data = _DRILLDOWN_CACHE[cache_key]
        if now - ts < _DRILLDOWN_CACHE_TTL:
            return cached_data

    valid_statuses = ["ISSUED", "PAID", "PARTIALLY_PAID", "DRAFT", "OVERDUE"]

    # 1. Single aggregated query for all product sales (locking COGS to invoice-time landed_cost)
    from app.services.cost_resolver import (
        build_product_cost_map,
        compute_cogs_with_snapshot,
        historical_cogs_columns,
    )
    rec_cost_col, uncov_qty_col, uncov_rev_col = historical_cogs_columns()
    sales_query = db.query(
        InvoiceItem.product_id,
        func.coalesce(func.sum(InvoiceItem.quantity), 0).label("units_sold"),
        func.coalesce(func.sum(InvoiceItem.line_total), 0).label("total_revenue"),
        rec_cost_col.label("recorded_cost"),
        uncov_qty_col.label("uncovered_qty"),
        uncov_rev_col.label("uncovered_rev"),
    ).join(Invoice, Invoice.id == InvoiceItem.invoice_id)\
     .filter(Invoice.status.in_(valid_statuses))

    if customer_id:
        sales_query = sales_query.filter(Invoice.customer_id == customer_id)

    if period:
        today_d = get_ist_today()
        p = period.lower().strip()
        if p == "today":
            sales_query = sales_query.filter(Invoice.invoice_date == today_d)
        elif p == "yesterday":
            sales_query = sales_query.filter(Invoice.invoice_date == today_d - timedelta(days=1))
        elif p == "this_week":
            start_week = today_d - timedelta(days=today_d.weekday())
            sales_query = sales_query.filter(Invoice.invoice_date >= start_week)
        elif p == "last_week":
            start_last_week = today_d - timedelta(days=today_d.weekday() + 7)
            end_last_week = start_last_week + timedelta(days=6)
            sales_query = sales_query.filter(Invoice.invoice_date >= start_last_week, Invoice.invoice_date <= end_last_week)
        elif p == "this_month":
            start_month = today_d.replace(day=1)
            sales_query = sales_query.filter(Invoice.invoice_date >= start_month)
        elif p == "last_month":
            first_this_month = today_d.replace(day=1)
            last_day_prev_month = first_this_month - timedelta(days=1)
            start_prev_month = last_day_prev_month.replace(day=1)
            sales_query = sales_query.filter(Invoice.invoice_date >= start_prev_month, Invoice.invoice_date <= last_day_prev_month)

    sales_rows = sales_query.group_by(InvoiceItem.product_id).all()
    sales_map = {
        row.product_id: (
            Decimal(str(row.units_sold)),
            Decimal(str(row.total_revenue)),
            Decimal(str(row.recorded_cost)),
            Decimal(str(row.uncovered_qty)),
            Decimal(str(row.uncovered_rev)),
        )
        for row in sales_rows
    }

    # 2. Fetch active products
    prods_query = db.query(Product).filter(Product.is_active == True)
    if category_id:
        prods_query = prods_query.filter(Product.category_id == category_id)
    all_prods = prods_query.all()

    # 3. Build authoritative purchase cost map (Product.purchase_cost -> StockMovement.purchase_cost)
    cost_map = build_product_cost_map(db, products=all_prods)

    # Precompute product-level commercial metrics in memory (<1ms)
    prod_metrics = {}
    for p in all_prods:
        p_units, p_rev, p_rec_cost, p_uncov_qty, p_uncov_rev = sales_map.get(
            p.id, (Decimal("0"), Decimal("0"), Decimal("0"), Decimal("0"), Decimal("0"))
        )
        pcost = cost_map.get(p.id)
        unit_cost = pcost if (pcost and pcost > Decimal("0")) else (Decimal(str(p.base_price)) * Decimal("0.80"))

        p_cost = compute_cogs_with_snapshot(
            p_rec_cost, p_uncov_qty, p_uncov_rev, pcost
        )

        p_profit = p_rev - p_cost
        margin_pct = (p_profit / p_rev * 100) if p_rev > Decimal("0") else Decimal("0")
        
        unit_weight = Decimal(str(extract_unit_weight_kg(p.packaging_unit, p.name)))
        p_kg = p_units * unit_weight

        prod_metrics[p.id] = {
            "product": p,
            "units_sold": p_units,
            "unit_weight_kg": unit_weight,
            "kg_sold": p_kg,
            "revenue": p_rev,
            "unit_cost": unit_cost,
            "cost": p_cost,
            "profit": p_profit,
            "margin_pct": margin_pct
        }

    # LEVEL: CATEGORY
    if level == "category":
        cats = db.query(Category).filter(Category.is_active == True).all()
        cat_list = []
        tot_revenue = Decimal("0")
        tot_cost = Decimal("0")
        tot_units = Decimal("0")
        tot_kg = Decimal("0")

        prods_by_cat = defaultdict(list)
        for p_id, p_data in prod_metrics.items():
            prods_by_cat[p_data["product"].category_id].append(p_data)

        for c in cats:
            cat_p_data = prods_by_cat.get(c.id, [])
            cat_rev = sum((m["revenue"] for m in cat_p_data), Decimal("0"))
            cat_cost = sum((m["cost"] for m in cat_p_data), Decimal("0"))
            cat_units = sum((m["units_sold"] for m in cat_p_data), Decimal("0"))
            cat_kg = sum((m["kg_sold"] for m in cat_p_data), Decimal("0"))
            cat_profit = cat_rev - cat_cost
            margin_pct = (cat_profit / cat_rev * 100) if cat_rev > Decimal("0") else Decimal("0")

            tot_revenue += cat_rev
            tot_cost += cat_cost
            tot_units += cat_units
            tot_kg += cat_kg

            cat_list.append({
                "id": c.id,
                "code": c.code,
                "name": c.name,
                "products_count": len(cat_p_data),
                "units_sold": float(cat_units),
                "kg_sold": round(float(cat_kg), 1),
                "revenue": round(float(cat_rev), 2),
                "cost": round(float(cat_cost), 2),
                "profit": round(float(cat_profit), 2),
                "value": round(float(cat_profit if metric == "profit" else cat_rev), 2),
                "margin_pct": round(float(margin_pct), 1)
            })

        tot_profit = tot_revenue - tot_cost
        overall_margin = (tot_profit / tot_revenue * 100) if tot_revenue > Decimal("0") else Decimal("0")
        sort_key = "profit" if metric == "profit" else "revenue"
        
        result = {
            "metric": metric,
            "level": level,
            "summary": {
                "total_revenue": round(float(tot_revenue), 2),
                "total_cost": round(float(tot_cost), 2),
                "total_profit": round(float(tot_profit), 2),
                "margin_pct": round(float(overall_margin), 1),
                "total_units_sold": float(tot_units),
                "total_kg_sold": round(float(tot_kg), 1),
                "total_categories": len(cats)
            },
            "items": sorted(cat_list, key=lambda x: x[sort_key], reverse=True)
        }
        _DRILLDOWN_CACHE[cache_key] = (now, result)
        return result

    # LEVEL: PRODUCT
    elif level == "product":
        prod_list = []
        tot_revenue = Decimal("0")
        tot_cost = Decimal("0")
        tot_units = Decimal("0")
        tot_kg = Decimal("0")

        for p_id, m in prod_metrics.items():
            p = m["product"]
            tot_revenue += m["revenue"]
            tot_cost += m["cost"]
            tot_units += m["units_sold"]
            tot_kg += m["kg_sold"]
            current_stock = float(p.current_stock or 0)
            stock_holding_kg = round(current_stock * float(m["unit_weight_kg"]), 1)

            prod_list.append({
                "id": p.id,
                "sku": p.sku,
                "name": p.name,
                "brand": p.brand,
                "packaging_unit": p.packaging_unit,
                "unit_weight_kg": float(m["unit_weight_kg"]),
                "base_price": float(p.base_price),
                "unit_cost": round(float(m["unit_cost"]), 2),
                "current_stock": current_stock,
                "stock_holding_kg": stock_holding_kg,
                "units_sold": float(m["units_sold"]),
                "kg_sold": round(float(m["kg_sold"]), 1),
                "revenue": round(float(m["revenue"]), 2),
                "cost": round(float(m["cost"]), 2),
                "profit": round(float(m["profit"]), 2),
                "value": round(float(m["profit"] if metric == "profit" else m["revenue"]), 2),
                "margin_pct": round(float(m["margin_pct"]), 1)
            })

        tot_profit = tot_revenue - tot_cost
        overall_margin = (tot_profit / tot_revenue * 100) if tot_revenue > Decimal("0") else Decimal("0")
        sort_key = "profit" if metric == "profit" else "revenue"

        result = {
            "metric": metric,
            "level": level,
            "summary": {
                "total_revenue": round(float(tot_revenue), 2),
                "total_cost": round(float(tot_cost), 2),
                "total_profit": round(float(tot_profit), 2),
                "margin_pct": round(float(overall_margin), 1),
                "total_units_sold": float(tot_units),
                "total_kg_sold": round(float(tot_kg), 1),
                "total_products": len(prod_list)
            },
            "items": sorted(prod_list, key=lambda x: x[sort_key], reverse=True)
        }
        _DRILLDOWN_CACHE[cache_key] = (now, result)
        return result

    # Default fallback
    return {"metric": metric, "level": level, "summary": {}, "items": []}


@router.get("/product-sales-drilldown")
def get_product_sales_drilldown(
    product_id: str = Query(..., description="Target product ID or SKU for granular drillthrough"),
    period: Optional[str] = Query("30d"),
    start_date: Optional[date] = Query(None),
    end_date: Optional[date] = Query(None),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_any_authenticated)
):
    """
    Power BI 2026 Style Granular Drillthrough:
    Returns chronological day-by-day sales records, customer invoices, and outlet penetration for a specific SKU.
    Accepts both product UUID and product SKU.
    """
    try:
        product = db.query(Product).filter(
            (Product.id == product_id) | (Product.sku == product_id)
        ).first()
        if not product:
            raise HTTPException(status_code=404, detail="Product not found")

        valid_statuses = ["ISSUED", "PAID", "PARTIALLY_PAID", "DRAFT", "OVERDUE"]

        # Calculate date bounds
        today_d = get_ist_today()
        p = (period or "30d").lower().strip()
        calc_start = None
        calc_end = None

        if start_date and end_date and p in ("custom", "30d"):
            calc_start = start_date
            calc_end = end_date
        elif p == "today":
            calc_start = today_d
            calc_end = today_d
        elif p == "yesterday":
            calc_start = today_d - timedelta(days=1)
            calc_end = calc_start
        elif p == "this_week":
            calc_start = today_d - timedelta(days=today_d.weekday())
            calc_end = today_d
        elif p in ("last_week", "past_week"):
            calc_start = today_d - timedelta(days=today_d.weekday() + 7)
            calc_end = calc_start + timedelta(days=6)
        elif p == "this_month":
            calc_start = today_d.replace(day=1)
            calc_end = today_d
        elif p in ("last_month", "past_month"):
            first_this_month = today_d.replace(day=1)
            calc_end = first_this_month - timedelta(days=1)
            calc_start = calc_end.replace(day=1)
        elif p in ("7d", "last_7d"):
            calc_start = today_d - timedelta(days=6)
            calc_end = today_d
        elif p in ("60d", "last_60d"):
            calc_start = today_d - timedelta(days=59)
            calc_end = today_d
        elif p in ("90d", "last_90d"):
            calc_start = today_d - timedelta(days=89)
            calc_end = today_d
        elif p in ("all_time", "all"):
            calc_start = None
            calc_end = None
        else: # Default 30d
            calc_start = today_d - timedelta(days=29)
            calc_end = today_d

        # Query all invoice items for this product using verified product.id
        items_query = db.query(
            InvoiceItem,
            Invoice,
            Customer
        ).join(Invoice, Invoice.id == InvoiceItem.invoice_id)\
         .join(Customer, Customer.id == Invoice.customer_id)\
         .filter(
             InvoiceItem.product_id == product.id,
             Invoice.status.in_(valid_statuses)
         )

        if calc_start:
            items_query = items_query.filter(Invoice.invoice_date >= calc_start)
        if calc_end:
            items_query = items_query.filter(Invoice.invoice_date <= calc_end)

        rows = items_query.order_by(Invoice.invoice_date.desc(), Invoice.created_at.desc()).all()

        # Get product unit weight
        unit_weight_kg = float(extract_unit_weight_kg(product.packaging_unit, product.name))

        # Fetch authoritative purchase landed cost (Product.purchase_cost -> latest StockMovement -> 80% fallback)
        base_price_val = float(product.base_price or 0.0)
        from app.services.cost_resolver import resolve_single_product_cost
        unit_cost_dec, _ = resolve_single_product_cost(db, product)
        unit_cost = float(unit_cost_dec)

        # Aggregate by day
        days_dict = defaultdict(lambda: {
            "date": "",
            "day_name": "",
            "total_units": 0.0,
            "total_kg": 0.0,
            "total_revenue": 0.0,
            "total_cost": 0.0,
            "total_profit": 0.0,
            "invoices": []
        })

        # Track buying customers
        buying_customers = {}
        tot_units = 0.0
        tot_revenue = 0.0
        tot_cost = 0.0

        for item, inv, cust in rows:
            inv_date_str = str(inv.invoice_date)
            day_entry = days_dict[inv_date_str]
            
            qty = float(item.quantity or 0)
            line_rev = float(item.line_total or 0)
            item_cost_val = float(item.landed_cost) if (item.landed_cost and float(item.landed_cost) > 0) else unit_cost
            line_cost = item_cost_val * qty
            line_profit = line_rev - line_cost
            line_margin = (line_profit / line_rev * 100) if line_rev > 0 else 0.0

            if not day_entry["date"]:
                day_entry["date"] = inv_date_str
                day_entry["day_name"] = inv.invoice_date.strftime("%A")

            day_entry["total_units"] += qty
            day_entry["total_kg"] += round(qty * unit_weight_kg, 2)
            day_entry["total_revenue"] += line_rev
            day_entry["total_cost"] += line_cost
            day_entry["total_profit"] += line_profit

            day_entry["invoices"].append({
                "invoice_id": inv.id,
                "invoice_number": inv.invoice_number,
                "invoice_date": inv_date_str,
                "created_at": inv.created_at.isoformat() if inv.created_at else inv_date_str,
                "status": inv.status,
                "customer_id": cust.id,
                "customer_name": getattr(cust, "business_name", "Customer") or "Customer",
                "customer_code": getattr(cust, "customer_code", "") or "",
                "customer_phone": getattr(cust, "phone", "") or "",
                "territory": getattr(cust, "city", "General") or "General",
                "quantity": qty,
                "packaging_unit": item.packaging_unit or product.packaging_unit,
                "unit_price": float(item.unit_price or 0),
                "line_total": line_rev,
                "landed_cost": item_cost_val,
                "profit": round(line_profit, 2),
                "margin_pct": round(line_margin, 1)
            })

            tot_units += qty
            tot_revenue += line_rev
            tot_cost += line_cost

            if cust.id not in buying_customers:
                buying_customers[cust.id] = {
                    "id": cust.id,
                    "code": getattr(cust, "customer_code", "") or "",
                    "name": getattr(cust, "business_name", "Customer") or "Customer",
                    "phone": getattr(cust, "phone", "") or "",
                    "territory": getattr(cust, "city", "General") or "General",
                    "total_units": 0.0,
                    "total_revenue": 0.0,
                    "orders_count": 0,
                    "last_purchase_date": inv_date_str
                }
            bc = buying_customers[cust.id]
            bc["total_units"] += qty
            bc["total_revenue"] += line_rev
            bc["orders_count"] += 1
            if inv_date_str > bc["last_purchase_date"]:
                bc["last_purchase_date"] = inv_date_str

        # Finalize daily list
        daily_list = []
        for d_str in sorted(days_dict.keys(), reverse=True):
            d_val = days_dict[d_str]
            d_val["total_units"] = round(d_val["total_units"], 1)
            d_val["total_kg"] = round(d_val["total_kg"], 1)
            d_val["total_revenue"] = round(d_val["total_revenue"], 2)
            d_val["total_profit"] = round(d_val["total_profit"], 2)
            d_val["margin_pct"] = round((d_val["total_profit"] / d_val["total_revenue"] * 100), 1) if d_val["total_revenue"] > 0 else 0.0
            daily_list.append(d_val)

        # Fetch active customers who have not bought this SKU in the period (Whitespace opportunity)
        all_active_custs = db.query(Customer).filter(Customer.status == "ACTIVE").all()
        buying_ids = set(buying_customers.keys())
        whitespace_customers = [
            {
                "id": c.id,
                "code": getattr(c, "customer_code", "") or "",
                "name": getattr(c, "business_name", "Customer") or "Customer",
                "phone": getattr(c, "phone", "") or "",
                "territory": getattr(c, "city", "General") or "General",
                "current_balance": float(getattr(c, "opening_balance", 0) or 0)
            }
            for c in all_active_custs if c.id not in buying_ids
        ]

        tot_profit = tot_revenue - tot_cost
        tot_margin = (tot_profit / tot_revenue * 100) if tot_revenue > 0 else 0.0

        return {
            "product": {
                "id": product.id,
                "sku": product.sku,
                "name": product.name,
                "brand": product.brand,
                "category_name": product.category.name if product.category else "General",
                "packaging_unit": product.packaging_unit,
                "unit_weight_kg": unit_weight_kg,
                "base_price": base_price_val,
                "unit_cost": round(unit_cost, 2),
                "current_stock": float(product.current_stock or 0),
                "stock_holding_kg": round(float(product.current_stock or 0) * unit_weight_kg, 1),
                "stock_value": round(float(product.current_stock or 0) * unit_cost, 2)
            },
            "period": p,
            "start_date": str(calc_start) if calc_start else None,
            "end_date": str(calc_end) if calc_end else None,
            "summary": {
                "total_units_sold": round(tot_units, 1),
                "total_kg_sold": round(tot_units * unit_weight_kg, 1),
                "total_revenue": round(tot_revenue, 2),
                "total_cost": round(tot_cost, 2),
                "total_profit": round(tot_profit, 2),
                "margin_pct": round(tot_margin, 1),
                "total_invoices_count": len(rows),
                "active_days_count": len(daily_list),
                "buying_outlets_count": len(buying_customers),
                "whitespace_outlets_count": len(whitespace_customers),
                "outlet_penetration_pct": round((len(buying_customers) / len(all_active_custs) * 100), 1) if all_active_custs else 0.0
            },
            "daily_breakdown": daily_list,
            "buying_outlets": sorted(list(buying_customers.values()), key=lambda x: x["total_revenue"], reverse=True),
            "whitespace_outlets": whitespace_customers[:30]
        }
    except HTTPException:
        raise
    except Exception as exc:
        import traceback
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=f"Failed to generate drilldown: {str(exc)}")
