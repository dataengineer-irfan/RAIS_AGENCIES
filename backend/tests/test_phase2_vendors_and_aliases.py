from decimal import Decimal
from fastapi.testclient import TestClient
from app.main import app
from app.api.deps import get_current_user
from app.models.customer import Customer
from app.models.catalogue import Product
from app.models.user import User


def _admin_client(db):
    admin = db.query(User).filter(User.username == "admin").first()
    app.dependency_overrides[get_current_user] = lambda: admin
    return TestClient(app)


def test_create_supplier_and_dual_role_party(db):
    client = _admin_client(db)
    try:
        r1 = client.post(
            "/api/vendors",
            json={
                "business_name": "Jubilee Foods",
                "contact_person": "Ramesh",
                "phone": "9876543210",
                "party_type": "SUPPLIER",
                "payment_terms": "Net 7 Days",
            },
        )
        assert r1.status_code == 200
        v1 = r1.json()
        assert v1["party_type"] == "SUPPLIER"
        assert v1["customer_code"].startswith("VEND-")

        r2 = client.post(
            "/api/vendors",
            json={
                "business_name": "City Agencies",
                "contact_person": "Ashraf",
                "phone": "9959914176",
                "party_type": "BOTH",
                "opening_payable_balance": "2500.00",
            },
        )
        assert r2.status_code == 200
        v2 = r2.json()
        assert v2["party_type"] == "BOTH"
        assert Decimal(str(v2["opening_payable_balance"])) == Decimal("2500.00")

        r_list = client.get("/api/vendors?party_type=SUPPLIER")
        assert r_list.status_code == 200
        names = [x["business_name"] for x in r_list.json()]
        assert "Jubilee Foods" in names
        assert "City Agencies" in names
    finally:
        app.dependency_overrides.clear()


def test_product_alias_mapping(db):
    client = _admin_client(db)
    try:
        vendor = Customer(
            customer_code="VEND-TEST1",
            business_name="Hyperpure",
            contact_person="Ops",
            phone="9000011111",
            address_line1="Rayachoty",
            party_type="SUPPLIER",
        )
        product = db.query(Product).first()
        db.add(vendor)
        db.commit()

        r = client.post(
            "/api/vendors/aliases",
            json={
                "vendor_id": vendor.id,
                "product_id": product.id,
                "raw_name": "Diced Mozzarella Cheese 1000 GM",
                "pack_size": "1 KG",
                "unit": "PACKET",
                "confirmed_by_admin": True,
            },
        )
        assert r.status_code == 200
        body = r.json()
        assert body["raw_name"] == "Diced Mozzarella Cheese 1000 GM"
        assert body["confirmed_by_admin"] is True

        r_get = client.get(f"/api/vendors/aliases?vendor_id={vendor.id}")
        assert r_get.status_code == 200
        assert len(r_get.json()) == 1
    finally:
        app.dependency_overrides.clear()
