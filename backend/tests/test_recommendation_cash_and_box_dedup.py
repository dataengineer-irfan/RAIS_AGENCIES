import uuid
from decimal import Decimal
from app.models.catalogue import Category, Product
from app.models.customer import Customer
from app.services.recommendation_service import RecommendationService


def _setup_reco_data(db):
    uid = uuid.uuid4().hex[:6]
    cat_pkg = Category(id=f"cat-pkg-{uid}", code=f"PKG-{uid}", name="Pizza Boxes & Burger Boxes", is_active=True)
    cat_veg = Category(id=f"cat-veg-{uid}", code=f"VEG-{uid}", name="Veg Items", is_active=True)
    cat_brd = Category(id=f"cat-brd-{uid}", code=f"BRD-{uid}", name="Bread Mix & Powders", is_active=True)
    cat_sau = Category(id=f"cat-sau-{uid}", code=f"SAU-{uid}", name="Ketchup & Sauces", is_active=True)
    db.add_all([cat_pkg, cat_veg, cat_brd, cat_sau])

    p_pizza_box = Product(
        id=f"p-box-{uid}",
        sku=f"RAIS-BOX-T1-{uid}",
        category_id=cat_pkg.id,
        name='PIZZA BOX 8"x8" PRINTED Laminated',
        brand="Packaging",
        packaging_unit="100 NOS",
        base_price=Decimal("620.00"),
        current_stock=Decimal("20.00"),
        is_active=True,
    )
    p_pizza_box_colour = Product(
        id=f"p-boxc-{uid}",
        sku=f"RAIS-PAC-PIZZ-{uid}",
        category_id=cat_pkg.id,
        name="Pizza Box Colour 8*8 Laminated Corugated",
        brand="Packaging",
        packaging_unit="100 NOS",
        base_price=Decimal("620.00"),
        current_stock=Decimal("20.00"),
        is_active=True,
    )
    p_cheese = Product(
        id=f"p-chs-{uid}",
        sku=f"RAIS-CHS-T1-{uid}",
        category_id=cat_veg.id,
        name="Milky Mist Mozzarella Diced Cheese (1kg)",
        brand="Milky Mist",
        packaging_unit="1 KG PACKET",
        base_price=Decimal("455.00"),
        current_stock=Decimal("10.00"),
        is_active=True,
    )
    p_fries = Product(
        id=f"p-fri-{uid}",
        sku=f"RAIS-VEG-01-{uid}",
        category_id=cat_veg.id,
        name="AMUL FRENCH FRIES 6MM",
        brand="Amul",
        packaging_unit="2.5 KG PACKET",
        base_price=Decimal("285.00"),
        current_stock=Decimal("19.00"),
        is_active=True,
    )
    p_peri = Product(
        id=f"p-per-{uid}",
        sku=f"RAIS-BRD-03-{uid}",
        category_id=cat_brd.id,
        name="VKL PERI PERI POWDER",
        brand="VKL",
        packaging_unit="250 GRAMS PACKET",
        base_price=Decimal("150.00"),
        current_stock=Decimal("14.00"),
        is_active=True,
    )
    p_mayo = Product(
        id=f"p-may-{uid}",
        sku=f"RAIS-SAU-04-{uid}",
        category_id=cat_sau.id,
        name="DELMONTE TANDOORI MAYO",
        brand="Del Monte",
        packaging_unit="1 KG PACKET",
        base_price=Decimal("285.00"),
        current_stock=Decimal("15.00"),
        is_active=True,
    )
    cust_cash = Customer(
        id=f"c-cash-{uid}",
        customer_code=f"CASH-{uid}",
        business_name="Cash account",
        contact_person="Cash",
        phone="9000000001",
        address_line1="Counter",
        city="Rayachoty",
        pincode="516269",
    )
    cust_b2b = Customer(
        id=f"c-b2b-{uid}",
        customer_code=f"B2B-{uid}",
        business_name="IFC Cafe",
        contact_person="Nabi",
        phone="9000000002",
        address_line1="Madanapalli Rd",
        city="Rayachoty",
        pincode="516269",
    )
    db.add_all([p_pizza_box, p_pizza_box_colour, p_cheese, p_fries, p_peri, p_mayo, cust_cash, cust_b2b])
    db.flush()
    return cust_cash, cust_b2b, p_pizza_box, p_pizza_box_colour, p_cheese


def test_cash_account_never_gets_box_recommendations(db):
    cust_cash, _, _, _, p_cheese = _setup_reco_data(db)
    sugg = RecommendationService.get_customer_restock_suggestion(
        db=db,
        customer_id=cust_cash.id,
        exclude_product_ids=[p_cheese.id],
        current_item_descriptions=[p_cheese.name],
    )
    assert sugg is not None
    rec_up = sugg["name"].upper()
    assert "BOX" not in rec_up
    assert "BUCKET" not in rec_up
    assert "BUTTER PAPER" not in rec_up


def test_b2b_pizza_box_buyer_excludes_colour_box_variant(db):
    _, cust_b2b, p_pizza_box, _, _ = _setup_reco_data(db)
    sugg = RecommendationService.get_customer_restock_suggestion(
        db=db,
        customer_id=cust_b2b.id,
        exclude_product_ids=[p_pizza_box.id],
        current_item_descriptions=[p_pizza_box.name],
    )
    assert sugg is not None
    assert "BOX" not in sugg["name"].upper()
