import uuid
from decimal import Decimal
from datetime import date

from app.models.catalogue import Category, Product
from app.models.customer import Customer
from app.models.inventory import StockMovement
from app.models.user import User
from app.domain.enums import UserRole
from app.schemas.catalogue import ProductUpdate
from app.schemas.inventory import ReceiveStockRequest
from app.schemas.invoice import InvoiceCreate, InvoiceItemCreate
from app.services.catalogue_service import CatalogueService
from app.services.inventory_service import InventoryService
from app.services.billing_service import BillingService
from app.services.reporting_service import ReportingService
from app.api.analytics import get_metric_drilldown, get_product_sales_drilldown, invalidate_drilldown_cache
from app.api.catalogue import list_products


def _seed_entities(db):
    uid = uuid.uuid4().hex[:6]
    cat = Category(id=f"cat-{uid}", name=f"Packaging {uid}", code=f"PKG-{uid}")
    cust = Customer(
        id=f"cust-{uid}",
        customer_code=f"CUST-{uid}",
        business_name=f"Outlet {uid}",
        contact_person="Owner",
        phone=f"988{uid[:7]}",
        address_line1="Main Rd",
        city="Rayachoty",
        state="AP",
        pincode="516269",
    )
    prod = Product(
        id=f"prod-{uid}",
        category_id=cat.id,
        sku=f"TISS-{uid}",
        name="Tissue papers (Super Soft)",
        brand="RAIS Master",
        packaging_unit="100 No's",
        unit_quantity=Decimal("1.00"),
        base_price=Decimal("17.00"),
        purchase_cost=Decimal("12.00"),
        tax_rate=Decimal("0.00"),
        current_stock=Decimal("60.00"),
        min_stock_alert=Decimal("10.00"),
        is_active=True,
    )
    admin = db.query(User).filter(User.username == "admin").first()
    assert admin is not None
    db.add_all([cat, cust, prod])
    db.flush()
    return cat, cust, prod, admin


def test_updated_product_purchase_cost_overrides_stale_stock_movement(db):
    """
    Regression test for Tissue Paper profit bug:
    - Old StockMovement recorded purchase_cost = Rs.12.00
    - Product edited via Edit Product to base_price = Rs.26.00, purchase_cost = Rs.23.00
    - 50 units invoiced today @ Rs.26.00 -> Revenue Rs.1,300.00, Cost Rs.1,150.00, Profit Rs.150.00 (11.5%)
    - Both Analytics Drilldown ("Today's Revenue Breakdown"), Invoice COGS, Catalogue, and KPIs must use Rs.23.00, NOT Rs.12.00.
    """
    cat, cust, prod, admin = _seed_entities(db)

    # 1. Historical inward stock movement @ Rs.12.00
    mov = StockMovement(
        id=str(uuid.uuid4()),
        product_id=prod.id,
        movement_type="RECEIPT",
        quantity_change=Decimal("30.00"),
        previous_stock=Decimal("30.00"),
        new_stock=Decimal("60.00"),
        unit="100 No's",
        purchase_cost=Decimal("12.00"),
        supplier="Old Supplier",
        reference_type="RECEIPT",
        reference_number="REC-TEST-001",
    )
    db.add(mov)
    db.flush()

    # 2. User edits product price & buying cost: Rs.23 buying, Rs.26 selling
    CatalogueService.update_product(
        db,
        prod.id,
        ProductUpdate(base_price=Decimal("26.00"), purchase_cost=Decimal("23.00")),
        user_id=admin.id,
    )

    # 3. Invoice 50 packets @ Rs.26.00 today
    inv = BillingService.create_invoice(
        db,
        InvoiceCreate(
            customer_id=cust.id,
            invoice_date=date.today(),
            items=[
                InvoiceItemCreate(
                    product_id=prod.id,
                    quantity=Decimal("50.00"),
                    unit_price=Decimal("26.00"),
                    discount_rate=Decimal("0.00"),
                )
            ],
            auto_issue=True,
        ),
        user_id=admin.id,
    )
    assert len(inv.items) == 1
    assert inv.items[0].landed_cost == Decimal("23.00")
    assert inv.items[0].cost_source == "PRODUCT_MASTER"

    inv_resp = BillingService.get_invoice_by_id(db, inv.id)
    assert inv_resp.cogs == Decimal("1150.00")
    assert inv_resp.gross_profit == Decimal("150.00")
    assert inv_resp.gross_margin_pct == Decimal("11.5")

    # 4. Catalogue list_products must agree on Rs.23.00 for both purchase_cost and landed_cost
    cat_prods = list_products(
        category_id=cat.id,
        search=None,
        brand=None,
        active_only=True,
        skip=0,
        limit=100,
        db=db,
        current_user=admin,
    )
    matched_prod = next(p for p in cat_prods if p.id == prod.id)
    assert matched_prod.purchase_cost == Decimal("23.00")
    assert matched_prod.landed_cost == Decimal("23.00")

    # 5. Today's Revenue Breakdown (get_metric_drilldown) must compute +Rs.150.00 profit (11.5%), not +Rs.700.00
    invalidate_drilldown_cache()
    drill = get_metric_drilldown(
        metric="revenue",
        level="product",
        category_id=cat.id,
        customer_id=None,
        period="today",
        db=db,
        current_user=admin,
    )
    row = next(it for it in drill["items"] if it["id"] == prod.id)
    assert row["revenue"] == 1300.00
    assert row["unit_cost"] == 23.00
    assert row["cost"] == 1150.00
    assert row["profit"] == 150.00
    assert row["margin_pct"] == 11.5

    # 6. Product sales drilldown and Dashboard KPIs must also reflect Rs.23.00 cost
    prod_drill = get_product_sales_drilldown(
        product_id=prod.id,
        period="today",
        start_date=None,
        end_date=None,
        db=db,
        current_user=admin,
    )
    assert prod_drill["product"]["unit_cost"] == 23.00
    assert prod_drill["summary"]["total_profit"] == 150.00

    kpis = ReportingService.get_dashboard_kpis(db, force_refresh=True)
    assert kpis.overall_profit >= Decimal("150.00")


