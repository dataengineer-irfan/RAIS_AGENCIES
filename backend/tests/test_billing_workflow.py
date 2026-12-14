import pytest
from decimal import Decimal
from datetime import date
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from app.core.database import Base
from app.models.user import User
from app.models.customer import Customer
from app.models.catalogue import Category, Product
from app.models.invoice import Invoice
from app.domain.enums import UserRole, InvoiceStatus
from app.services.billing_service import BillingService
from app.services.payment_service import PaymentService
from app.schemas.invoice import InvoiceCreate, InvoiceItemCreate
from app.schemas.payment import PaymentCreate, PaymentAllocationCreate
from app.core.exceptions import InvalidFinancialOperationException

@pytest.fixture
def test_db():
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(bind=engine)
    Session = sessionmaker(bind=engine)
    db = Session()

    # Seed minimal entities
    cat = Category(code="VEG", name="Veg", display_order=1)
    db.add(cat)
    db.flush()

    prod = Product(
        sku="TEST-FRIES",
        category_id=cat.id,
        name="Test French Fries",
        brand="Hup Hup",
        packaging_unit="2.5 KG",
        base_price=Decimal("300.00"),
        tax_rate=Decimal("5.00"),
        current_stock=Decimal("100.00")
    )
    db.add(prod)

    cust = Customer(
        customer_code="CUST-0001",
        business_name="Test Burger Joint",
        contact_person="Ravi",
        phone="9999999999",
        address_line1="Rayachoty",
        credit_limit=Decimal("10000.00")
    )
    db.add(cust)
    db.commit()

    yield db
    db.close()

def test_full_invoice_and_payment_lifecycle(test_db):
    cust = test_db.query(Customer).first()
    prod = test_db.query(Product).first()

    # 1. Create Invoice for 2 packs (2 * 300 = 600.00 wholesale flat)
    inv_data = InvoiceCreate(
        customer_id=cust.id,
        auto_issue=True,
        items=[InvoiceItemCreate(product_id=prod.id, quantity=Decimal("2.00"))]
    )
    inv = BillingService.create_invoice(test_db, inv_data)
    assert inv.status == InvoiceStatus.ISSUED.value
    assert inv.total_amount == Decimal("600.00")
    assert inv.outstanding_amount == Decimal("600.00")
    assert inv.paid_amount == Decimal("0.00")

    # 2. Record partial payment of Rs.300
    pay_data = PaymentCreate(
        customer_id=cust.id,
        amount=Decimal("300.00"),
        payment_method="UPI",
        allocations=[PaymentAllocationCreate(invoice_id=inv.id, amount=Decimal("300.00"))]
    )
    pay = PaymentService.record_payment(test_db, pay_data)
    
    test_db.refresh(inv)
    assert inv.status == InvoiceStatus.PARTIALLY_PAID.value
    assert inv.paid_amount == Decimal("300.00")
    assert inv.outstanding_amount == Decimal("300.00")
    assert pay.unallocated_amount == Decimal("0.00")

    # 3. Prevent over-allocation
    with pytest.raises(InvalidFinancialOperationException):
        PaymentService.allocate_payment(test_db, pay.id, inv.id, Decimal("500.00"))

    # 4. Settle remainder with second payment of Rs.300
    pay2_data = PaymentCreate(
        customer_id=cust.id,
        amount=Decimal("300.00"),
        payment_method="CASH",
        allocations=[PaymentAllocationCreate(invoice_id=inv.id, amount=Decimal("300.00"))]
    )
    pay2 = PaymentService.record_payment(test_db, pay2_data)

    test_db.refresh(inv)
    assert inv.status == InvoiceStatus.PAID.value
    assert inv.paid_amount == Decimal("600.00")
    assert inv.outstanding_amount == Decimal("0.00")


