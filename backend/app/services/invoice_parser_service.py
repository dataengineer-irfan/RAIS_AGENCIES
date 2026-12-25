import io
import re
import csv
from datetime import datetime
from typing import List, Dict, Any, Optional, Tuple
from difflib import SequenceMatcher
from sqlalchemy.orm import Session
from app.models.catalogue import Product, Category
from app.core.datetime_utils import get_ist_now, get_ist_today

# Well-known cold-chain and FMCG suppliers for RAIS AGENCIES
KNOWN_SUPPLIERS = [
    "JUBILEE ENTERPRISES",
    "MILKY MIST DAIRY FOODS PRIVATE LIMITED",
    "MILKY MIST",
    "AMUL (GCMMF LTD)",
    "AMUL",
    "ITC LIMITED",
    "ITC MASTER CHEF",
    "MCCAIN FOODS INDIA PVT LTD",
    "MCCAIN",
    "DEL MONTE FOODS PRIVATE LIMITED",
    "DEL MONTE",
    "GODREJ AGROVET LIMITED",
    "GODREJ REAL GOOD",
    "NUTRICH / PREMIER POULTRY",
    "FOODRITE INDIA",
    "SIGNATURE TORTILLA",
]

_UNIT_WORDS = (
    r"KGS?|NOS?|PKTS?|PACKETS?|PCS?|PIECES?|BOX(?:ES)?|CASES?|BAGS?|"
    r"LTRS?|LITRES?|GM|GMS|GRAMS?|ML|BOTTLES?|BTLS?|TINS?|CANS?|JARS?"
)

_NUM_RE = r"[\d,]+(?:\.\d{1,3})?"

# Pattern A: Full Tally / Indian GST row (optional SlNo, Desc, HSN 4-8 digits, GST %, Qty, Unit, Rate, Per Unit, optional Disc %, Amount)
_TALLY_GST_ROW_RE = re.compile(
    rf"^(?:(?P<sl>\d{{1,3}})[\s.)-]+)?(?P<desc>.*?)?\s*"
    rf"(?P<hsn>\d{{4,8}})\s+"
    rf"(?P<gst>\d{{1,2}}(?:\.\d{{1,2}})?)\s*%\s+"
    rf"(?P<qty>{_NUM_RE})\s*(?P<unit>{_UNIT_WORDS})?\s+"
    rf"(?:₹\s*)?(?P<rate>{_NUM_RE})\s*(?P<per>{_UNIT_WORDS})?\s+"
    rf"(?:(?P<disc>\d{{1,2}}(?:\.\d{{1,2}})?)\s*%?\s+)?"
    rf"(?:₹\s*)?(?P<amt>[\d,]+\.\d{{2}}|{_NUM_RE})$",
    re.IGNORECASE,
)

# Pattern B: Row with HSN (4-8 digits) + Qty + Unit + Rate + [Per] + Amount (no GST % column)
_HSN_NO_GST_ROW_RE = re.compile(
    rf"^(?:(?P<sl>\d{{1,3}})[\s.)-]+)?(?P<desc>.*?)?\s*"
    rf"(?P<hsn>\d{{4,8}})\s+"
    rf"(?P<qty>{_NUM_RE})\s*(?P<unit>{_UNIT_WORDS})\s+"
    rf"(?:₹\s*)?(?P<rate>{_NUM_RE})\s*(?P<per>{_UNIT_WORDS})?\s+"
    rf"(?:₹\s*)?(?P<amt>[\d,]+\.\d{{2}}|{_NUM_RE})$",
    re.IGNORECASE,
)

# Pattern C: Standard row without HSN: Desc + Qty + [Unit] + Rate + [Per] + [Disc%] + [GST%] + Amount
_STD_3NUM_ROW_RE = re.compile(
    rf"^(?:(?P<sl>\d{{1,3}})[\s.)-]+)?(?P<desc>.+?)\s+"
    rf"(?P<qty>{_NUM_RE})\s*(?P<unit>{_UNIT_WORDS})?\s+"
    rf"(?:₹\s*)?(?P<rate>{_NUM_RE})\s*(?P<per>{_UNIT_WORDS})?\s+"
    rf"(?:(?P<gst>\d{{1,2}}(?:\.\d{{1,2}})?)\s*%\s+)?"
    rf"(?:₹\s*)?(?P<amt>[\d,]+\.\d{{2}}|{_NUM_RE})$",
    re.IGNORECASE,
)

# Pattern D: Simple 2-number fallback inside table only (Desc + Qty + Rate)
_SIMPLE_2NUM_ROW_RE = re.compile(
    rf"^(?:(?P<sl>\d{{1,3}})[\s.)-]+)?(?P<desc>.+?)\s+"
    rf"(?P<qty>{_NUM_RE})\s*(?P<unit>{_UNIT_WORDS})?\s+"
    rf"(?:₹\s*)?(?P<rate>[\d,]+\.\d{{1,2}})$",
    re.IGNORECASE,
)

_IMAGE_EXTENSIONS = {"jpg", "jpeg", "png", "webp", "bmp", "gif", "heic", "tiff"}