def test_stock_receipt_syncs_product_purchase_cost_and_ignores_blank_cost(db):
    """
    Ensures Quick Stock Inward & Batch Arrival update Product.purchase_cost when cost > 0,
    keep cost_source == 'INWARD_RECEIPT', and do NOT wipe Product.purchase_cost when receipt cost is omitted.
    """
    _, cust, prod, admin = _seed_entities(db)

    # 1. Quick Stock Inward at Rs.25.00 updates Product.purchase_cost -> Rs.25.00
    InventoryService.receive_stock(
        db,
        ReceiveStockRequest(
            product_id=prod.id,
            quantity=Decimal("10.00"),
            purchase_cost=Decimal("25.00"),
            supplier="New Vendor",
        ),
        user_id=admin.id,
    )
    db.refresh(prod)
    assert prod.purchase_cost == Decimal("25.00")

    # 2. Batch receipt with omitted purchase_cost must preserve Rs.25.00
    InventoryService.batch_receive_stock(
        db,
        items=[ReceiveStockRequest(product_id=prod.id, quantity=Decimal("5.00"), purchase_cost=None)],
        user_id=admin.id,
    )
    db.refresh(prod)
    assert prod.purchase_cost == Decimal("25.00")

    # 3. Invoice picks up Rs.25.00 and preserves INWARD_RECEIPT since movement & master match
    inv = BillingService.create_invoice(
        db,
        InvoiceCreate(
            customer_id=cust.id,
            invoice_date=date.today(),
            items=[InvoiceItemCreate(product_id=prod.id, quantity=Decimal("2.00"), unit_price=Decimal("30.00"))],
            auto_issue=True,
        ),
        user_id=admin.id,
    )
    assert inv.items[0].landed_cost == Decimal("25.00")
    assert inv.items[0].cost_source == "INWARD_RECEIPT"


def test_new_purchase_cost_does_not_alter_past_invoice_profits(db):
    """
    When a new purchase bill raises Product.purchase_cost later, profits on
    already-billed invoices must remain locked to their billing-time landed_cost.
    """
    from app.services.product_performance_service import ProductPerformanceService

    cat, cust, prod, admin = _seed_entities(db)
    prod.purchase_cost = Decimal("12.00")
    prod.base_price = Decimal("20.00")
    prod.current_stock = Decimal("20.00")
    db.flush()

    # 1. Invoice 10 units @ Rs.20.00 when purchase_cost = Rs.12.00 -> Profit = Rs.80.00
    inv = BillingService.create_invoice(
        db,
        InvoiceCreate(
            customer_id=cust.id,
            invoice_date=date.today(),
            items=[InvoiceItemCreate(product_id=prod.id, quantity=Decimal("10.00"), unit_price=Decimal("20.00"))],
            auto_issue=True,
        ),
        user_id=admin.id,
    )
    assert inv.items[0].landed_cost == Decimal("12.00")

    # 2. New purchase bill later raises Product.purchase_cost to Rs.18.00
    prod.purchase_cost = Decimal("18.00")
    db.flush()
    invalidate_drilldown_cache()

    # 3. Analytics drilldown & ProductPerformanceService must still report Rs.80.00 profit
    drill = get_metric_drilldown(
        metric="profit",
        level="product",
        category_id=cat.id,
        customer_id=None,
        period="today",
        db=db,
        current_user=admin,
    )
    prod_row = next(r for r in drill["items"] if r["id"] == prod.id)
    assert prod_row["profit"] == 80.0
    assert prod_row["cost"] == 120.0

    matrix = ProductPerformanceService.get_product_matrix(db, force_refresh=True, period="today")
    mat_row = next(r for r in matrix["items"] if r["product_id"] == prod.id)
    assert mat_row["profit_30d"] == 80.0
    assert mat_row["cost_30d"] == 120.0

    kpis = ReportingService.get_dashboard_kpis(db, force_refresh=True)
    assert float(kpis.overall_profit) >= 80.0