def test_invoice_insufficient_stock_rejection(test_db):
    cust = test_db.query(Customer).first()
    prod = test_db.query(Product).first()
    initial_stock = prod.current_stock

    inv_data = InvoiceCreate(
        customer_id=cust.id,
        items=[InvoiceItemCreate(product_id=prod.id, quantity=Decimal("150.00"), unit_price=Decimal("300.00"))],
        auto_issue=True
    )

    with pytest.raises(InvalidFinancialOperationException) as exc_info:
        BillingService.create_invoice(test_db, inv_data)

    assert "Insufficient stock" in str(exc_info.value)
    test_db.refresh(prod)
    assert prod.current_stock == initial_stock


def test_order_insufficient_stock_rejection(test_db):
    from app.services.order_service import OrderService
    from app.schemas.order import OrderCreate, OrderItemCreate

    cust = test_db.query(Customer).first()
    prod = test_db.query(Product).first()
    initial_stock = prod.current_stock

    order_data = OrderCreate(
        customer_id=cust.id,
        items=[OrderItemCreate(product_id=prod.id, quantity=Decimal("150.00"), unit_price=Decimal("300.00"))]
    )

    with pytest.raises(InvalidFinancialOperationException) as exc_info:
        OrderService.create_order(test_db, order_data)

    assert "Insufficient stock" in str(exc_info.value)
    test_db.refresh(prod)
    assert prod.current_stock == initial_stock


def test_order_creation_and_stock_deduction(test_db):
    from app.services.order_service import OrderService
    from app.schemas.order import OrderCreate, OrderItemCreate
    from app.models.inventory import StockMovement

    cust = test_db.query(Customer).first()
    prod = test_db.query(Product).first()
    initial_stock = prod.current_stock

    order_data = OrderCreate(
        customer_id=cust.id,
        items=[OrderItemCreate(product_id=prod.id, quantity=Decimal("20.00"), unit_price=Decimal("300.00"))]
    )

    order = OrderService.create_order(test_db, order_data)
    test_db.commit()

    test_db.refresh(prod)
    assert prod.current_stock == initial_stock - Decimal("20.00")

    movement = test_db.query(StockMovement).filter(
        StockMovement.product_id == prod.id,
        StockMovement.movement_type == "ORDER_DEDUCTION"
    ).first()
    assert movement is not None
    assert movement.quantity_change == Decimal("-20.00")
    assert movement.new_stock == initial_stock - Decimal("20.00")


def test_cash_account_invoice_auto_settlement(test_db):
    """
    Validates that counter cash sales under 'Cash account' (or CUST-0044) are automatically
    and atomically settled as PAID with 0 outstanding balance upon creation.
    """
    prod = test_db.query(Product).first()

    cash_cust = Customer(
        customer_code="CUST-0044",
        business_name="Cash account",
        contact_person="Counter Walk-in",
        phone="9999999990",
        address_line1="Rayachoty Counter"
    )
    test_db.add(cash_cust)
    test_db.commit()

    inv_data = InvoiceCreate(
        customer_id=cash_cust.id,
        auto_issue=True,
        payment_terms="Cash on Delivery / Immediate Settlement",
        items=[InvoiceItemCreate(product_id=prod.id, quantity=Decimal("3.00"))]
    )

    inv = BillingService.create_invoice(test_db, inv_data)

    assert inv.status == InvoiceStatus.PAID.value
    assert inv.total_amount == Decimal("900.00")
    assert inv.paid_amount == Decimal("900.00")
    assert inv.outstanding_amount == Decimal("0.00")

    # Verify payment record was automatically created and linked
    from app.models.payment import Payment, PaymentAllocation
    pmt = test_db.query(Payment).filter(Payment.customer_id == cash_cust.id).first()
    assert pmt is not None
    assert pmt.amount == Decimal("900.00")
    assert pmt.allocated_amount == Decimal("900.00")
    assert pmt.unallocated_amount == Decimal("0.00")
    assert pmt.payment_method == "CASH"

    alloc = test_db.query(PaymentAllocation).filter(PaymentAllocation.invoice_id == inv.id).first()
    assert alloc is not None
    assert alloc.allocated_amount == Decimal("900.00")


