import uuid
from datetime import date
from decimal import Decimal

from app.api.customer_returns import create_customer_return, list_customer_returns
from app.models.catalogue import Category, Product
from app.models.customer import Customer
from app.models.user import User
from app.schemas.customer_return import CustomerReturnCreate
from app.schemas.invoice import InvoiceCreate, InvoiceItemCreate
from app.services.billing_service import BillingService
from app.services.customer_service import CustomerService
from app.services.reporting_service import ReportingService


def _seed_return_fixture(db):
    uid = uuid.uuid4().hex[:6]
    cat = Category(id=f"cat-{uid}", name=f"Frozen {uid}", code=f"FRZ-{uid}")
    cust = Customer(
        id=f"cust-{uid}",
        customer_code=f"CUST-{uid}",
        business_name=f"Cafe {uid}",
        contact_person="Owner",
        phone=f"987{uid[:7]}",
        address_line1="Main Rd",
        city="Rayachoty",
        state="AP",
        pincode="516269",
    )
    prod = Product(
        id=f"prod-{uid}",
        category_id=cat.id,
        sku=f"SKU-{uid}",
        name="Hup Hup Fries 6mm",
        brand="Hup Hup",
        packaging_unit="2.5 KG PACKET",
        unit_quantity=Decimal("1.00"),
        base_price=Decimal("280.00"),
        purchase_cost=Decimal("200.00"),
        tax_rate=Decimal("0.00"),
        current_stock=Decimal("10.00"),
        min_stock_alert=Decimal("2.00"),
        is_active=True,
    )
    admin = db.query(User).filter(User.username == "admin").first()
    assert admin is not None
    db.add_all([cat, cust, prod])
    db.flush()
    return cat, cust, prod, admin


def test_good_return_credit_adjust_restocks_and_reduces_due(db):
    _, cust, prod, admin = _seed_return_fixture(db)
    inv = BillingService.create_invoice(
        db,
        InvoiceCreate(
            customer_id=cust.id,
            invoice_date=date.today(),
            items=[InvoiceItemCreate(product_id=prod.id, quantity=Decimal("2.00"), unit_price=Decimal("280.00"))],
            auto_issue=True,
        ),
        user_id=admin.id,
    )
    db.refresh(prod)
    assert prod.current_stock == Decimal("8.00")

    before_kpis = ReportingService.get_dashboard_kpis(db, force_refresh=True)

    ret = create_customer_return(
        CustomerReturnCreate(
            customer_id=cust.id,
            invoice_id=inv.id,
            product_id=prod.id,
            item_description=prod.name,
            qty=Decimal("1.00"),
            unit_price=Decimal("280.00"),
            condition="GOOD",
            settlement="CREDIT_ADJUST",
        ),
        db=db,
        current_user=admin,
    )
    db.refresh(prod)
    db.refresh(inv)

    assert ret.return_number.startswith("RET-")
    assert prod.current_stock == Decimal("9.00")
    assert inv.outstanding_amount == Decimal("280.00")
    assert inv.status == "PARTIALLY_PAID"

    _, _, cust_due = CustomerService.get_customer_balances(db, cust.id)
    assert cust_due == Decimal("280.00")

    # Credit note must NOT inflate today's cash/UPI collections
    after_kpis = ReportingService.get_dashboard_kpis(db, force_refresh=True)
    assert after_kpis.today_comparison["today_collections"] == before_kpis.today_comparison["today_collections"]
    assert after_kpis.total_outstanding == Decimal("280.00")


def test_damaged_return_refund_does_not_restock(db):
    _, cust, prod, admin = _seed_return_fixture(db)
    ret = create_customer_return(
        CustomerReturnCreate(
            customer_id=cust.id,
            product_id=prod.id,
            item_description=prod.name,
            qty=Decimal("1.00"),
            unit_price=Decimal("280.00"),
            condition="DAMAGED",
            settlement="REFUND_CASH",
        ),
        db=db,
        current_user=admin,
    )
    db.refresh(prod)
    assert prod.current_stock == Decimal("10.00")
    assert ret.condition == "DAMAGED"
    rows = list_customer_returns(customer_id=cust.id, limit=10, db=db, current_user=admin)
    assert len(rows) == 1


def test_invoice_with_inline_return_item_nets_total_and_restocks(db):
    cat, cust, prod_ret, admin = _seed_return_fixture(db)
    prod_sale = Product(
        id=f"prod-sale-{uuid.uuid4().hex[:6]}",
        category_id=cat.id,
        sku=f"SALE-{uuid.uuid4().hex[:4]}",
        name="Amul Fries 6mm",
        brand="Amul",
        packaging_unit="2.5 KG PACKET",
        unit_quantity=Decimal("1.00"),
        base_price=Decimal("300.00"),
        purchase_cost=Decimal("210.00"),
        tax_rate=Decimal("0.00"),
        current_stock=Decimal("10.00"),
        min_stock_alert=Decimal("2.00"),
        is_active=True,
    )
    db.add(prod_sale)
    db.flush()

    inv = BillingService.create_invoice(
        db,
        InvoiceCreate(
            customer_id=cust.id,
            invoice_date=date.today(),
            items=[
                InvoiceItemCreate(product_id=prod_sale.id, quantity=Decimal("2.00"), unit_price=Decimal("300.00")),
                InvoiceItemCreate(
                    product_id=prod_ret.id,
                    quantity=Decimal("1.00"),
                    unit_price=Decimal("280.00"),
                    is_return=True,
                    return_condition="GOOD",
                ),
            ],
            auto_issue=True,
        ),
        user_id=admin.id,
    )
    db.refresh(prod_sale)
    db.refresh(prod_ret)

    assert inv.total_amount == Decimal("320.00")
    assert prod_sale.current_stock == Decimal("8.00")
    assert prod_ret.current_stock == Decimal("11.00")
    _, _, cust_due = CustomerService.get_customer_balances(db, cust.id)
    assert cust_due == Decimal("320.00")