_FOOTER_PREFIXES = (
    "TOTAL", "SUBTOTAL", "SUB TOTAL", "GRAND TOTAL", "IGST", "CGST", "SGST", "UTGST",
    "LESS :", "LESS:", "ADD :", "ADD:", "ROUND OFF", "ROUNDED OFF",
    "AMOUNT CHARGEABLE", "TAX AMOUNT", "INR ", "E. & O.E", "E.&O.E", "REMARKS",
    "COMPANY'S PAN", "COMPANY'S BANK", "BANK NAME", "A/C NO", "BRANCH & IFS",
    "DECLARATION", "AUTHORISED SIGNATORY", "THIS IS A COMPUTER GENERATED",
    "FOR ", "SUBJECT TO ",
)

_HEADER_NOISE_RE = re.compile(
    r"\b(DESCRIPTION\s+OF\s+GOODS|PARTICULARS|HSN\s*/?\s*SAC|GST\s*RATE|QUANTITY|DISC\s*%|"
    r"TAXABLE\s+VALUE|UNIT\s+PRICE|INVOICE\s+NO|DATED|GSTIN|FSSAI|CUSTOMER\s+CARE|"
    r"STATE\s+NAME|TAX\s+INVOICE|PARTY\s*:|BUYER\s*:|CONSIGNEE|BILL\s+TO|SHIP\s+TO|"
    r"ADDRESS|PINCODE|PHONE|MOBILE|EMAIL|PAN\b|BANK\s+DETAILS|IFSC|SUBJECT\s+TO)\b",
    re.IGNORECASE,
)

_CONTINUATION_SUFFIX_RE = re.compile(
    r"^(?:\d+(?:\.\d+)?\s*(?:g|gm|gms|gram|grams|kg|kgs|ml|ltr|l|nos|pcs|pkt|pkts)\b|"
    r"\(?ambient\)?|\(?frozen\)?|[a-zA-Z\s]{1,24}\))$",
    re.IGNORECASE,
)

_SYNONYM_MAP = {
    "mozz": "mozzarella",
    "dice": "diced",
    "gm": "gram",
    "gms": "gram",
    "g": "gram",
    "pkt": "packet",
    "pkts": "packet",
    "sachet": "packet",
    "sachets": "packet",
    "fr": "foodrite",
    "tc": "triken",
    "delmonte": "del monte",
    "fries": "french fries",
    "sprinkler": "powder",
    "sauce": "ketchup",
    "chilli": "chilli",
}

_BRAND_STOPWORDS = {
    "milky", "mist", "amul", "itc", "master", "chef", "del", "monte",
    "delmonte", "foodrite", "vkl", "signature", "nutrich", "godrej",
    "hup", "triken", "chilli", "fill", "mayank", "gold", "rais",
    "packet", "packets", "gram", "grams", "kg", "kgs", "nos", "inches",
    "frozen", "ambient", "fresh", "select",
}


def _to_float(raw: Optional[str]) -> float:
    if not raw:
        return 0.0
    cleaned = re.sub(r"[^\d.\-]", "", str(raw))
    if not cleaned or cleaned in ("-", "."):
        return 0.0
    return float(cleaned)