def test_mark_as_paid_invoice_auto_settlement(test_db):
    """
    Validates that any customer bill created with mark_as_paid=True is atomically settled as PAID.
    """
    cust = test_db.query(Customer).filter(Customer.customer_code == "CUST-0001").first()
    prod = test_db.query(Product).first()

    inv_data = InvoiceCreate(
        customer_id=cust.id,
        auto_issue=True,
        mark_as_paid=True,
        payment_terms="Immediate UPI / Online Settlement",
        items=[InvoiceItemCreate(product_id=prod.id, quantity=Decimal("1.00"))]
    )

    inv = BillingService.create_invoice(test_db, inv_data)

    assert inv.status == InvoiceStatus.PAID.value
    assert inv.total_amount == Decimal("300.00")
    assert inv.paid_amount == Decimal("300.00")
    assert inv.outstanding_amount == Decimal("0.00")

    from app.models.payment import Payment
    pmt = test_db.query(Payment).filter(Payment.customer_id == cust.id).order_by(Payment.created_at.desc()).first()
    assert pmt is not None
    assert pmt.amount == Decimal("300.00")
    assert pmt.payment_method == "UPI"


def test_cash_credit_account_stays_unpaid_unless_settled(test_db):
    """
    Validates that 'CASH Account - Credit' (CUST-0051) is NOT treated as an immediate counter cash sale;
    invoices must stay ISSUED/unpaid with full outstanding balance unless payment is explicitly recorded.
    """
    prod = test_db.query(Product).first()

    cash_credit_cust = Customer(
        customer_code="CUST-0051",
        business_name="CASH Account - Credit",
        contact_person="CASH CREDIT",
        phone="9347453135",
        address_line1="Rayachoty Depot"
    )
    test_db.add(cash_credit_cust)
    test_db.commit()

    inv_data = InvoiceCreate(
        customer_id=cash_credit_cust.id,
        auto_issue=True,
        mark_as_paid=False,
        payment_terms="Net 7 Days",
        notes="Raju Fast Food - 9848012345",
        items=[InvoiceItemCreate(product_id=prod.id, quantity=Decimal("2.00"))]
    )

    inv = BillingService.create_invoice(test_db, inv_data)

    assert inv.status == InvoiceStatus.ISSUED.value
    assert inv.total_amount == Decimal("600.00")
    assert inv.paid_amount == Decimal("0.00")
    assert inv.outstanding_amount == Decimal("600.00")
    assert inv.notes == "Raju Fast Food - 9848012345"

    from app.models.payment import Payment
    pmt = test_db.query(Payment).filter(Payment.customer_id == cash_credit_cust.id).first()
    assert pmt is None


def test_explicit_credit_override_on_cash_account_stays_unpaid(test_db):
    """
    Validates that explicitly passing mark_as_paid=False with no custom/split payment
    leaves even a Cash account (CUST-0044) invoice ISSUED/unpaid rather than forcing PAID.
    """
    prod = test_db.query(Product).first()
    cash_cust = Customer(
        customer_code="CUST-0044",
        business_name="Cash account",
        contact_person="Walk-in",
        phone="9573261696",
        address_line1="Reddys colony, Rayachoty"
    )
    test_db.add(cash_cust)
    test_db.commit()

    inv_data = InvoiceCreate(
        customer_id=cash_cust.id,
        auto_issue=True,
        mark_as_paid=False,
        payment_terms="Net 7 Days",
        notes="Royal Bakery",
        items=[InvoiceItemCreate(product_id=prod.id, quantity=Decimal("2.00"))]
    )
    inv = BillingService.create_invoice(test_db, inv_data)

    assert inv.status == InvoiceStatus.ISSUED.value
    assert inv.paid_amount == Decimal("0.00")
    assert inv.outstanding_amount == Decimal("600.00")

    from app.models.payment import Payment
    assert test_db.query(Payment).filter(Payment.customer_id == cash_cust.id).first() is None


