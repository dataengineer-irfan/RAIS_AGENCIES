from fastapi.testclient import TestClient
from app.main import app
from app.api.deps import get_current_user
from app.models.user import User
from app.services.invoice_parser_service import InvoiceParserService


JUBILEE_OCR_TEXT = """SUBJECT TO BANGALORE JURISDICTION
Invoice No. JE/22163/26-27 Dated 16-Dec-26
Ref. No.
JUBILEE ENTERPRISES (2026-2027) - (from 1-Apr-26)
No 427, 428, 435 & 436, 19th Block
Arkavathi Layout, Chelekere, Kalyan Nagar Post
Bengaluru, Karnataka-560043
FSSAI NO.11222333002811
Customer Care No.9113988015
GSTIN/UIN: 29AAMFJ1329B1ZJ
State Name : Karnataka, Code : 29
Tax Invoice
Party : RAIS AGENCIES
Reddy Colony Sundupalli Road
Rayachoti
Andrapradesh
9573261696
9347453135
State Name : Andhra Pradesh, Code : 37
Sl Description of Goods HSN/SAC GST Quantity Rate per Disc. % Amount
No. Rate
1 Milky Mist Mozz Dice 2kg 04061000 5 % 12.00 kgs 425.55 kgs 5,106.60
2 T.C Chicken Momos
500g
16010000 5 % 20 nos 142.86 nos 2,857.20
3 Amul Fries 6mm 2.5kg 20041000 5 % 25.00 kgs 78.09 kgs 1,952.25
4 Delmonte Tomato
Ketchup Sachet 8g
21032000 5 % 1,400 nos 0.68 nos 952.00
5 Signature Tortilla 8.5" (
Ambient)
19059090 0 % 480 nos 6.85 nos 3,288.00
6 F R Tomato Sauce 5Kg 21032000 5 % 4 nos 252.38 nos 1,009.52
7 VKL Chilli Garlic
Sprinkler 500gm
09109100 5 % 5 nos 200.00 nos 1,000.00
16,165.57
IGST 5% 5 % 643.88
Less : Rounded Off (-)0.45
Total ₹ 16,809.00
Amount Chargeable (in words) E. & O.E
INR Sixteen Thousand Eight Hundred Nine Only
Remarks:
BEING SALE OF FOOD PRODUCTS
Company's PAN : AAMFJ1329B
"""

JUBILEE_LAYOUT_MODE_TEXT = """SUBJECT TO BANGALORE JURISDICTION
Invoice No. JE/22163/26-27 Dated 16-Dec-26
JUBILEE ENTERPRISES (2026-2027) - (from 1-Apr-26)
Tax Invoice
Party : RAIS AGENCIES
Sl Description of Goods HSN/SAC GST Rate Quantity Rate per Disc. % Amount
1 Milky Mist Mozz Dice 2kg 04061000 5 % 12.00 kgs 425.55 kgs 5,106.60
2 T.C Chicken Momos 16010000 5 % 20 nos 142.86 nos 2,857.20
500g
3 Amul Fries 6mm 2.5kg 20041000 5 % 25.00 kgs 78.09 kgs 1,952.25
4 Delmonte Tomato 21032000 5 % 1,400 nos 0.68 nos 952.00
Ketchup Sachet 8g
5 Signature Tortilla 8.5" ( 19059090 0 % 480 nos 6.85 nos 3,288.00
Ambient)
6 F R Tomato Sauce 5Kg 21032000 5 % 4 nos 252.38 nos 1,009.52
7 VKL Chilli Garlic 09109100 5 % 5 nos 200.00 nos 1,000.00
Sprinkler 500gm
16,165.57
IGST 5% 5 % 643.88
Less : Rounded Off (-)0.45
Total ₹ 16,809.00
"""


