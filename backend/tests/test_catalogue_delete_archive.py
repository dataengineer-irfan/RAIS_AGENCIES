from datetime import date
from decimal import Decimal
from fastapi.testclient import TestClient
from app.main import app
from app.api.deps import get_current_user
from app.models.catalogue import Category, Product
from app.models.customer import Customer
from app.models.invoice import Invoice, InvoiceItem
from app.models.user import User


def _client_as(db, username: str) -> TestClient:
    user = db.query(User).filter(User.username == username).first()
    app.dependency_overrides[get_current_user] = lambda: user
    return TestClient(app)


def test_delete_unused_sku_hard_deletes(db):
    cat = db.query(Category).first()
    unused = Product(
        category_id=cat.id,
        sku="RAIS-DEL-TEST1",
        name="Unused Temp SKU",
        brand="TestBrand",
        packaging_unit="1 PACKET",
        base_price=Decimal("100.00"),
        current_stock=Decimal("0.00"),
        is_active=True,
    )
    db.add(unused)
    db.commit()
    prod_id = unused.id

    client = _client_as(db, "admin")
    try:
        res = client.delete(f"/api/catalogue/products/{prod_id}")
        assert res.status_code == 200
        body = res.json()
        assert body["action"] == "deleted"
        assert db.query(Product).filter(Product.id == prod_id).first() is None
    finally:
        app.dependency_overrides.clear()


def test_delete_used_sku_archives_and_can_restore(db):
    cat = db.query(Category).first()
    cust = db.query(Customer).first()
    if not cust:
        cust = Customer(
            customer_code="CUST-ARC-1",
            business_name="Archive Test Cafe",
            contact_person="Owner",
            phone="9000090000",
            address_line1="Rayachoty",
        )
        db.add(cust)
        db.flush()
    used = Product(
        category_id=cat.id,
        sku="RAIS-ARC-TEST1",
        name="Used Historical SKU",
        brand="TestBrand",
        packaging_unit="1 PACKET",
        base_price=Decimal("150.00"),
        current_stock=Decimal("10.00"),
        is_active=True,
    )
    db.add(used)
    db.flush()

    inv = Invoice(
        invoice_number="INV-ARC-001",
        customer_id=cust.id,
        invoice_date=date(2026, 12, 16),
        due_date=date(2026, 12, 16),
        subtotal=Decimal("150.00"),
        total_amount=Decimal("150.00"),
        paid_amount=Decimal("150.00"),
        outstanding_amount=Decimal("0.00"),
        status="PAID",
    )
    db.add(inv)
    db.flush()
    db.add(
        InvoiceItem(
            invoice_id=inv.id,
            product_id=used.id,
            item_description=used.name,
            packaging_unit="1 PACKET",
            quantity=Decimal("1.00"),
            unit_price=Decimal("150.00"),
            line_total=Decimal("150.00"),
        )
    )
    db.commit()
    prod_id = used.id

    client = _client_as(db, "admin")
    try:
        res = client.delete(f"/api/catalogue/products/{prod_id}")
        assert res.status_code == 200
        body = res.json()
        assert body["action"] == "archived"

        active_ids = {p["id"] for p in client.get("/api/catalogue/products?limit=500&active_only=true").json()}
        all_ids = {p["id"] for p in client.get("/api/catalogue/products?limit=500&active_only=false").json()}
        assert prod_id not in active_ids
        assert prod_id in all_ids

        # Restore via PUT
        r_restore = client.put(f"/api/catalogue/products/{prod_id}", json={"is_active": True})
        assert r_restore.status_code == 200
        assert r_restore.json()["is_active"] is True
    finally:
        app.dependency_overrides.clear()


def test_operator_cannot_delete_sku(db):
    prod = db.query(Product).first()
    client = _client_as(db, "operator")
    try:
        res = client.delete(f"/api/catalogue/products/{prod.id}")
        assert res.status_code == 403
    finally:
        app.dependency_overrides.clear()
