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

    # Verify stock isolation when sync_stock is omitted/false
    db.refresh(product)
    assert product.current_stock == stock_before


def test_purchase_edit_delete_stock_sync_case_conversion_and_bulk_audit(db):
    from app.models.product_alias import ProductAlias
    from app.models.inventory import StockMovement

    vendor = Customer(
        customer_code="VEND-JUB",
        business_name="Jubilee Enterprises",
        contact_person="Jubilee",
        phone="9848000001",
        address_line1="Rayachoty",
        party_type="SUPPLIER",
    )
    db.add(vendor)
    db.commit()

    product = db.query(Product).first()
    product.current_stock = Decimal("10.00")
    product.base_price = Decimal("350.00")
    db.commit()

    adm_client = _client_as(db, "admin")
    try:
        # 1. Create + Auto-approve + Sync Stock with 2 cases x 4 units_per_pack = +8 pkts at ₹250/pkt
        r = adm_client.post(
            "/api/purchases",
            json={
                "vendor_id": vendor.id,
                "supplier_invoice_no": "JUB-001",
                "invoice_date": "2026-12-14",
                "entry_mode": "DOCUMENT",
                "auto_approve": True,
                "sync_stock": True,
                "update_cost": True,
                "remember_aliases": True,
                "items": [
                    {
                        "product_id": product.id,
                        "raw_description": "JUBILEE FRIES 6MM CASE",
                        "qty": "2",
                        "units_per_pack": "4",
                        "unit": "CASE",
                        "unit_price": "1000.00",
                    }
                ],
            },
        )
        assert r.status_code == 200, r.text
        pur = r.json()
        assert pur["status"] == "APPROVED"
        assert pur["stock_synced"] is True
        assert Decimal(str(pur["items"][0]["units_per_pack"])) == Decimal("4")
        assert Decimal(str(pur["items"][0]["stock_qty"])) == Decimal("8.00")

        db.refresh(product)
        assert product.current_stock == Decimal("18.00")
        assert product.purchase_cost == Decimal("250.00")

        alias = db.query(ProductAlias).filter(ProductAlias.vendor_id == vendor.id).first()
        assert alias is not None
        assert alias.product_id == product.id

        # 2. Edit APPROVED bill qty 2 -> 3 cases (+12 pkts instead of +8 => net stock 10 + 12 = 22)
        r_upd = adm_client.put(
            f"/api/purchases/{pur['id']}",
            json={
                "supplier_invoice_no": "JUB-001",
                "invoice_date": "2026-12-14",
                "entry_mode": "DOCUMENT",
                "keep_existing_attachment": True,
                "items": [
                    {
                        "product_id": product.id,
                        "raw_description": "JUBILEE FRIES 6MM CASE",
                        "qty": "3",
                        "units_per_pack": "4",
                        "unit": "CASE",
                        "unit_price": "1040.00",
                    }
                ],
            },
        )
        assert r_upd.status_code == 200, r_upd.text
        db.refresh(product)
        assert product.current_stock == Decimal("22.00")
        assert product.purchase_cost == Decimal("260.00")

        # 3. Delete APPROVED bill => rolls back stock 22 -> 10 cleanly
        r_del = adm_client.delete(f"/api/purchases/{pur['id']}")
        assert r_del.status_code == 200, r_del.text
        assert r_del.json()["stock_reversed"] is True
        db.refresh(product)
        assert product.current_stock == Decimal("10.00")
        assert db.query(StockMovement).filter(StockMovement.reference_number == pur["purchase_number"]).count() == 0

        # 4. KG-billed item converts kg -> packets cleanly using pack_divisor (62.5 kg / 2.5 kg per pkt = +25 pkts)
        r_kg = adm_client.post(
            "/api/purchases",
            json={
                "vendor_id": vendor.id,
                "entry_mode": "STRUCTURED",
                "supplier_invoice_no": "JE/21953/26-27",
                "invoice_date": "2026-12-14",
                "auto_approve": True,
                "sync_stock": True,
                "update_cost": True,
                "items": [
                    {
                        "product_id": product.id,
                        "raw_description": "AMUL FRENCH FRIES 6MM",
                        "qty": "62.50",
                        "unit": "KG",
                        "pack_divisor": "2.5",
                        "unit_price": "78.09",
                        "tax_rate": "5.00",
                    }
                ],
            },
        )
        assert r_kg.status_code == 200, r_kg.text
        kg_body = r_kg.json()
        assert Decimal(str(kg_body["items"][0]["stock_qty"])) == Decimal("25.00")
        assert Decimal(str(kg_body["items"][0]["pack_divisor"])) == Decimal("2.5")
        db.refresh(product)
        assert product.current_stock == Decimal("35.00")
        assert product.purchase_cost == Decimal("204.99")

        # 4b. 500g (0.5 KG) packet billed in KG divides cleanly (10 KG / 0.5 = +20 pkts)
        r_half = adm_client.post(
            "/api/purchases",
            json={
                "vendor_id": vendor.id,
                "entry_mode": "STRUCTURED",
                "supplier_invoice_no": "JE/HALF-KG",
                "invoice_date": "2026-12-15",
                "auto_approve": True,
                "sync_stock": True,
                "update_cost": True,
                "items": [
                    {
                        "product_id": product.id,
                        "raw_description": "SWEET CORN 1/2 KG",
                        "qty": "10.00",
                        "unit": "KG",
                        "pack_divisor": "0.5",
                        "unit_price": "150.00",
                        "tax_rate": "0.00",
                    }
                ],
            },
        )
        assert r_half.status_code == 200, r_half.text
        half_body = r_half.json()
        assert Decimal(str(half_body["items"][0]["stock_qty"])) == Decimal("20.00")
        db.refresh(product)
        assert product.current_stock == Decimal("55.00")
        assert product.purchase_cost == Decimal("75.00")

        # 4c. Rate-inclusive GST + Freight spread + Round Off exact calculation
        r_incl = adm_client.post(
            "/api/purchases",
            json={
                "vendor_id": vendor.id,
                "entry_mode": "STRUCTURED",
                "supplier_invoice_no": "JE/INCL-FRT",
                "invoice_date": "2026-12-15",
                "freight_charges": "100.00",
                "round_off": "-0.40",
                "spread_freight": True,
                "auto_approve": True,
                "sync_stock": True,
                "update_cost": True,
                "items": [
                    {
                        "product_id": product.id,
                        "raw_description": "DELMONTE PIZZA SAUCE",
                        "qty": "10.00",
                        "unit": "PACKET",
                        "unit_price": "205.00",
                        "tax_rate": "5.00",
                        "rate_includes_gst": True,
                    }
                ],
            },
        )
        assert r_incl.status_code == 200, r_incl.text
        incl_body = r_incl.json()
        assert Decimal(str(incl_body["items"][0]["line_total"])) == Decimal("2050.00")
        assert Decimal(str(incl_body["grand_total"])) == Decimal("2149.60")
        assert Decimal(str(incl_body["round_off"])) == Decimal("-0.40")
        db.refresh(product)
        assert product.purchase_cost == Decimal("215.00")  # (2050 + 100 freight) / 10 pkts

        # 5. Bulk Physical Stock Audit sets real shelf count cleanly in 1 transaction
        r_aud = adm_client.post(
            "/api/inventory/bulk-audit",
            json={
                "items": [{"product_id": product.id, "actual_stock": "14.00"}],
                "reason": "PHYSICAL_COUNT",
                "notes": "Freezer count check",
            },
        )
        assert r_aud.status_code == 200, r_aud.text
        assert r_aud.json()["updated_count"] == 1
        db.refresh(product)
        assert product.current_stock == Decimal("14.00")
    finally:
        app.dependency_overrides.clear()
