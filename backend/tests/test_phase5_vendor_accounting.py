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

        # Unified party ledger includes purchase, sale, contra, return, payment
        ledger = adm.get(f"/api/vendor-accounting/party/{party.id}/ledger").json()
        types = {e["type"] for e in ledger["entries"]}
        assert {"PURCHASE", "SALE_INVOICE", "CONTRA", "PURCHASE_RETURN", "VENDOR_PAYMENT"}.issubset(types)

        # Attachment upload & lazy fetch (list hides attachment_data)
        p_att = adm.post(
            "/api/purchases",
            json={
                "vendor_id": party.id,
                "invoice_date": "2026-12-14",
                "entry_mode": "DOCUMENT",
                "attachment_name": "bill.jpg",
                "attachment_mime": "image/jpeg",
                "attachment_data": "data:image/jpeg;base64,/9j/4AAQ",
                "items": [{"raw_description": "Test", "qty": "1", "unit_price": "100.00"}],
            },
        ).json()
        assert p_att["has_attachment"] is True
        att = adm.get(f"/api/purchases/{p_att['id']}/attachment").json()
        assert att["attachment_name"] == "bill.jpg"
        assert att["attachment_data"].startswith("data:image/jpeg")

        # Price overview endpoint works cleanly
        ov = adm.get("/api/price-intelligence/overview")
        assert ov.status_code == 200

        # Auto-approve vendor payment immediately updates payable + DELETE reverses duplicate cleanly
        vp_auto = adm.post(
            "/api/vendor-accounting/payments",
            json={"vendor_id": party.id, "payment_date": "2026-12-15", "amount": "1000.00", "payment_mode": "UPI", "auto_approve": True},
        )
        assert vp_auto.status_code == 200, vp_auto.text
        assert vp_auto.json()["status"] == "APPROVED"
        pos4 = adm.get(f"/api/vendor-accounting/party/{party.id}/position").json()
        assert pos4["payable_by_rais"] == 4000.0

        del_vp = adm.delete(f"/api/vendor-accounting/payments/{vp_auto.json()['id']}")
        assert del_vp.status_code == 200
        pos5 = adm.get(f"/api/vendor-accounting/party/{party.id}/position").json()
        assert pos5["payable_by_rais"] == 5000.0

        # Edit existing approved vendor payment (PUT) updates payable cleanly
        edit_vp = adm.put(
            f"/api/vendor-accounting/payments/{vp['id']}",
            json={"amount": "2000.00", "payment_mode": "BANK", "reference_number": "UTR-EDIT-99"},
        )
        assert edit_vp.status_code == 200, edit_vp.text
        pos6 = adm.get(f"/api/vendor-accounting/party/{party.id}/position").json()
        assert pos6["payable_by_rais"] == 4500.0

        # Ledger includes chronological running_payable and supports date filtering
        ledger_full = adm.get(f"/api/vendor-accounting/party/{party.id}/ledger").json()
        assert ledger_full["entries"][0].get("running_payable") is not None
        assert ledger_full["entries"][0]["running_payable"] == 4500.0
        ledger_filtered = adm.get(f"/api/vendor-accounting/party/{party.id}/ledger?start_date=2026-12-14&end_date=2026-12-14").json()
        assert all(e["date"] == "2026-12-14" for e in ledger_filtered["entries"])

        # Vendor list enriches live balances and overdue counts
        v_list = adm.get("/api/vendors?party_type=SUPPLIER").json()
        ca_row = next((x for x in v_list if x["id"] == party.id), None)
        assert ca_row is not None
        assert float(ca_row["payable_by_rais"]) == 4500.0
        assert "overdue_bills_count" in ca_row

        # GST purchase register summarizes approved bills for CA export
        gst_reg = adm.get("/api/vendor-accounting/gst-register?month=2026-12").json()
        assert gst_reg["summary"]["total_bills"] >= 1
        assert gst_reg["summary"]["total_taxable"] >= 10000.0
    finally:
        app.dependency_overrides.clear()
