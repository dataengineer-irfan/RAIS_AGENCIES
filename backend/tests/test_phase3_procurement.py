from decimal import Decimal
from fastapi.testclient import TestClient
from app.main import app
from app.api.deps import get_current_user
from app.models.customer import Customer
from app.models.catalogue import Product
from app.models.user import User


def _client_as(db, username: str):
    u = db.query(User).filter(User.username == username).first()
    app.dependency_overrides[get_current_user] = lambda: u
    return TestClient(app)


def test_structured_and_quick_purchase_hitl_and_stock_isolation(db):
    vendor = Customer(
        customer_code="VEND-PROC1",
        business_name="City Agencies",
        contact_person="Ashraf",
        phone="9959914176",
        address_line1="Rayachoty",
        party_type="BOTH",
    )
    db.add(vendor)
    db.commit()

    product = db.query(Product).first()
    stock_before = product.current_stock

    # Operator creates a QUICK purchase (DRAFT)
    op_client = _client_as(db, "operator")
    try:
        r = op_client.post(
            "/api/purchases",
            json={
                "vendor_id": vendor.id,
                "invoice_date": "2026-12-13",
                "entry_mode": "QUICK",
                "items": [
                    {
                        "product_id": product.id,
                        "raw_description": product.name,
                        "qty": "5",
                        "unit": "PACKET",
                        "unit_price": "200.00",
                    }
                ],
            },
        )
        assert r.status_code == 200
        pur = r.json()
        assert pur["status"] == "DRAFT"
        assert Decimal(str(pur["grand_total"])) == Decimal("1000.00")

        # Submit for review
        r_sub = op_client.post(f"/api/purchases/{pur['id']}/submit")
        assert r_sub.status_code == 200
        assert r_sub.json()["status"] == "SUBMITTED"

        # Operator cannot approve
        r_forbid = op_client.post(f"/api/purchases/{pur['id']}/approve")
        assert r_forbid.status_code == 403
    finally:
        app.dependency_overrides.clear()

    # Admin approves
    adm_client = _client_as(db, "admin")
    try:
        r_app = adm_client.post(f"/api/purchases/{pur['id']}/approve")
        assert r_app.status_code == 200
        assert r_app.json()["status"] == "APPROVED"
    finally:
        app.dependency_overrides.clear()

    # Verify stock isolation
    db.refresh(product)
    assert product.current_stock == stock_before