def test_shared_credit_bucket_isolates_parties_and_blocks_blind_fifo(test_db):
    """
    Validates Option 2 party isolation on CUST-0051 ('CASH Account - Credit'):
    - Moti Studio (₹300) and Royal Bakery (₹600) share CUST-0051 without mixing balances.
    - Each invoice reports only that party's balance (Moti=300, Royal Bakery=600, extra Royal=900).
    - Recording a generic unallocated payment on CUST-0051 is blocked cleanly when open bills exist.
    - Explicit allocation pays ONLY Royal Bakery (leaving Moti Studio untouched) and PaymentResponse shows ₹0.00 for Royal Bakery.
    - Reversing Royal Bakery's payment preserves Moti Studio without running generic FIFO reshuffle.
    """
    from app.services.customer_service import CustomerService
    prod = test_db.query(Product).first()

    shared_cust = Customer(
        customer_code="CUST-0051",
        business_name="CASH Account - Credit",
        contact_person="CASH CREDIT",
        phone="9347453135",
        address_line1="Rayachoty Depot"
    )
    test_db.add(shared_cust)
    test_db.commit()

    inv_moti = BillingService.create_invoice(test_db, InvoiceCreate(
        customer_id=shared_cust.id,
        auto_issue=True,
        mark_as_paid=False,
        payment_terms="Net 7 Days",
        notes="Moti Studio",
        items=[InvoiceItemCreate(product_id=prod.id, quantity=Decimal("1.00"))]
    ))
    inv_royal_1 = BillingService.create_invoice(test_db, InvoiceCreate(
        customer_id=shared_cust.id,
        auto_issue=True,
        mark_as_paid=False,
        payment_terms="Net 7 Days",
        notes="Royal Bakery",
        items=[InvoiceItemCreate(product_id=prod.id, quantity=Decimal("2.00"))]
    ))
    inv_royal_2 = BillingService.create_invoice(test_db, InvoiceCreate(
        customer_id=shared_cust.id,
        auto_issue=True,
        mark_as_paid=False,
        payment_terms="Net 7 Days",
        notes="  royal   bakery ",
        items=[InvoiceItemCreate(product_id=prod.id, quantity=Decimal("1.00"))]
    ))

    # Aggregate customer balance sums all three open bills (300 + 600 + 300 = 1200)
    _, _, agg_bal = CustomerService.get_customer_balances(test_db, shared_cust.id)
    assert agg_bal == Decimal("1200.00")

    # Individual invoice responses strictly isolate by party notes
    resp_moti = BillingService.get_invoice_by_id(test_db, inv_moti.id)
    resp_royal_1 = BillingService.get_invoice_by_id(test_db, inv_royal_1.id)
    assert resp_moti.customer_outstanding_balance == Decimal("300.00")
    assert resp_moti.closing_balance == Decimal("300.00")
    assert resp_royal_1.customer_outstanding_balance == Decimal("900.00")
    assert resp_royal_1.closing_balance == Decimal("900.00")

    # List endpoint also returns isolated party balances per invoice
    listed = BillingService.list_invoices(test_db, customer_id=shared_cust.id)
    listed_by_id = {x.id: x for x in listed}
    assert listed_by_id[inv_moti.id].customer_outstanding_balance == Decimal("300.00")
    assert listed_by_id[inv_royal_1.id].customer_outstanding_balance == Decimal("900.00")

    # Unallocated payment on shared credit bucket with open bills is rejected cleanly
    with pytest.raises(InvalidFinancialOperationException):
        PaymentService.record_payment(test_db, PaymentCreate(
            customer_id=shared_cust.id,
            amount=Decimal("600.00"),
            payment_method="CASH"
        ))

    # Explicit allocation to inv_royal_1 clears only inv_royal_1; Moti remains ISSUED/300; Royal remaining=300
    pay = PaymentService.record_payment(test_db, PaymentCreate(
        customer_id=shared_cust.id,
        amount=Decimal("600.00"),
        payment_method="UPI",
        allocations=[PaymentAllocationCreate(invoice_id=inv_royal_1.id, amount=Decimal("600.00"))]
    ))
    pay_resp = PaymentService.get_payment_by_id(test_db, pay.id)
    assert pay_resp.customer_outstanding_balance == Decimal("300.00")  # only inv_royal_2 remaining for Royal Bakery!

    test_db.refresh(inv_moti)
    test_db.refresh(inv_royal_1)
    assert inv_moti.status == InvoiceStatus.ISSUED.value
    assert inv_moti.outstanding_amount == Decimal("300.00")
    assert inv_royal_1.status == InvoiceStatus.PAID.value
    assert inv_royal_1.outstanding_amount == Decimal("0.00")

    # Deleting Royal Bakery's payment reverses inv_royal_1 without touching Moti Studio
    PaymentService.delete_payment(test_db, pay.id, username="admin", user_role="ADMIN")
    test_db.refresh(inv_royal_1)
    test_db.refresh(inv_moti)
    assert inv_royal_1.status == InvoiceStatus.ISSUED.value
    assert inv_royal_1.outstanding_amount == Decimal("600.00")
    assert inv_moti.status == InvoiceStatus.ISSUED.value
    assert inv_moti.outstanding_amount == Decimal("300.00")

    # Round-off discount + cash must NOT exceed selected invoice due on CUST-0051 (prevents ₹4 excess leaking to Moti)
    with pytest.raises(InvalidFinancialOperationException):
        PaymentService.record_payment(test_db, PaymentCreate(
            customer_id=shared_cust.id,
            amount=Decimal("600.00"),
            discount_amount=Decimal("4.00"),
            payment_method="UPI",
            allocations=[PaymentAllocationCreate(invoice_id=inv_royal_1.id, amount=Decimal("600.00"))]
        ))

    # Proper round-off: Received ₹596 + Discount ₹4 settles ₹600 bill cleanly without affecting Moti (₹300)
    pay_disc = PaymentService.record_payment(test_db, PaymentCreate(
        customer_id=shared_cust.id,
        amount=Decimal("596.00"),
        discount_amount=Decimal("4.00"),
        payment_method="UPI",
        allocations=[PaymentAllocationCreate(invoice_id=inv_royal_1.id, amount=Decimal("596.00"))]
    ))
    test_db.refresh(inv_royal_1)
    test_db.refresh(inv_moti)
    assert inv_royal_1.status == InvoiceStatus.PAID.value
    assert inv_royal_1.outstanding_amount == Decimal("0.00")
    assert pay_disc.unallocated_amount == Decimal("0.00")
    assert inv_moti.status == InvoiceStatus.ISSUED.value
    assert inv_moti.outstanding_amount == Decimal("300.00")


