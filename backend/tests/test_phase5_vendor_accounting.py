from datetime import date
from decimal import Decimal
from fastapi.testclient import TestClient
from app.main import app
from app.api.deps import get_current_user
from app.models.customer import Customer
from app.models.invoice import Invoice
from app.models.user import User


def _admin_client(db):
    u = db.query(User).filter(User.username == "admin").first()
    app.dependency_overrides[get_current_user] = lambda: u
    return TestClient(app)


def test_dual_role_contra_partial_full_and_return(db):
    party = Customer(
        customer_code="VEND-CA1",
        business_name="City Agencies Dual",
        contact_person="Ashraf",
        phone="9959914176",
        address_line1="Rayachoty",
        party_type="BOTH",
    )
    db.add(party)
    db.commit()

    # Existing sales invoice to City Agencies: ₹3,000 outstanding
    inv = Invoice(
        invoice_number="INV-TEST-CA1",
        customer_id=party.id,
        invoice_date=date(2026, 12, 13),
        due_date=date(2026, 12, 28),
        subtotal=Decimal("3000.00"),
        total_amount=Decimal("3000.00"),
        paid_amount=Decimal("0.00"),
        outstanding_amount=Decimal("3000.00"),
        status="ISSUED",
    )
    db.add(inv)
    db.commit()

    adm = _admin_client(db)
    try:
        # Purchase from City Agencies: ₹10,000 approved
        p = adm.post(
            "/api/purchases",
            json={
                "vendor_id": party.id,
                "invoice_date": "2026-12-13",
                "items": [{"raw_description": "Extra Hot & Spicy", "qty": "10", "unit_price": "1000.00"}],
            },
        ).json()
        adm.post(f"/api/purchases/{p['id']}/submit")
        adm.post(f"/api/purchases/{p['id']}/approve")

        # Net position: Payable 10000, Receivable 3000 -> Net -7000
        pos1 = adm.get(f"/api/vendor-accounting/party/{party.id}/position").json()
        assert pos1["payable_by_rais"] == 10000.0
        assert pos1["receivable_by_rais"] == 3000.0
        assert pos1["net_position"] == -7000.0

        # Approved Contra ₹3,000 -> Payable 7000, Receivable 0
        c = adm.post(
            "/api/vendor-accounting/contra",
            json={"party_id": party.id, "settlement_date": "2026-12-13", "amount": "3000.00"},
        ).json()
        adm.post(f"/api/vendor-accounting/contra/{c['id']}/approve")

        pos2 = adm.get(f"/api/vendor-accounting/party/{party.id}/position").json()
        assert pos2["payable_by_rais"] == 7000.0
        assert pos2["receivable_by_rais"] == 0.0

        # Purchase Return ₹500 -> Payable 6500
        pr = adm.post(
            "/api/vendor-accounting/returns",
            json={"purchase_id": p["id"], "vendor_id": party.id, "return_date": "2026-12-13", "reason": "DAMAGED", "amount": "500.00"},
        ).json()
        adm.post(f"/api/vendor-accounting/returns/{pr['id']}/approve")

        # Partial payment ₹1,500 -> Payable 5000
        vp = adm.post(
            "/api/vendor-accounting/payments",
            json={"vendor_id": party.id, "payment_date": "2026-12-13", "amount": "1500.00", "payment_mode": "UPI"},
        ).json()
        adm.post(f"/api/vendor-accounting/payments/{vp['id']}/approve")

        pos3 = adm.get(f"/api/vendor-accounting/party/{party.id}/position").json()
        assert pos3["payable_by_rais"] == 5000.0
    finally:
        app.dependency_overrides.clear()
