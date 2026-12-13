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


def test_price_anomaly_and_pending_isolation(db):
    v1 = Customer(
        customer_code="VEND-PI1",
        business_name="Supplier A",
        contact_person="A",
        phone="9111111111",
        address_line1="Rayachoty",
        party_type="SUPPLIER",
    )
    v2 = Customer(
        customer_code="VEND-PI2",
        business_name="Supplier B",
        contact_person="B",
        phone="9222222222",
        address_line1="Rayachoty",
        party_type="SUPPLIER",
    )
    db.add_all([v1, v2])
    db.commit()

    product = db.query(Product).offset(1).first()
    adm = _client_as(db, "admin")
    try:
        # 1. Approved purchase at ₹380
        p1 = adm.post(
            "/api/purchases",
            json={
                "vendor_id": v1.id,
                "invoice_date": "2026-12-10",
                "items": [{"product_id": product.id, "raw_description": product.name, "qty": "10", "unit_price": "380.00"}],
            },
        ).json()
        adm.post(f"/api/purchases/{p1['id']}/submit")
        adm.post(f"/api/purchases/{p1['id']}/approve")

        # 2. Pending purchase at ₹425 -> must flag anomaly, must NOT update official history yet
        p2 = adm.post(
            "/api/purchases",
            json={
                "vendor_id": v2.id,
                "invoice_date": "2026-12-13",
                "items": [{"product_id": product.id, "raw_description": product.name, "qty": "5", "unit_price": "425.00", "override_reason": "Urgent stock"}],
            },
        ).json()
        assert p2["items"][0]["price_anomaly_flag"] is True

        intel_before = adm.get(f"/api/price-intelligence/product/{product.id}").json()
        assert intel_before["latest_rate"] == 380.0
        assert intel_before["history_count"] == 1

        # 3. Approve p2 -> now history updates & supplier comparison shows both
        adm.post(f"/api/purchases/{p2['id']}/submit")
        adm.post(f"/api/purchases/{p2['id']}/approve")

        intel_after = adm.get(f"/api/price-intelligence/product/{product.id}").json()
        assert intel_after["latest_rate"] == 425.0
        assert intel_after["lowest_rate"] == 380.0
        assert intel_after["highest_rate"] == 425.0
        assert len(intel_after["supplier_comparison"]) == 2
    finally:
        app.dependency_overrides.clear()