def test_parse_jubilee_tally_invoice_wrapped_and_layout(db):
    for variant in (JUBILEE_OCR_TEXT, JUBILEE_LAYOUT_MODE_TEXT):
        res = InvoiceParserService.parse_invoice_file(
            variant.encode("utf-8"),
            "jubilee_bill.txt",
            db,
        )
        assert res["supplier_name"] == "JUBILEE ENTERPRISES"
        assert res["invoice_number"] == "JE/22163/26-27"
        assert res["invoice_date"] == "2026-12-16"
        assert res["subtotal"] == 16165.57
        assert res["tax_total"] == 643.88
        assert res["round_off"] == -0.45
        assert res["grand_total"] == 16809.00
        assert res["total_items"] == 7

        items = res["items"]
        assert items[0]["supplier_item"] == "Milky Mist Mozz Dice 2kg"
        assert items[0]["billed_qty"] == 12.0
        assert items[0]["unit"] == "KG"
        assert items[0]["pack_divisor"] == 2.0
        assert items[0]["billed_rate"] == 425.55
        assert items[0]["tax_rate"] == 5.0
        assert items[0]["line_total"] == 5106.60
        assert items[0]["sku"] == "RAIS-CHS-01"

        assert items[1]["supplier_item"] == "T.C Chicken Momos 500g"
        assert items[1]["billed_qty"] == 20.0
        assert items[1]["unit"] == "PACKET"
        assert items[1]["pack_divisor"] == 1.0
        assert items[1]["billed_rate"] == 142.86
        assert items[1]["tax_rate"] == 5.0
        assert items[1]["line_total"] == 2857.20

        assert items[2]["supplier_item"] == "Amul Fries 6mm 2.5kg"
        assert items[2]["billed_qty"] == 25.0
        assert items[2]["unit"] == "KG"
        assert items[2]["pack_divisor"] == 2.5
        assert items[2]["billed_rate"] == 78.09
        assert items[2]["tax_rate"] == 5.0
        assert items[2]["line_total"] == 1952.25

        assert items[3]["supplier_item"] == "Delmonte Tomato Ketchup Sachet 8g"
        assert items[3]["billed_qty"] == 1400.0
        assert items[3]["unit"] == "NOS"
        assert items[3]["billed_rate"] == 0.68
        assert items[3]["tax_rate"] == 5.0
        assert items[3]["line_total"] == 952.00
        assert items[3]["sku"] == "RAIS-SAU-03"

        assert items[4]["supplier_item"] == 'Signature Tortilla 8.5" ( Ambient)'
        assert items[4]["billed_qty"] == 480.0
        assert items[4]["unit"] == "NOS"
        assert items[4]["pack_divisor"] == 10.0
        assert items[4]["billed_rate"] == 6.85
        assert items[4]["tax_rate"] == 0.0
        assert items[4]["line_total"] == 3288.00
        assert items[4]["sku"] == "RAIS-CHK-02"

        assert items[5]["supplier_item"] == "F R Tomato Sauce 5Kg"
        assert items[5]["billed_qty"] == 4.0
        assert items[5]["unit"] == "PACKET"
        assert items[5]["pack_divisor"] == 1.0
        assert items[5]["billed_rate"] == 252.38
        assert items[5]["tax_rate"] == 5.0
        assert items[5]["line_total"] == 1009.52

        assert items[6]["supplier_item"] == "VKL Chilli Garlic Sprinkler 500gm"
        assert items[6]["billed_qty"] == 5.0
        assert items[6]["unit"] == "PACKET"
        assert items[6]["billed_rate"] == 200.00
        assert items[6]["tax_rate"] == 5.0
        assert items[6]["line_total"] == 1000.00
        # Must NOT falsely match VKL Peri Peri Powder just because both contain "VKL"
        assert items[6]["sku"] != "RAIS-BRD-03"


def test_parse_image_upload_does_not_emit_garbage_items(db):
    admin = db.query(User).filter(User.username == "admin").first()
    app.dependency_overrides[get_current_user] = lambda: admin
    client = TestClient(app)
    try:
        fake_jpeg = b"\xff\xd8\xff\xe0\x00\x10JFIF\x00\x01\x01Item 12 45 540\xff\xd9"
        r = client.post(
            "/api/inventory/parse-supplier-invoice",
            files={"file": ("bill_photo.jpg", fake_jpeg, "image/jpeg")},
        )
        assert r.status_code == 200
        body = r.json()
        assert body["total_items"] == 0
        assert body["items"] == []
        assert body["parser_warning"]
    finally:
        app.dependency_overrides.clear()
