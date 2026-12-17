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


def test_vendor_creation_links_existing_customer_and_filters_suppliers(db):
    from datetime import date
    from app.models.invoice import Invoice, InvoiceItem

    client = _admin_client(db)
    try:
        # 1. Existing Customer with historical invoice & rate
        cust = Customer(
            customer_code="CUST-9001",
            business_name="Citi Agencies LinkTest",
            contact_person="Asraf",
            phone="9959914176",
            address_line1="Rayachoty",
            party_type="CUSTOMER",
        )
        product = db.query(Product).first()
        db.add(cust)
        db.commit()

        inv = Invoice(
            invoice_number="INV-CITI-001",
            customer_id=cust.id,
            invoice_date=date(2026, 12, 10),
            due_date=date(2026, 12, 10),
            subtotal=Decimal("245.00"),
            total_amount=Decimal("245.00"),
            paid_amount=Decimal("245.00"),
            outstanding_amount=Decimal("0.00"),
            status="PAID",
        )
        db.add(inv)
        db.flush()
        db.add(
            InvoiceItem(
                invoice_id=inv.id,
                product_id=product.id,
                item_description=product.name,
                packaging_unit=product.packaging_unit or "PKT",
                quantity=Decimal("1.00"),
                unit_price=Decimal("245.00"),
                line_total=Decimal("245.00"),
            )
        )
        db.commit()

        # 2. Onboarding same party via /api/vendors links existing CUST- record instead of duplicating
        r_vend = client.post(
            "/api/vendors",
            json={
                "business_name": "  citi   agencies  linktest ",
                "contact_person": "Asraf",
                "phone": "9959914176",
                "party_type": "SUPPLIER",
                "opening_payable_balance": "500.00",
            },
        )
        assert r_vend.status_code == 200
        v = r_vend.json()
        assert v["id"] == cust.id
        assert v["customer_code"] == "CUST-9001"
        assert v["party_type"] == "BOTH"

        # 3. Pure SUPPLIER-only vendor is hidden from /api/customers billing list
        sup = client.post(
            "/api/vendors",
            json={
                "business_name": "Pure Supplier Co",
                "contact_person": "Ravi",
                "phone": "9111122222",
                "party_type": "SUPPLIER",
            },
        ).json()
        assert sup["party_type"] == "SUPPLIER"

        cust_list = client.get("/api/customers?limit=500").json()
        cust_ids = {c["id"] for c in cust_list}
        assert cust.id in cust_ids
        assert sup["id"] not in cust_ids

        # 4. Pricing history remains intact on the single unified record
        hist = client.get(f"/api/customers/{cust.id}/pricing-history").json()
        assert product.id in hist
        assert hist[product.id]["last_price"] == 245.0
    finally:
        app.dependency_overrides.clear()


def test_consolidate_duplicate_customer_and_vendor_rows(db):
    from datetime import date
    from app.models.invoice import Invoice, InvoiceItem
    from app.models.purchase import Purchase
    from app.services.customer_service import CustomerService

    product = db.query(Product).first()
    cust = Customer(
        customer_code="CUST-8801",
        business_name="Citi Agencies ConsolidateTest",
        contact_person="Asraf",
        phone="9959914176",
        address_line1="Rayachoty",
        party_type="CUSTOMER",
    )
    dup_vend = Customer(
        customer_code="VEND-3DBFC1",
        business_name="Citi Agencies ConsolidateTest",
        contact_person="Asraf",
        phone="9959914176",
        address_line1="Rayachoty",
        party_type="SUPPLIER",
        opening_payable_balance=Decimal("1200.00"),
    )
    db.add_all([cust, dup_vend])
    db.commit()

    inv = Invoice(
        invoice_number="INV-CITI-002",
        customer_id=cust.id,
        invoice_date=date(2026, 12, 11),
        due_date=date(2026, 12, 11),
        subtotal=Decimal("160.00"),
        total_amount=Decimal("160.00"),
        paid_amount=Decimal("0.00"),
        outstanding_amount=Decimal("160.00"),
        status="ISSUED",
    )
    db.add(inv)
    db.flush()
    db.add(
        InvoiceItem(
            invoice_id=inv.id,
            product_id=product.id,
            item_description=product.name,
            packaging_unit=product.packaging_unit or "PKT",
            quantity=Decimal("1.00"),
            unit_price=Decimal("160.00"),
            line_total=Decimal("160.00"),
        )
    )
    pur = Purchase(
        purchase_number="PUR-CITI-001",
        vendor_id=dup_vend.id,
        invoice_date=date(2026, 12, 12),
        subtotal=Decimal("1000.00"),
        grand_total=Decimal("1000.00"),
        status="APPROVED",
    )
    db.add(pur)
    db.commit()

    merged_count = CustomerService.consolidate_duplicate_parties(db)
    assert merged_count == 1
    assert db.query(Customer).filter(Customer.id == dup_vend.id).first() is None

    unified = db.query(Customer).filter(Customer.id == cust.id).first()
    assert unified is not None
    assert unified.party_type == "BOTH"
    assert unified.opening_payable_balance == Decimal("1200.00")
    db.refresh(pur)
    assert pur.vendor_id == cust.id

    client = _admin_client(db)
    try:
        hist = client.get(f"/api/customers/{cust.id}/pricing-history").json()
        assert product.id in hist
        assert hist[product.id]["last_price"] == 160.0
    finally:
        app.dependency_overrides.clear()
