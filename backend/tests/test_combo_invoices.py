import uuid
from datetime import date
from decimal import Decimal

from app.api.customers import get_customer_pricing_history
from app.api.invoices import get_invoice_image, get_printable_invoice, group_invoice_items_for_display
from app.models.catalogue import Category, Product
from app.models.customer import Customer
from app.models.user import User
from app.schemas.invoice import InvoiceCreate, InvoiceItemCreate
from app.services.billing_service import BillingService


def _seed_combo_fixture(db):
    uid = uuid.uuid4().hex[:6]
    cat = Category(id=f"cat-{uid}", name=f"ComboCat {uid}", code=f"CMB-{uid}")
    cust = Customer(
        id=f"cust-{uid}",
        customer_code=f"CUST-{uid}",
        business_name=f"Combo Cafe {uid}",
        contact_person="Owner",
        phone=f"988{uid[:7]}",
        address_line1="Main Rd",
        city="Rayachoty",
        state="AP",
        pincode="516269",
    )
    fries = Product(
        id=f"fries-{uid}",
        category_id=cat.id,
        sku=f"FRY-{uid}",
        name="Amul French Fries 6mm",
        brand="Amul",
        packaging_unit="2.5 KG PACKET",
        unit_quantity=Decimal("1.00"),
        base_price=Decimal("285.00"),
        purchase_cost=Decimal("210.00"),
        tax_rate=Decimal("0.00"),
        current_stock=Decimal("20.00"),
        min_stock_alert=Decimal("2.00"),
        is_active=True,
    )
    cheese = Product(
        id=f"cheese-{uid}",
        category_id=cat.id,
        sku=f"CHZ-{uid}",
        name="Mozzarella Diced Cheese",
        brand="Milky Mist",
        packaging_unit="1 KG PACKET",
        unit_quantity=Decimal("1.00"),
        base_price=Decimal("460.00"),
        purchase_cost=Decimal("390.00"),
        tax_rate=Decimal("0.00"),
        current_stock=Decimal("15.00"),
        min_stock_alert=Decimal("2.00"),
        is_active=True,
    )
    tortilla = Product(
        id=f"tort-{uid}",
        category_id=cat.id,
        sku=f"TRT-{uid}",
        name="Signature Tortilla 8.5",
        brand="Signature",
        packaging_unit="1 PACKET",
        unit_quantity=Decimal("1.00"),
        base_price=Decimal("85.00"),
        purchase_cost=Decimal("60.00"),
        tax_rate=Decimal("0.00"),
        current_stock=Decimal("30.00"),
        min_stock_alert=Decimal("2.00"),
        is_active=True,
    )
    admin = db.query(User).filter(User.username == "admin").first()
    assert admin is not None
    db.add_all([cat, cust, fries, cheese, tortilla])
    db.flush()
    return cust, fries, cheese, tortilla, admin