def test_walkin_cash_buyer_fields_and_directory(test_db):
    """
    Option 2 DB persistence: Verify walkin_name, walkin_phone, and walkin_address save cleanly
    on Cash Account (CUST-0044) invoices and aggregate into the /walkin-buyers directory
    ordered by most recent visit without creating extra Customer rows.
    """
    from app.api.customers import list_walkin_buyers

    prod = test_db.query(Product).first()
    cash_cust = Customer(
        customer_code="CUST-0044",
        business_name="Cash account",
        contact_person="Walk-in",
        phone="9573261696",
        address_line1="Reddys colony, Rayachoty"
    )
    test_db.add(cash_cust)
    test_db.commit()

    inv1 = BillingService.create_invoice(test_db, InvoiceCreate(
        customer_id=cash_cust.id,
        auto_issue=True,
        mark_as_paid=True,
        walkin_name="Srinivas Fast Food",
        walkin_phone="+91 98480 11223",
        walkin_address="Madanapalle Road, Rayachoty",
        items=[InvoiceItemCreate(product_id=prod.id, quantity=Decimal("1.00"))]
    ))
    inv2 = BillingService.create_invoice(test_db, InvoiceCreate(
        customer_id=cash_cust.id,
        auto_issue=True,
        mark_as_paid=True,
        walkin_name="Srinivas Fast Food",
        walkin_phone="9848011223",
        items=[InvoiceItemCreate(product_id=prod.id, quantity=Decimal("2.00"))]
    ))

    resp1 = BillingService.get_invoice_by_id(test_db, inv1.id)
    assert resp1.walkin_name == "Srinivas Fast Food"
    assert resp1.walkin_phone == "+91 98480 11223"
    assert resp1.walkin_address == "Madanapalle Road, Rayachoty"

    buyers = list_walkin_buyers(cash_cust.id, db=test_db, current_user=None)
    assert len(buyers) == 1
    assert buyers[0]["phone"] == "9848011223"
    assert buyers[0]["name"] == "Srinivas Fast Food"
    assert buyers[0]["address"] == "Madanapalle Road, Rayachoty"
    assert buyers[0]["visits"] == 2
    assert buyers[0]["total_spent"] == 900.0
    assert inv2.invoice_number == buyers[0]["last_invoice_number"]


