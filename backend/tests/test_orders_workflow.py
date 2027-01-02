import uuid
from datetime import date
from decimal import Decimal
import pytest

from app.api.orders import _serialize_order
from app.core.exceptions import InvalidFinancialOperationException
from app.models.catalogue import Category, Product
from app.models.customer import Customer
from app.models.user import User
from app.schemas.invoice import InvoiceCreate, InvoiceItemCreate
from app.schemas.order import OrderCreate, OrderItemCreate, OrderUpdate
from app.services.billing_service import BillingService
from app.services.order_service import OrderService


def _seed_order_fixture(db):
    uid = uuid.uuid4().hex[:6]
    cat = Category(id=f"cat-{uid}", name=f"OrdCat {uid}", code=f"ORD-{uid}")
    cust = Customer(
        id=f"cust-{uid}",
        customer_code=f"CUST-{uid}",
        business_name=f"Order Cafe {uid}",
        contact_person="Owner",
        phone=f"987{uid[:7]}",
        address_line1="Main Rd",
        city="Rayachoty",
        state="AP",
        pincode="516269",
    )
    p1 = Product(
        id=f"p1-{uid}",
        category_id=cat.id,
        sku=f"FRY-{uid}",
        name="Fries 6mm",
        brand="Amul",
        packaging_unit="2.5 KG PACKET",
        unit_quantity=Decimal("1.00"),
        base_price=Decimal("285.00"),
        purchase_cost=Decimal("210.00"),
        tax_rate=Decimal("0.00"),
        current_stock=Decimal("10.00"),
        min_stock_alert=Decimal("2.00"),
        is_active=True,
    )
    p2 = Product(
        id=f"p2-{uid}",
        category_id=cat.id,
        sku=f"PP-{uid}",
        name="Peri Peri Powder",
        brand="VKL",
        packaging_unit="250G PACKET",
        unit_quantity=Decimal("1.00"),
        base_price=Decimal("150.00"),
        purchase_cost=Decimal("110.00"),
        tax_rate=Decimal("0.00"),
        current_stock=Decimal("20.00"),
        min_stock_alert=Decimal("2.00"),
        is_active=True,
    )
    admin = db.query(User).filter(User.username == "admin").first()
    assert admin is not None
    db.add_all([cat, cust, p1, p2])
    db.flush()
    return cust, p1, p2, admin


def test_order_edit_and_stock_reconciliation_and_serialization(db):
    cust, p1, p2, admin = _seed_order_fixture(db)
    # Create PENDING order with custom rate ₹275 for p1 (qty 2)
    ord_obj = OrderService.create_order(
        db,
        OrderCreate(
            customer_id=cust.id,
            status="PENDING",
            order_date=date(2027, 1, 2),
            items=[OrderItemCreate(product_id=p1.id, quantity=Decimal("2.00"), unit_price=Decimal("275.00"))],
        ),
        user_id=admin.id,
    )
    db.refresh(p1)
    assert ord_obj.status == "PENDING"
    assert ord_obj.total_amount == Decimal("550.00")
    assert p1.current_stock == Decimal("8.00")

    # Serialized item includes brand & product_sku
    dto = _serialize_order(ord_obj)
    assert dto.items[0].product_sku == p1.sku
    assert dto.items[0].brand == "Amul"

    # Edit order: increase p1 to 4 (deduct +2), add p2 qty 3 (deduct +3), confirm
    updated = OrderService.update_order(
        db,
        ord_obj.id,
        OrderUpdate(
            status="CONFIRMED",
            notes="Morning dispatch",
            items=[
                OrderItemCreate(product_id=p1.id, quantity=Decimal("4.00"), unit_price=Decimal("270.00")),
                OrderItemCreate(product_id=p2.id, quantity=Decimal("3.00"), unit_price=Decimal("145.00")),
            ],
        ),
        user_id=admin.id,
    )
    db.refresh(p1)
    db.refresh(p2)
    assert updated.status == "CONFIRMED"
    assert updated.total_amount == Decimal("1515.00")
    assert p1.current_stock == Decimal("6.00")
    assert p2.current_stock == Decimal("17.00")

    # Reduce p1 to 1 and remove p2 -> restore 3 of p1 and 3 of p2
    updated2 = OrderService.update_order(
        db,
        ord_obj.id,
        OrderUpdate(
            items=[OrderItemCreate(product_id=p1.id, quantity=Decimal("1.00"), unit_price=Decimal("270.00"))],
        ),
        user_id=admin.id,
    )
    db.refresh(p1)
    db.refresh(p2)
    assert updated2.total_amount == Decimal("270.00")
    assert p1.current_stock == Decimal("9.00")
    assert p2.current_stock == Decimal("20.00")