def test_combo_hides_individual_rates_keeps_stock_profit_and_pricing_history(db):
    cust, fries, cheese, tortilla, admin = _seed_combo_fixture(db)

    # First, create a regular invoice so customer has a regular last_price for Fries
    BillingService.create_invoice(
        db,
        InvoiceCreate(
            customer_id=cust.id,
            invoice_date=date(2026, 12, 20),
            items=[
                InvoiceItemCreate(product_id=fries.id, quantity=Decimal("1.00"), unit_price=Decimal("285.00")),
            ],
            auto_issue=True,
        ),
        user_id=admin.id,
    )

    # Next, create a bill with a 2-item combo totaling ₹699.00 (split internally) + 1 regular item (₹85.00)
    # Combo landed cost = 210 + 390 = 600.00 -> combo profit = 99.00
    # Regular tortilla cost = 60.00 -> regular profit = 25.00
    # Total bill = 784.00, Total COGS = 660.00, Total profit = 124.00
    inv = BillingService.create_invoice(
        db,
        InvoiceCreate(
            customer_id=cust.id,
            invoice_date=date(2026, 12, 31),
            items=[
                InvoiceItemCreate(
                    product_id=fries.id,
                    quantity=Decimal("1.00"),
                    unit_price=Decimal("267.44"),
                    combo_group_id="combo-ny-1",
                    combo_label="New Year Cafe Combo",
                    combo_qty=Decimal("1.00"),
                ),
                InvoiceItemCreate(
                    product_id=cheese.id,
                    quantity=Decimal("1.00"),
                    unit_price=Decimal("431.56"),
                    combo_group_id="combo-ny-1",
                    combo_label="New Year Cafe Combo",
                    combo_qty=Decimal("1.00"),
                ),
                InvoiceItemCreate(
                    product_id=tortilla.id,
                    quantity=Decimal("1.00"),
                    unit_price=Decimal("85.00"),
                ),
            ],
            auto_issue=True,
        ),
        user_id=admin.id,
    )

    # Stock deducted for every real SKU (fries had 1 regular + 1 combo = 2 deducted)
    db.refresh(fries)
    db.refresh(cheese)
    db.refresh(tortilla)
    assert fries.current_stock == Decimal("18.00")
    assert cheese.current_stock == Decimal("14.00")
    assert tortilla.current_stock == Decimal("29.00")

    # Admin response preserves exact profit & margin
    resp = BillingService.get_invoice_by_id(db, inv.id)
    assert resp.total_amount == Decimal("784.00")
    assert resp.cogs == Decimal("660.00")
    assert resp.gross_profit == Decimal("124.00")
    assert resp.gross_margin_pct == Decimal("15.8")

    # /print-html shows combo name, ₹699.00, member names — and NEVER leaks split rates
    html_resp = get_printable_invoice(inv.id, db=db)
    html_str = html_resp.body.decode("utf-8")
    assert "New Year Cafe Combo" in html_str
    assert "COMBO" in html_str
    assert "₹699.00" in html_str
    assert "Amul French Fries 6mm" in html_str
    assert "Mozzarella Diced Cheese" in html_str
    assert "267.44" not in html_str
    assert "431.56" not in html_str
    # Normal item still displays its own individual rate
    assert "₹85.00" in html_str

    # /image PNG renders cleanly without error
    img_resp = get_invoice_image(inv.id, db=db)
    assert img_resp.media_type == "image/png"
    assert img_resp.body.startswith(b"\x89PNG")

    # Customer pricing history ignores combo-split prices
    pricing_hist = get_customer_pricing_history(cust.id, db=db, current_user=admin)
    assert pricing_hist[fries.id]["last_price"] == 285.0
    assert cheese.id not in pricing_hist
    assert pricing_hist[tortilla.id]["last_price"] == 85.0


def test_multiple_combos_grouped_independently():
    class _Item:
        def __init__(self, desc, qty, pkg, ltotal, gid=None, label=None, cqty=None):
            self.item_description = desc
            self.quantity = qty
            self.packaging_unit = pkg
            self.line_total = ltotal
            self.combo_group_id = gid
            self.combo_label = label
            self.combo_qty = cqty

    grouped = group_invoice_items_for_display([
        _Item("Fries", 2, "2.5 KG", 400, "c1", "Fries Combo", 2),
        _Item("Sauce", 2, "1 PKT", 200, "c1", "Fries Combo", 2),
        _Item("Oregano", 1, "1 PKT", 90),
        _Item("Momos", 1, "1 PKT", 150, "c2", "Snack Box", 1),
        _Item("Nuggets", 1, "1 PKT", 250, "c2", "Snack Box", 1),
    ])
    assert len(grouped) == 3
    assert grouped[0]["kind"] == "combo" and grouped[0]["total"] == 600.0 and grouped[0]["unit_rate"] == 300.0
    assert grouped[1]["kind"] == "item"
    assert grouped[2]["kind"] == "combo" and grouped[2]["total"] == 400.0 and grouped[2]["combo_label"] == "Snack Box"