class InvoiceParserService:
    """
    Intelligent Supplier Tax Invoice Parsing Engine.
    Extracts vendor, invoice number, date, GST/round-off totals, multi-line
    Tally/GST table items, and performs alias + fuzzy catalogue matching.
    """

    @classmethod
    def parse_invoice_file(
        cls,
        file_bytes: bytes,
        filename: str,
        db: Session,
        vendor_id: Optional[str] = None,
    ) -> Dict[str, Any]:
        ext = filename.lower().split(".")[-1] if "." in filename else ""
        extracted_text = ""
        parser_warning = None
        parsed_data = None

        if ext == "pdf":
            text_variants = cls._extract_pdf_text_variants(file_bytes)
            best_parsed = None
            best_text = ""
            for variant_text in text_variants:
                candidate = cls._parse_text_content(variant_text, filename)
                if best_parsed is None or len(candidate.get("items", [])) > len(best_parsed.get("items", [])):
                    best_parsed = candidate
                    best_text = variant_text
            extracted_text = best_text
            parsed_data = best_parsed
            if not extracted_text.strip():
                parser_warning = (
                    "Scanned PDF detected (no embedded text layer). "
                    "Please enter items manually or upload a digital PDF/CSV."
                )
        elif ext in ["csv", "txt"]:
            extracted_text = cls._extract_text_from_txt(file_bytes)
            parsed_data = cls._parse_text_content(extracted_text, filename)
        elif ext in _IMAGE_EXTENSIONS:
            parser_warning = (
                "Image photo attached. Automatic OCR is not enabled for photos — "
                "please upload the original digital PDF or enter items manually below."
            )
            parsed_data = cls._parse_text_content("", filename)
        else:
            extracted_text = cls._extract_text_from_txt(file_bytes)
            parsed_data = cls._parse_text_content(extracted_text, filename)

        if parsed_data is None:
            parsed_data = cls._parse_text_content("", filename)

        # Match each parsed item against ProductAlias first, then active catalogue
        all_products = db.query(Product).filter(Product.is_active == True).all()
        prod_by_id = {p.id: p for p in all_products}
        categories = db.query(Category).all()
        cat_map = {c.id: c.code for c in categories}
        cat_name_map = {c.code: c.name for c in categories}

        alias_map = {}
        try:
            from app.models.product_alias import ProductAlias
            aq = db.query(ProductAlias)
            if vendor_id:
                aq = aq.filter(ProductAlias.vendor_id == vendor_id)
            for al in aq.all():
                if al.raw_name and al.product_id in prod_by_id:
                    key = re.sub(r"\s+", " ", al.raw_name.strip().lower())
                    alias_map[key] = al
        except Exception:
            alias_map = {}

        matched_items = []
        for idx, it in enumerate(parsed_data.get("items", [])):
            raw_key = re.sub(r"\s+", " ", (it.get("supplier_item") or "").strip().lower())
            saved_alias = alias_map.get(raw_key)
            units_per_pack = 1.0
            pack_divisor = float(it.get("pack_divisor") or 1.0)
            alias_unit = None

            pdf_unit = (it.get("ui_unit") or "").upper().strip()
            if saved_alias and saved_alias.product_id in prod_by_id:
                ap = prod_by_id[saved_alias.product_id]
                c_code = cat_map.get(ap.category_id, "VEG")
                match_res = {
                    "is_matched": True,
                    "confidence": 100.0,
                    "product_id": ap.id,
                    "sku": ap.sku,
                    "product_name": ap.name,
                    "suggested_category_code": c_code,
                    "suggested_sku": ap.sku,
                }
                alias_u_up = (saved_alias.unit or "").upper().strip()
                # Never let a stale alias unit override an explicit PDF unit mismatch (e.g. KG vs PACKET)
                unit_compatible = (not alias_u_up) or (not pdf_unit) or (alias_u_up == pdf_unit)
                if unit_compatible:
                    alias_unit = saved_alias.unit
                    if saved_alias.pack_size:
                        m_div = re.search(r"\[(?:÷|/)(\d+(?:\.\d+)?)\]", saved_alias.pack_size)
                        if m_div:
                            try:
                                pack_divisor = max(0.01, float(m_div.group(1)))
                            except Exception:
                                pass
                        m_up = re.search(r"\[x(\d+(?:\.\d+)?)\]", saved_alias.pack_size)
                        if m_up:
                            try:
                                units_per_pack = max(0.01, float(m_up.group(1)))
                            except Exception:
                                pass
            else:
                match_res = cls._match_item_to_catalogue(it["supplier_item"], all_products, cat_map)

            resolved_unit = alias_unit or pdf_unit or "PACKET"
            # If billed in KG and pack_divisor is still 1.0, infer pack weight from matched catalogue SKU
            if resolved_unit == "KG" and pack_divisor == 1.0 and match_res.get("product_id") in prod_by_id:
                mp = prod_by_id[match_res["product_id"]]
                pkg_hay = f"{mp.packaging_unit or ''} {mp.name or ''}".lower()
                if re.search(r"(?:^|\s)(?:1/2|half)\s*(?:kg|kgs|kilo)\b", pkg_hay):
                    pack_divisor = 0.5
                else:
                    m_kg = re.search(r"(\d+(?:\.\d+)?)\s*(?:kg|kgs|kilogram|kilo)\b", pkg_hay)
                    if m_kg:
                        pack_divisor = max(0.01, float(m_kg.group(1)))
                    else:
                        m_gm = re.search(r"(\d+(?:\.\d+)?)\s*(?:g|gm|gms|gram|grams)\b", pkg_hay)
                        if m_gm:
                            pack_divisor = max(0.01, round(float(m_gm.group(1)) / 1000.0, 3))
            billed_qty = it["invoiced_qty"]
            billed_rate = it.get("billed_rate", it["purchase_cost"])
            tax_rate = float(it.get("tax_rate", 0.0) or 0.0)

            item_entry = {
                "id": idx + 1,
                "supplier_item": it["supplier_item"],
                "hsn_code": it.get("hsn_code"),
                "tax_rate": tax_rate,
                "billed_qty": billed_qty,
                "billed_rate": billed_rate,
                "invoiced_qty": billed_qty,
                "unit_description": it["unit_description"],
                "pack_ratio": it["pack_ratio"],
                "units_per_pack": units_per_pack,
                "pack_divisor": pack_divisor,
                "unit": resolved_unit,
                "packets": it["packets"],
                "purchase_cost": it["purchase_cost"],
                "line_total": it["line_total"],
                "batch_number": it.get("batch_number") or f"LOT-{get_ist_now().strftime('%m%d')}-{idx+1:02d}",
                "is_matched": match_res["is_matched"],
                "confidence": match_res["confidence"],
                "product_id": match_res["product_id"],
                "sku": match_res["sku"],
                "product_name": match_res["product_name"],
                "suggested_category_code": match_res["suggested_category_code"],
                "suggested_category_name": cat_name_map.get(match_res["suggested_category_code"], "Veg Items"),
                "suggested_sku": match_res["suggested_sku"],
                "suggested_base_price": round(it["purchase_cost"] * 1.25, 2),
            }
            matched_items.append(item_entry)

        return {
            "supplier_name": parsed_data.get("supplier_name", "SUPPLIER"),
            "invoice_number": parsed_data.get("invoice_number", f"INV-{get_ist_now().strftime('%Y%m%d%H%M')}"),
            "invoice_date": parsed_data.get("invoice_date", str(get_ist_today())),
            "uploaded_filename": filename,
            "parser_warning": parser_warning,
            "raw_text_snippet": extracted_text[:500] if extracted_text else "",
            "subtotal": parsed_data.get("subtotal", 0.0),
            "tax_total": parsed_data.get("tax_total", 0.0),
            "round_off": parsed_data.get("round_off", 0.0),
            "freight_charges": parsed_data.get("freight_charges", 0.0),
            "grand_total": parsed_data.get("grand_total", 0.0),
            "rate_includes_gst": parsed_data.get("rate_includes_gst", False),
            "items": matched_items,
            "total_items": len(matched_items),
            "matched_count": sum(1 for m in matched_items if m["is_matched"]),
            "new_items_count": sum(1 for m in matched_items if not m["is_matched"]),
        }

    @staticmethod
    def _extract_pdf_text_variants(file_bytes: bytes) -> List[str]:
        variants: List[str] = []
        try:
            import pypdf
            reader = pypdf.PdfReader(io.BytesIO(file_bytes))
            layout_pages = []
            plain_pages = []
            for page in reader.pages:
                try:
                    t_layout = page.extract_text(extraction_mode="layout")
                    if t_layout:
                        layout_pages.append(t_layout)
                except Exception:
                    pass
                try:
                    t_plain = page.extract_text()
                    if t_plain:
                        plain_pages.append(t_plain)
                except Exception:
                    pass
            if layout_pages:
                variants.append("\n".join(layout_pages))
            if plain_pages:
                plain_str = "\n".join(plain_pages)
                if plain_str not in variants:
                    variants.append(plain_str)
        except Exception as e:
            print(f"  [InvoiceParserService] pypdf extraction error: {e}")
        return variants or [""]

    @staticmethod
    def _extract_text_from_pdf(file_bytes: bytes) -> str:
        variants = InvoiceParserService._extract_pdf_text_variants(file_bytes)
        return variants[0] if variants else ""

    @staticmethod
    def _extract_text_from_txt(file_bytes: bytes) -> str:
        for enc in ["utf-8", "latin-1", "cp1252"]:
            try:
                return file_bytes.decode(enc)
            except Exception:
                continue
        return ""

    @classmethod
    def _parse_text_content(cls, text: str, filename: str) -> Dict[str, Any]:
        supplier_name = ""
        invoice_number = ""
        invoice_date = str(get_ist_today())
        items: List[Dict[str, Any]] = []

        if not text or not text.strip():
            return {
                "supplier_name": "SUPPLIER INVOICE",
                "invoice_number": f"INW-{get_ist_now().strftime('%m%d%H%M')}",
                "invoice_date": invoice_date,
                "subtotal": 0.0,
                "tax_total": 0.0,
                "round_off": 0.0,
                "freight_charges": 0.0,
                "grand_total": 0.0,
                "rate_includes_gst": False,
                "items": [],
            }

        raw_lines = [re.sub(r"[ \t]+", " ", l).strip() for l in text.splitlines() if l.strip()]

        # 1. Detect Supplier Name (top 18 header lines, skipping Party/Buyer section)
        header_lines = []
        for l in raw_lines[:20]:
            if re.match(r"^(?:Party|Buyer|Consignee|Bill\s*To|Ship\s*To)\b", l, re.IGNORECASE):
                break
            header_lines.append(l)

        for hl in header_lines:
            hl_upper = hl.upper()
            for sup in KNOWN_SUPPLIERS:
                if sup in hl_upper:
                    supplier_name = sup.split("(")[0].strip()
                    break
            if supplier_name:
                break

        if not supplier_name:
            match = re.search(
                r"(?:M/s|Supplier|Vendor|Seller|From|Billed\s*By)\s*[:.\-]?\s*([A-Za-z0-9 &.-]{4,50})",
                text,
                re.IGNORECASE,
            )
            if match:
                supplier_name = match.group(1).strip()
            else:
                for l in header_lines:
                    lu = l.upper()
                    if any(skip in lu for skip in ("SUBJECT TO", "INVOICE NO", "REF. NO", "TAX INVOICE", "DATED")):
                        continue
                    if len(l) >= 4:
                        supplier_name = re.sub(r"\(\d{4}-\d{4}\).*$", "", l).strip() or l
                        break
                if not supplier_name:
                    supplier_name = "SUPPLIER INVOICE"

        # 2. Detect Invoice Number (stop before Dated / Date)
        inv_match = re.search(
            r"(?:Invoice\s*No\.?|Inv\.?\s*No\.?|Bill\s*No\.?|Bill\s*#|Invoice\s*#)\s*[:.\-]?\s*"
            r"(?!Dated?\b)([A-Za-z0-9][A-Za-z0-9\/\-_]{1,40})",
            text,
            re.IGNORECASE,
        )
        if inv_match and len(inv_match.group(1).strip()) >= 3:
            invoice_number = inv_match.group(1).strip()
        else:
            custom_match = re.search(r"\b([A-Z]{2,6}\/[\dA-Za-z\/\-_]+|[A-Z]{2,6}-\d+)\b", text)
            if custom_match:
                invoice_number = custom_match.group(1)
            else:
                invoice_number = f"INW-{get_ist_now().strftime('%Y%m%d-%H%M')}"

        # 3. Detect Invoice Date
        date_match = re.search(
            r"(?:Dated?|Invoice\s*Date|Bill\s*Date)\s*[:.\-]?\s*"
            r"(\d{1,2}[\/\-.][A-Za-z0-9]{2,9}[\/\-.]\d{2,4})",
            text,
            re.IGNORECASE,
        )
        if date_match:
            invoice_date = cls._normalize_date(date_match.group(1).strip())

        # 4. Extract Line Items (multi-line & Tally GST aware)
        items = cls._extract_table_items(raw_lines)
        if not items and "," in text and any(len(l.split(",")) >= 3 for l in raw_lines):
            items = cls._parse_csv_lines(raw_lines)

        # 5. Extract Summary Totals (Round Off, Freight, Tax, Grand Total)
        round_off = cls._extract_round_off(raw_lines)
        freight_charges = cls._extract_freight(raw_lines)
        subtotal = round(sum(float(it.get("line_total", 0.0)) for it in items), 2)
        computed_tax = round(
            sum(float(it.get("line_total", 0.0)) * (float(it.get("tax_rate", 0.0)) / 100.0) for it in items),
            2,
        )
        extracted_tax = cls._extract_tax_total(raw_lines)
        tax_total = extracted_tax if extracted_tax > 0 else computed_tax

        extracted_grand = cls._extract_grand_total(raw_lines)
        grand_total = extracted_grand if extracted_grand > 0 else round(subtotal + tax_total + freight_charges + round_off, 2)

        return {
            "supplier_name": supplier_name,
            "invoice_number": invoice_number,
            "invoice_date": invoice_date,
            "subtotal": subtotal,
            "tax_total": tax_total,
            "round_off": round_off,
            "freight_charges": freight_charges,
            "grand_total": grand_total,
            "rate_includes_gst": False,
            "items": items,
        }

    @classmethod
    def _extract_table_items(cls, lines: List[str]) -> List[Dict[str, Any]]:
        # Narrow down to table body if clear header/footer markers exist
        start_idx = 0
        for idx, l in enumerate(lines):
            lu = l.upper()
            if (
                ("DESCRIPTION" in lu or "PARTICULARS" in lu or "ITEM" in lu)
                and any(k in lu for k in ("QTY", "QUANTITY", "RATE", "AMOUNT", "HSN"))
            ):
                start_idx = idx + 1
                break

        table_lines: List[str] = []
        for l in lines[start_idx:]:
            lu = l.upper()
            if any(lu.startswith(fp) for fp in _FOOTER_PREFIXES):
                break
            if re.match(r"^(?:TOTAL|GRAND\s+TOTAL|SUB\s*TOTAL)\b", lu):
                break
            table_lines.append(l)

        items: List[Dict[str, Any]] = []
        desc_buffer: List[str] = []
        in_table_section = start_idx > 0

        for idx, line in enumerate(table_lines):
            lu = line.upper()
            # Skip table subheader lines like "No. Rate" or pure numeric subtotals like "16,165.57"
            if re.match(r"^(?:NO\.?\s*RATE|SL\.?\s*NO\.?|HSN/SAC|PER\s+DISC\.?)$", lu):
                continue
            if re.match(r"^[₹\s\d,.\-()%]+$", line):
                continue
            if not in_table_section and _HEADER_NOISE_RE.search(line) and not _TALLY_GST_ROW_RE.match(line):
                desc_buffer.clear()
                continue

            parsed = cls._match_row_patterns(line, allow_simple_2num=in_table_section)
            if parsed:
                inline_desc = parsed.pop("raw_desc", "").strip()
                sl_num = parsed.pop("sl_num", None)

                # Join buffered description lines above this numeric row
                parts = []
                for buf in desc_buffer:
                    parts.append(buf)
                if inline_desc:
                    parts.append(inline_desc)
                full_desc = " ".join(parts).strip()
                # Strip leading serial number (e.g. "2 T.C Chicken Momos 500g" -> "T.C Chicken Momos 500g")
                full_desc = re.sub(r"^\d{1,3}[\s.)-]+(?=[A-Za-z])", "", full_desc).strip()
                if not full_desc and sl_num:
                    full_desc = f"Item #{sl_num}"

                if len(full_desc) >= 2 and re.search(r"[A-Za-z]", full_desc):
                    parsed["supplier_item"] = full_desc
                    # Re-evaluate pack deduction with complete multi-line description
                    pack_ratio, unit_desc, packets, cost_per_packet, ui_unit, pack_divisor = cls._deduce_pack_ratio(
                        full_desc,
                        parsed["invoiced_qty"],
                        parsed["raw_unit"],
                        parsed["billed_rate"],
                        parsed["line_total"],
                    )
                    parsed["pack_ratio"] = pack_ratio
                    parsed["unit_description"] = unit_desc
                    parsed["packets"] = packets
                    parsed["purchase_cost"] = cost_per_packet
                    parsed["ui_unit"] = ui_unit
                    parsed["pack_divisor"] = pack_divisor
                    parsed["raw_unit"] = parsed["raw_unit"]
                    items.append(parsed)
                desc_buffer.clear()
                continue

            # Check if this line is a wrapped continuation suffix of the previous item
            # (only when layout-mode placed e.g. "500g" or "Ambient)" right below item k,
            # and the next line starts a new numbered item or footer)
            if items and not desc_buffer and not re.match(r"^\d{1,3}\s+[A-Za-z]", line):
                prev_desc = items[-1]["supplier_item"]
                next_line = table_lines[idx + 1] if idx + 1 < len(table_lines) else ""
                next_has_serial_or_end = (
                    not next_line
                    or bool(re.match(r"^\d{1,3}\s+[A-Za-z]", next_line))
                    or bool(re.match(r"^[₹\s\d,.\-()%]+$", next_line))
                    or any(next_line.upper().startswith(fp) for fp in _FOOTER_PREFIXES)
                )
                if (
                    next_has_serial_or_end
                    and len(line) <= 45
                    and (prev_desc.endswith("(") or _CONTINUATION_SUFFIX_RE.match(line) or re.search(r"[A-Za-z]", line))
                    and not _HEADER_NOISE_RE.search(line)
                ):
                    merged_desc = f"{prev_desc} {line}".strip()
                    items[-1]["supplier_item"] = merged_desc
                    pack_ratio, unit_desc, packets, cost_per_packet, ui_unit, pack_divisor = cls._deduce_pack_ratio(
                        merged_desc,
                        items[-1]["invoiced_qty"],
                        items[-1].get("raw_unit") or "PKT",
                        items[-1]["billed_rate"],
                        items[-1]["line_total"],
                    )
                    items[-1]["pack_ratio"] = pack_ratio
                    items[-1]["unit_description"] = unit_desc
                    items[-1]["packets"] = packets
                    items[-1]["purchase_cost"] = cost_per_packet
                    items[-1]["ui_unit"] = ui_unit
                    items[-1]["pack_divisor"] = pack_divisor
                    continue

            # Otherwise, buffer text-bearing line as potential multi-line description prefix
            if not _HEADER_NOISE_RE.search(line) and re.search(r"[A-Za-z]", line):
                # If a brand-new numbered item begins, reset stale buffer
                if re.match(r"^\d{1,3}\s+[A-Za-z]", line):
                    desc_buffer = [line]
                elif len(desc_buffer) < 4:
                    desc_buffer.append(line)

        for it in items:
            it.pop("raw_unit", None)
        return items

    @classmethod
    def _match_row_patterns(cls, line: str, allow_simple_2num: bool = False) -> Optional[Dict[str, Any]]:
        for pat, has_hsn, has_gst in (
            (_TALLY_GST_ROW_RE, True, True),
            (_HSN_NO_GST_ROW_RE, True, False),
            (_STD_3NUM_ROW_RE, False, True),
        ):
            m = pat.match(line)
            if not m:
                continue
            gd = m.groupdict()
            qty = _to_float(gd.get("qty"))
            rate = _to_float(gd.get("rate"))
            amt = _to_float(gd.get("amt"))
            disc = _to_float(gd.get("disc")) if gd.get("disc") else 0.0
            gst = _to_float(gd.get("gst")) if (has_gst and gd.get("gst")) else 0.0
            unit_raw = (gd.get("unit") or gd.get("per") or "PKT").upper()
            hsn = gd.get("hsn") if has_hsn else None
            desc = (gd.get("desc") or "").strip()

            if qty <= 0 or amt <= 0:
                continue

            # Reject accidental header/address matches when HSN isn't present
            if not has_hsn:
                if _HEADER_NOISE_RE.search(desc):
                    continue
                expected = qty * rate * (1.0 - disc / 100.0)
                expected_gst = expected * (1.0 + gst / 100.0)
                tol = max(2.0, amt * 0.06)
                if abs(expected - amt) > tol and abs(expected_gst - amt) > tol:
                    continue

            return {
                "sl_num": gd.get("sl"),
                "raw_desc": desc,
                "raw_unit": unit_raw,
                "hsn_code": hsn,
                "tax_rate": gst,
                "invoiced_qty": qty,
                "billed_rate": rate,
                "line_total": round(amt, 2),
                "batch_number": f"INW-{get_ist_now().strftime('%m%d')}",
            }

        if allow_simple_2num:
            m2 = _SIMPLE_2NUM_ROW_RE.match(line)
            if m2:
                gd = m2.groupdict()
                desc = (gd.get("desc") or "").strip()
                qty = _to_float(gd.get("qty"))
                rate = _to_float(gd.get("rate"))
                if len(desc) > 3 and not _HEADER_NOISE_RE.search(desc) and qty > 0 and rate > 0:
                    return {
                        "sl_num": gd.get("sl"),
                        "raw_desc": desc,
                        "raw_unit": (gd.get("unit") or "PKT").upper(),
                        "hsn_code": None,
                        "tax_rate": 0.0,
                        "invoiced_qty": qty,
                        "billed_rate": rate,
                        "line_total": round(qty * rate, 2),
                        "batch_number": f"INW-{get_ist_now().strftime('%m%d')}",
                    }
        return None

    @staticmethod
    def _extract_round_off(lines: List[str]) -> float:
        for l in lines:
            if re.search(r"\bround(?:ed)?\s*off\b", l, re.IGNORECASE):
                m = re.search(r"(\(?-\)?\s*[\d,]+\.\d{1,2}|-?[\d,]+\.\d{1,2})\s*$", l)
                if m:
                    raw = m.group(1)
                    val = abs(_to_float(raw))
                    if "less" in l.lower() or "(-)" in raw or raw.strip().startswith("-"):
                        return round(-val, 2)
                    return round(val, 2)
        return 0.0

    @staticmethod
    def _extract_freight(lines: List[str]) -> float:
        for l in lines:
            if re.search(r"^(?:Freight|Delivery\s*Charges?|Transport(?:ation)?|Loading)\b", l, re.IGNORECASE):
                m = re.search(r"([\d,]+\.\d{1,2})\s*$", l)
                if m:
                    return round(_to_float(m.group(1)), 2)
        return 0.0

    @staticmethod
    def _extract_tax_total(lines: List[str]) -> float:
        total_tax = 0.0
        for l in lines:
            if re.match(r"^(?:IGST|CGST|SGST|UTGST)\b", l, re.IGNORECASE):
                m = re.search(r"([\d,]+\.\d{2})\s*$", l)
                if m:
                    total_tax += _to_float(m.group(1))
        return round(total_tax, 2)

    @staticmethod
    def _extract_grand_total(lines: List[str]) -> float:
        for l in reversed(lines):
            if re.match(r"^(?:Grand\s+)?Total\b", l, re.IGNORECASE):
                m = re.search(r"(?:₹|INR|Rs\.?)?\s*([\d,]+\.\d{2})\s*$", l, re.IGNORECASE)
                if m:
                    return round(_to_float(m.group(1)), 2)
        return 0.0

    @staticmethod
    def _normalize_date(raw_date: str) -> str:
        formats = [
            "%d-%b-%y", "%d-%b-%Y", "%d/%m/%Y", "%d/%m/%y",
            "%d-%m-%Y", "%d-%m-%y", "%Y-%m-%d", "%d.%m.%Y",
            "%d.%m.%y", "%d %b %Y", "%d %b %y", "%d-%B-%Y",
        ]
        for fmt in formats:
            try:
                dt = datetime.strptime(raw_date.strip(), fmt)
                return dt.strftime("%Y-%m-%d")
            except Exception:
                continue
        return str(get_ist_today())

    @classmethod
    def _parse_csv_lines(cls, lines: List[str]) -> List[Dict[str, Any]]:
        items = []
        reader = csv.reader(lines)
        for row in reader:
            if len(row) >= 3:
                desc = row[0].strip()
                if desc.lower() in ["item", "description", "product", "particulars", ""]:
                    continue
                try:
                    qty = _to_float(row[1])
                    rate = _to_float(row[2])
                    total = _to_float(row[3]) if len(row) > 3 else round(qty * rate, 2)
                    if qty <= 0:
                        continue
                    pack_ratio, unit_desc, packets, cost_per_packet, ui_unit, pack_divisor = cls._deduce_pack_ratio(
                        desc, qty, "PKT", rate, total
                    )
                    items.append({
                        "supplier_item": desc,
                        "hsn_code": None,
                        "tax_rate": 0.0,
                        "invoiced_qty": qty,
                        "billed_rate": rate,
                        "unit_description": unit_desc,
                        "pack_ratio": pack_ratio,
                        "packets": packets,
                        "purchase_cost": cost_per_packet,
                        "ui_unit": ui_unit,
                        "pack_divisor": pack_divisor,
                        "line_total": total,
                        "batch_number": f"INW-{get_ist_now().strftime('%m%d')}",
                    })
                except Exception:
                    continue
        for it in items:
            it.pop("raw_unit", None)
        return items

    @staticmethod
    def _deduce_pack_ratio(
        desc: str,
        qty: float,
        unit_str: str,
        rate: float,
        total: float,
    ) -> Tuple[float, str, float, float, str, float]:
        """
        Aligns billed unit + pack conversion cleanly with PurchaseBuilderModal & stock math:
        stock_qty = (billed_qty * units_per_pack) / pack_divisor
        """
        lower_desc = desc.lower()
        u = (unit_str or "PKT").upper().strip()
        is_kg_billed = u.startswith("KG")
        is_nos_billed = u.startswith(("NO", "PC", "PIECE"))

        pack_ratio = 1.0
        pack_divisor = 1.0
        ui_unit = "PACKET"
        unit_desc = "1 Packet"

        if is_kg_billed:
            ui_unit = "KG"
            if re.search(r"\b2\.5\s*kg", lower_desc) or "2.5" in lower_desc:
                pack_ratio = 2.5
                pack_divisor = 2.5
                unit_desc = "2.5 KG / Packet"
            elif re.search(r"\b2(?:\.0)?\s*kg", lower_desc):
                pack_ratio = 2.0
                pack_divisor = 2.0
                unit_desc = "2 KG / Packet"
            elif re.search(r"\b5(?:\.0)?\s*kg", lower_desc):
                pack_ratio = 5.0
                pack_divisor = 5.0
                unit_desc = "5 KG / Packet"
            elif re.search(r"\b500\s*g", lower_desc):
                pack_ratio = 0.5
                pack_divisor = 0.5
                unit_desc = "500g / Packet"
            else:
                pack_ratio = 1.0
                pack_divisor = 1.0
                unit_desc = "1 KG / Packet"
        elif is_nos_billed:
            if "tortilla" in lower_desc and qty >= 20 and rate < 25:
                ui_unit = "NOS"
                pack_ratio = 10.0
                pack_divisor = 10.0
                unit_desc = "10 Nos / Packet"
            elif ("sachet" in lower_desc or re.search(r"\b[89]\s*g\b", lower_desc)) and qty >= 50 and rate < 20:
                ui_unit = "NOS"
                pack_ratio = 1.0
                pack_divisor = 1.0
                unit_desc = "Sachet (NOS)"
            elif ("box" in lower_desc or "packaging" in lower_desc) and qty >= 50 and rate < 25:
                ui_unit = "NOS"
                pack_ratio = 100.0
                pack_divisor = 100.0
                unit_desc = "100 Nos / Pack"
            else:
                ui_unit = "PACKET"
                pack_ratio = 1.0
                pack_divisor = 1.0
                unit_desc = "1 Packet"
        else:
            ui_unit = "PACKET"
            pack_ratio = 1.0
            pack_divisor = 1.0
            unit_desc = f"1 {u.capitalize()}" if u else "1 Packet"

        packets = qty / pack_ratio if pack_ratio > 0 else qty
        packets = round(packets, 2)
        if float(packets).is_integer():
            packets = int(packets)

        cost_per_packet = round(total / packets, 2) if packets > 0 else rate
        return pack_ratio, unit_desc, packets, cost_per_packet, ui_unit, pack_divisor

    @classmethod
    def _normalize_for_match(cls, text: str) -> str:
        s = text.lower().replace('"', " inches ")
        s = re.sub(r"(\d+)\s*(?:g|gm|gms)\b", r"\1 gram", s)
        s = re.sub(r"(\d+(?:\.\d+)?)\s*(?:kgs?)\b", r"\1 kg", s)
        s = re.sub(r"[^\w\s.]", " ", s)
        tokens = []
        for tk in s.split():
            if tk in _SYNONYM_MAP:
                tokens.extend(_SYNONYM_MAP[tk].split())
            else:
                tokens.append(tk)
        return " ".join(tokens)

    @classmethod
    def _match_item_to_catalogue(cls, supplier_item: str, all_products: List[Product], cat_map: Dict[str, str]) -> Dict[str, Any]:
        cleaned_item = cls._normalize_for_match(supplier_item)
        item_tokens = set(cleaned_item.split())
        item_core = item_tokens - _BRAND_STOPWORDS

        best_prod = None
        best_score = 0.0

        for p in all_products:
            p_sku = (p.sku or "").lower()
            cleaned_p_name = cls._normalize_for_match(p.name or "")
            p_tokens = set(cleaned_p_name.split())
            p_core = p_tokens - _BRAND_STOPWORDS

            if p_sku in cleaned_item or cleaned_p_name in cleaned_item or cleaned_item in cleaned_p_name:
                score = 0.95
            else:
                common_tokens = item_tokens.intersection(p_tokens)
                common_core = item_core.intersection(p_core)
                # Prevent false brand-only matches (e.g. VKL Chilli Garlic != VKL Peri Peri)
                if not common_core:
                    continue
                core_ratio = len(common_core) / max(len(p_core), len(item_core), 1)
                token_score = len(common_tokens) / max(len(p_tokens), 1)
                seq_score = SequenceMatcher(None, cleaned_item, cleaned_p_name).ratio()
                score = (core_ratio * 0.45) + (token_score * 0.30) + (seq_score * 0.25)

            if score > best_score:
                best_score = score
                best_prod = p

        if best_score >= 0.55 and best_prod:
            cat_code = cat_map.get(best_prod.category_id, "VEG")
            return {
                "is_matched": True,
                "confidence": round(min(99.9, best_score * 100), 1),
                "product_id": best_prod.id,
                "sku": best_prod.sku,
                "product_name": best_prod.name,
                "suggested_category_code": cat_code,
                "suggested_sku": best_prod.sku,
            }

        suggested_cat = cls._infer_category(supplier_item)
        suggested_sku = cls._generate_suggested_sku(suggested_cat, all_products)
        return {
            "is_matched": False,
            "confidence": round(best_score * 100, 1),
            "product_id": None,
            "sku": None,
            "product_name": None,
            "suggested_category_code": suggested_cat,
            "suggested_sku": suggested_sku,
        }

    @staticmethod
    def _infer_category(item_name: str) -> str:
        name = item_name.lower()
        if any(w in name for w in ["chicken", "patty", "nugget", "popcorn", "momos", "tortilla", "meat", "wings"]):
            return "CHICKEN"
        if any(w in name for w in ["fries", "veg", "triangles", "corn", "paneer", "potato", "spring roll"]):
            return "VEG"
        if any(w in name for w in ["cheese", "mozzarella", "mozz", "slice", "cheddar", "dairy"]):
            return "CHEESE"
        if any(w in name for w in ["sauce", "mayo", "ketchup", "dip", "mustard", "tandoori"]):
            return "SAUCES"
        if any(w in name for w in ["box", "packaging", "cup", "wrap", "container", "kraft"]):
            return "PACKAGING"
        if any(w in name for w in ["syrup", "mojito", "crush", "beverage", "soda"]):
            return "MOJITOS"
        if any(w in name for w in ["breading", "powder", "sprinkler", "seasoning", "marinade", "mix"]):
            return "BREADING"
        if any(w in name for w in ["spice", "chilli", "turmeric", "pepper"]):
            return "SPICES"
        return "VEG"

    @staticmethod
    def _generate_suggested_sku(category_code: str, all_products: List[Product]) -> str:
        prefix = f"RAIS-{category_code[:3].upper()}-"
        existing_nums = []
        for p in all_products:
            if p.sku and p.sku.startswith(prefix):
                num_part = p.sku.replace(prefix, "")
                if num_part.isdigit():
                    existing_nums.append(int(num_part))
        next_num = max(existing_nums, default=0) + 1
        return f"{prefix}{next_num:02d}"