def test_payment_resolves_walkin_and_credit_party_shop_name(test_db):
    """
    Verifies that payments on Cash Account (CUST-0044) & CASH Account - Credit (CUST-0051)
    resolve and expose the actual shop / owner name (walkin_name / party_name / phone / address)
    in both PaymentResponse (list & detail) and printable HTML voucher without extra queries.
    """
    from app.services.payment_service import PaymentService
    from app.schemas.payment import PaymentCreate, PaymentAllocationCreate
    from app.api.payments import get_printable_payment

    prod = test_db.query(Product).first()
    cash_cust = Customer(
        customer_code="CUST-0044",
        business_name="Cash account",
        contact_person="Walk-in",
        phone="9573261696",
        address_line1="Reddys colony, Rayachoty"
    )
    credit_cust = Customer(
        customer_code="CUST-0051",
        business_name="CASH Account - Credit",
        contact_person="CASH CREDIT",
        phone="9347453135",
        address_line1="Rayachoty Depot"
    )
    test_db.add_all([cash_cust, credit_cust])
    test_db.commit()

    # 1. Walk-in cash invoice with walkin_name/phone/address auto-creates payment
    inv_cash = BillingService.create_invoice(test_db, InvoiceCreate(
        customer_id=cash_cust.id,
        auto_issue=True,
        mark_as_paid=True,
        walkin_name="Srinivas Fast Food (Srinu)",
        walkin_phone="9848011223",
        walkin_address="Madanapalle Road, Rayachoty",
        items=[InvoiceItemCreate(product_id=prod.id, quantity=Decimal("1.00"))]
    ))

    # 2. Shared credit bucket invoice with party name in notes, settled via explicit payment
    inv_credit = BillingService.create_invoice(test_db, InvoiceCreate(
        customer_id=credit_cust.id,
        auto_issue=True,
        mark_as_paid=False,
        payment_terms="Net 7 Days",
        notes="Royal Bakery",
        items=[InvoiceItemCreate(product_id=prod.id, quantity=Decimal("2.00"))]
    ))
    pmt_credit = PaymentService.record_payment(test_db, PaymentCreate(
        customer_id=credit_cust.id,
        amount=Decimal("600.00"),
        payment_method="UPI",
        allocations=[PaymentAllocationCreate(invoice_id=inv_credit.id, amount=Decimal("600.00"))]
    ))
    test_db.commit()

    listed = PaymentService.list_payments(test_db)
    credit_item = next(x for x in listed if x.id == pmt_credit.id)
    assert credit_item.party_name == "Royal Bakery"

    cash_listed = next(x for x in listed if x.customer_id == cash_cust.id)
    assert cash_listed.walkin_name == "Srinivas Fast Food (Srinu)"
    assert cash_listed.walkin_phone == "9848011223"
    assert cash_listed.walkin_address == "Madanapalle Road, Rayachoty"
    assert cash_listed.party_name == "Srinivas Fast Food (Srinu)"

    html_cash = get_printable_payment(cash_listed.id, db=test_db).body.decode("utf-8")
    assert "Srinivas Fast Food (Srinu)" in html_cash
    assert "9848011223" in html_cash

    html_credit = get_printable_payment(pmt_credit.id, db=test_db).body.decode("utf-8")
    assert "Royal Bakery" in html_credit