def test_convert_order_issues_invoice_without_double_stock_deduction(db):
    cust, p1, _, admin = _seed_order_fixture(db)
    ord_obj = OrderService.create_order(
        db,
        OrderCreate(
            customer_id=cust.id,
            status="CONFIRMED",
            items=[OrderItemCreate(product_id=p1.id, quantity=Decimal("3.00"), unit_price=Decimal("280.00"))],
        ),
        user_id=admin.id,
    )
    db.refresh(p1)
    assert p1.current_stock == Decimal("7.00")

    inv = OrderService.convert_order_to_invoice(db, ord_obj.id, user_id=admin.id)
    db.refresh(p1)
    db.refresh(ord_obj)
    assert inv.status == "ISSUED"
    assert inv.total_amount == Decimal("840.00")
    assert ord_obj.status == "COMPLETED"
    assert p1.current_stock == Decimal("7.00")  # NO double deduction!


def test_convert_via_invoice_builder_reconciles_stock_deltas(db):
    cust, p1, p2, admin = _seed_order_fixture(db)
    ord_obj = OrderService.create_order(
        db,
        OrderCreate(
            customer_id=cust.id,
            status="CONFIRMED",
            items=[OrderItemCreate(product_id=p1.id, quantity=Decimal("2.00"), unit_price=Decimal("280.00"))],
        ),
        user_id=admin.id,
    )
    db.refresh(p1)
    assert p1.current_stock == Decimal("8.00")

    # During review in InvoiceBuilderModal: user bumps p1 2->5 (+3 extra deducted) and adds p2 qty 2
    inv = BillingService.create_invoice(
        db,
        InvoiceCreate(
            customer_id=cust.id,
            order_id=ord_obj.id,
            invoice_date=date(2027, 1, 2),
            auto_issue=True,
            items=[
                InvoiceItemCreate(product_id=p1.id, quantity=Decimal("5.00"), unit_price=Decimal("275.00")),
                InvoiceItemCreate(product_id=p2.id, quantity=Decimal("2.00"), unit_price=Decimal("150.00")),
            ],
        ),
        user_id=admin.id,
    )
    db.refresh(p1)
    db.refresh(p2)
    db.refresh(ord_obj)
    assert inv.status == "ISSUED"
    assert ord_obj.status == "COMPLETED"
    assert p1.current_stock == Decimal("5.00")   # 10 - 5 exact
    assert p2.current_stock == Decimal("18.00")  # 20 - 2 exact


def test_cancelled_order_cannot_be_edited_or_converted(db):
    cust, p1, _, admin = _seed_order_fixture(db)
    ord_obj = OrderService.create_order(
        db,
        OrderCreate(
            customer_id=cust.id,
            status="CONFIRMED",
            items=[OrderItemCreate(product_id=p1.id, quantity=Decimal("2.00"), unit_price=Decimal("280.00"))],
        ),
        user_id=admin.id,
    )
    OrderService.cancel_order(db, ord_obj.id, reason="Customer changed mind", user_id=admin.id)
    db.refresh(p1)
    assert p1.current_stock == Decimal("10.00")

    with pytest.raises(InvalidFinancialOperationException):
        OrderService.update_order(db, ord_obj.id, OrderUpdate(notes="hack"), user_id=admin.id)
    with pytest.raises(InvalidFinancialOperationException):
        OrderService.convert_order_to_invoice(db, ord_obj.id, user_id=admin.id)
    with pytest.raises(InvalidFinancialOperationException):
        BillingService.create_invoice(
            db,
            InvoiceCreate(
                customer_id=cust.id,
                order_id=ord_obj.id,
                auto_issue=True,
                items=[InvoiceItemCreate(product_id=p1.id, quantity=Decimal("2.00"), unit_price=Decimal("280.00"))],
            ),
            user_id=admin.id,
        )
