import uuid
from decimal import Decimal
from datetime import date

from app.models.customer import Customer
from app.models.invoice import Invoice
from app.models.user import User
from app.domain.enums import InvoiceStatus
from app.api.customers import list_walkin_buyers
from app.services.customer_service import CustomerService
from app.services.billing_service import BillingService


def _seed_walkin_buckets(db):
    uid = uuid.uuid4().hex[:6]
    admin = db.query(User).filter(User.username == "admin").first()
    cash_cust = Customer(
        id=f"c-cash-{uid}",
        customer_code=f"CUST-CASH-{uid}",
        business_name="Cash account",
        contact_person="Cash",
        phone="9347453135",
        address_line1="Counter",
        city="Rayachoty",
        pincode="516269",
    )
    credit_cust = Customer(
        id=f"c-cred-{uid}",
        customer_code=f"CUST-CRED-{uid}",
        business_name="CASH Account - Credit",
        contact_person="CASH CREDIT",
        phone="9347453135",
        address_line1="Counter",
        city="Rayachoty",
        pincode="516269",
    )
    db.add_all([cash_cust, credit_cust])
    db.flush()
    return admin, cash_cust, credit_cust, uid


def test_cross_bucket_walkin_directory_merges_cash_and_credit_dues(db):
    admin, cash_cust, credit_cust, uid = _seed_walkin_buckets(db)

    # Bill 1: Cash buyer "Raju" with phone 9876543210
    inv1 = Invoice(
        id=f"inv1-{uid}",
        invoice_number=f"INV-W1-{uid}",
        customer_id=cash_cust.id,
        status=InvoiceStatus.PAID.value,
        invoice_date=date(2026, 12, 18),
        due_date=date(2026, 12, 18),
        subtotal=Decimal("500.00"),
        total_amount=Decimal("500.00"),
        paid_amount=Decimal("500.00"),
        outstanding_amount=Decimal("0.00"),
        walkin_name="Raju",
        walkin_phone="9876543210",
        walkin_address="Sundupalli Rd",
    )
    # Bill 2: Same buyer "Raju" returns on CASH Account - Credit and takes credit Rs.350
    inv2 = Invoice(
        id=f"inv2-{uid}",
        invoice_number=f"INV-W2-{uid}",
        customer_id=credit_cust.id,
        status=InvoiceStatus.ISSUED.value,
        invoice_date=date(2026, 12, 20),
        due_date=date(2026, 12, 20),
        subtotal=Decimal("350.00"),
        total_amount=Decimal("350.00"),
        paid_amount=Decimal("0.00"),
        outstanding_amount=Decimal("350.00"),
        walkin_name="Raju",
        walkin_phone="9876543210",
    )
    # Bill 3: Another party on CASH Account - Credit ("Moti Studio" via legacy notes field)
    inv3 = Invoice(
        id=f"inv3-{uid}",
        invoice_number=f"INV-W3-{uid}",
        customer_id=credit_cust.id,
        status=InvoiceStatus.ISSUED.value,
        invoice_date=date(2026, 12, 19),
        due_date=date(2026, 12, 19),
        subtotal=Decimal("360.00"),
        total_amount=Decimal("360.00"),
        paid_amount=Decimal("0.00"),
        outstanding_amount=Decimal("360.00"),
        notes="Moti Studio",
    )
    db.add_all([inv1, inv2, inv3])
    db.flush()

    # Querying from CASH Account - Credit sees Raju (across Cash+Credit) AND Moti Studio
    buyers_cred = list_walkin_buyers(
        customer_id=credit_cust.id,
        include_shared=True,
        db=db,
        current_user=admin,
    )
    raju = next((b for b in buyers_cred if b["phone"] == "9876543210"), None)
    moti = next((b for b in buyers_cred if b["name"] == "Moti Studio"), None)
    assert raju is not None
    assert raju["visits"] == 2
    assert raju["total_spent"] == 850.0
    assert raju["credit_due"] == 350.0
    assert raju["open_credit_count"] == 1
    assert raju["last_credit_invoice"] == f"INV-W2-{uid}"
    assert raju["address"] == "Sundupalli Rd"
    assert set(raju["account_modes"]) == {"CASH", "CREDIT"}

    assert moti is not None
    assert moti["credit_due"] == 360.0

    # Isolated balance on Raju vs Moti Studio must NOT bleed across parties
    inv2_resp = BillingService.get_invoice_by_id(db, inv2.id)
    inv3_resp = BillingService.get_invoice_by_id(db, inv3.id)
    assert inv2_resp.customer_outstanding_balance == Decimal("350.00")
    assert inv3_resp.customer_outstanding_balance == Decimal("360.00")
    assert CustomerService.get_isolated_credit_invoice_balance(db, inv2) == Decimal("350.00")
    assert CustomerService.get_isolated_credit_invoice_balance(db, inv3) == Decimal("360.00")
