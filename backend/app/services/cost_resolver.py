"""
Authoritative procurement cost resolution for catalogue SKUs and invoice lines.

Priority for current SKU cost:
1. Positive `Product.purchase_cost` (updated by Product Edit, Inventory inline cost,
   Purchase Bill approval, and inward Stock Receipts)
2. Latest positive `StockMovement.purchase_cost` (legacy / receipt-only records)
"""
from decimal import Decimal
from typing import Dict, Iterable, Optional, Tuple
from sqlalchemy import and_, case, func, or_
from sqlalchemy.orm import Session
from app.models.catalogue import Product
from app.models.inventory import StockMovement
from app.models.invoice import InvoiceItem


def _pos_decimal(val) -> Optional[Decimal]:
    if val is None:
        return None
    d = Decimal(str(val))
    return d if d > Decimal("0") else None


def build_product_cost_map(
    db: Session,
    product_ids: Optional[Iterable[str]] = None,
    products: Optional[Iterable[Product]] = None,
    fallback_ratio: Optional[Decimal] = None,
) -> Dict[str, Decimal]:
    """
    Returns `{product_id: Decimal}` using minimal SQL egress:
    - Reads `Product.purchase_cost` first (using in-memory `products` if provided).
    - Queries `StockMovement.purchase_cost` ONLY for products lacking a positive `Product.purchase_cost`.
    - Optionally fills remaining products with `Product.base_price * fallback_ratio`.
    """
    cost_map: Dict[str, Decimal] = {}
    base_price_map: Dict[str, Decimal] = {}
    target_ids = None

    if products is not None:
        prod_list = list(products)
        target_ids = [p.id for p in prod_list]
        for p in prod_list:
            bp = _pos_decimal(getattr(p, "base_price", None))
            if bp is not None:
                base_price_map[p.id] = bp
            pc = _pos_decimal(getattr(p, "purchase_cost", None))
            if pc is not None:
                cost_map[p.id] = pc
    elif product_ids is not None:
        target_ids = list({pid for pid in product_ids if pid})
        if not target_ids:
            return {}
        rows = db.query(Product.id, Product.purchase_cost, Product.base_price).filter(
            Product.id.in_(target_ids)
        ).all()
        for pid, pc_raw, bp_raw in rows:
            bp = _pos_decimal(bp_raw)
            if bp is not None:
                base_price_map[pid] = bp
            pc = _pos_decimal(pc_raw)
            if pc is not None:
                cost_map[pid] = pc
    else:
        rows = db.query(Product.id, Product.purchase_cost, Product.base_price).all()
        target_ids = []
        for pid, pc_raw, bp_raw in rows:
            target_ids.append(pid)
            bp = _pos_decimal(bp_raw)
            if bp is not None:
                base_price_map[pid] = bp
            pc = _pos_decimal(pc_raw)
            if pc is not None:
                cost_map[pid] = pc

    missing_ids = [pid for pid in (target_ids or []) if pid not in cost_map]
    if missing_ids:
        mov_rows = (
            db.query(StockMovement.product_id, StockMovement.purchase_cost)
            .filter(
                StockMovement.product_id.in_(missing_ids),
                StockMovement.purchase_cost.isnot(None),
                StockMovement.purchase_cost > Decimal("0"),
            )
            .order_by(StockMovement.created_at.desc())
            .all()
        )
        for pid, mov_cost in mov_rows:
            if pid not in cost_map:
                mc = _pos_decimal(mov_cost)
                if mc is not None:
                    cost_map[pid] = mc

    if fallback_ratio is not None:
        for pid, bp in base_price_map.items():
            if pid not in cost_map:
                cost_map[pid] = bp * fallback_ratio

    return cost_map


def resolve_recorded_product_cost(db: Session, product: Product) -> Optional[Decimal]:
    """Returns recorded `Product.purchase_cost` if positive, else latest positive `StockMovement.purchase_cost`, else None."""
    prod_cost = _pos_decimal(getattr(product, "purchase_cost", None))
    if prod_cost is not None:
        return prod_cost
    latest_mov_raw = (
        db.query(StockMovement.purchase_cost)
        .filter(
            StockMovement.product_id == product.id,
            StockMovement.purchase_cost.isnot(None),
            StockMovement.purchase_cost > Decimal("0"),
        )
        .order_by(StockMovement.created_at.desc())
        .limit(1)
        .scalar()
    )
    return _pos_decimal(latest_mov_raw)


def resolve_single_product_cost(
    db: Session,
    product: Product,
    unit_price: Optional[Decimal] = None,
    fallback_ratio: Decimal = Decimal("0.80"),
) -> Tuple[Decimal, str]:
    """
    Resolves `(cost, cost_source)` for a single SKU.
    Preserves `"INWARD_RECEIPT"` when latest movement cost matches `product.purchase_cost`
    or when cost came purely from `StockMovement`, and returns `"PRODUCT_MASTER"` when
    `Product.purchase_cost` overrides an older movement or has no inward movement.
    """
    latest_mov_raw = (
        db.query(StockMovement.purchase_cost)
        .filter(
            StockMovement.product_id == product.id,
            StockMovement.purchase_cost.isnot(None),
            StockMovement.purchase_cost > Decimal("0"),
        )
        .order_by(StockMovement.created_at.desc())
        .limit(1)
        .scalar()
    )
    latest_mov = _pos_decimal(latest_mov_raw)
    prod_cost = _pos_decimal(getattr(product, "purchase_cost", None))

    if prod_cost is not None:
        source = "INWARD_RECEIPT" if (latest_mov is not None and latest_mov == prod_cost) else "PRODUCT_MASTER"
        return prod_cost, source

    if latest_mov is not None:
        return latest_mov, "INWARD_RECEIPT"

    base_p = _pos_decimal(getattr(product, "base_price", None))
    if base_p is not None:
        return (base_p * fallback_ratio).quantize(Decimal("0.01")), "ESTIMATED_80PCT"

    up = _pos_decimal(unit_price)
    if up is not None:
        return (up * fallback_ratio).quantize(Decimal("0.01")), "ESTIMATED_80PCT"

    return Decimal("0.00"), "ESTIMATED_80PCT"


def historical_cogs_columns():
    """
    SQLAlchemy aggregate columns for `InvoiceItem` that lock COGS to the
    `InvoiceItem.landed_cost` recorded at billing time, returning:
    `(recorded_cost, uncovered_qty, uncovered_rev)`.
    """
    has_snapshot = and_(InvoiceItem.landed_cost.isnot(None), InvoiceItem.landed_cost > 0)
    no_snapshot = or_(InvoiceItem.landed_cost.is_(None), InvoiceItem.landed_cost <= 0)
    return (
        func.coalesce(func.sum(case((has_snapshot, InvoiceItem.landed_cost * InvoiceItem.quantity), else_=0)), 0),
        func.coalesce(func.sum(case((no_snapshot, InvoiceItem.quantity), else_=0)), 0),
        func.coalesce(func.sum(case((no_snapshot, InvoiceItem.line_total), else_=0)), 0),
    )


def compute_cogs_with_snapshot(
    recorded_cost,
    uncovered_qty,
    uncovered_rev,
    fallback_unit_cost: Optional[Decimal],
    fallback_ratio: Decimal = Decimal("0.80"),
) -> Decimal:
    """Combines invoice-time `landed_cost` COGS with fallback cost for legacy lines lacking a snapshot."""
    cogs = Decimal(str(recorded_cost or "0.00"))
    u_qty = Decimal(str(uncovered_qty or "0.00"))
    if u_qty > Decimal("0.00"):
        if fallback_unit_cost is not None and fallback_unit_cost > Decimal("0.00"):
            cogs += fallback_unit_cost * u_qty
        else:
            cogs += Decimal(str(uncovered_rev or "0.00")) * fallback_ratio
    return cogs
