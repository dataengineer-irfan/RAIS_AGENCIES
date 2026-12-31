import html as html_lib
import io
from datetime import date, datetime, timedelta
from decimal import Decimal
from PIL import Image, ImageDraw, ImageFont
from fastapi import APIRouter, Depends, Query, Response
from fastapi.responses import HTMLResponse
from sqlalchemy.orm import Session
from typing import List, Optional
from app.core.database import get_db
from app.models.user import User
from app.schemas.invoice import (
    InvoiceCreate, InvoiceUpdate, InvoiceResponse,
    InvoiceStatusUpdate
)
from app.services.billing_service import BillingService
from app.api.deps import get_current_user, require_operator_or_admin, require_any_authenticated, require_admin
from app.core.config import settings
from app.core.brand import RAIS_CREST_SVG, draw_rais_crest

router = APIRouter(prefix="/invoices", tags=["Invoices / Billing"])


def _fmt_qty(val) -> str:
    try:
        f = float(val or 0)
        return str(int(f)) if f.is_integer() else f"{f:g}"
    except Exception:
        return str(val)


def group_invoice_items_for_display(items) -> list:
    """Group items sharing combo_group_id into one customer-facing combo row.

    Strictly preserves real line totals for the combo while exposing ZERO individual
    item prices or rates on customer-facing outputs.
    """
    entries = []
    combo_buckets = {}
    for itm in (items or []):
        gid = (getattr(itm, "combo_group_id", None) or "").strip()
        if not gid:
            entries.append({"kind": "item", "item": itm})
            continue
        if gid not in combo_buckets:
            bucket = {
                "kind": "combo",
                "combo_group_id": gid,
                "combo_label": (getattr(itm, "combo_label", None) or "").strip() or "Combo Offer",
                "combo_qty": getattr(itm, "combo_qty", None) or 1,
                "total": 0.0,
                "members": [],
            }
            combo_buckets[gid] = bucket
            entries.append(bucket)
        bucket = combo_buckets[gid]
        desc = getattr(itm, "item_description", "Product") or "Product"
        pkg = getattr(itm, "packaging_unit", "PKT") or "PKT"
        if any(w in desc.upper() for w in ["BOX", "BUCKET", "CONTAINER"]) and "KG" in pkg.upper():
            pkg = "100 NOS"
        qty = getattr(itm, "quantity", 1)
        ltotal = float(getattr(itm, "line_total", 0) or 0)
        bucket["total"] = round(bucket["total"] + ltotal, 2)
        bucket["members"].append({
            "desc": desc,
            "qty": _fmt_qty(qty),
            "pkg": pkg,
        })

    for entry in entries:
        if entry["kind"] == "combo":
            try:
                c_qty = float(entry["combo_qty"] or 1)
                if c_qty <= 0:
                    c_qty = 1.0
            except Exception:
                c_qty = 1.0
            entry["combo_qty"] = c_qty
            entry["combo_qty_display"] = _fmt_qty(c_qty)
            entry["unit_rate"] = round(entry["total"] / c_qty, 2)
    return entries

@router.get("", response_model=List[InvoiceResponse])
def list_invoices(
    customer_id: Optional[str] = None,
    status: Optional[str] = None,
    search: Optional[str] = None,
    from_date: Optional[date] = None,
    to_date: Optional[date] = None,
    skip: int = Query(0, ge=0),
    limit: int = Query(100, ge=1, le=2000),
    include_items: bool = Query(False),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_any_authenticated)
):
    return BillingService.list_invoices(
        db=db,
        customer_id=customer_id,
        status=status,
        search=search,
        from_date=from_date,
        to_date=to_date,
        skip=skip,
        limit=limit,
        include_items=include_items
    )

@router.get("/{invoice_id}", response_model=InvoiceResponse)
def get_invoice(
    invoice_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_any_authenticated)
):
    return BillingService.get_invoice_by_id(db, invoice_id)

@router.post("", response_model=InvoiceResponse)
def create_invoice(
    data: InvoiceCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_operator_or_admin)
):
    inv = BillingService.create_invoice(
        db=db,
        data=data,
        user_id=current_user.id,
        username=current_user.username,
        user_role=current_user.role
    )
    return BillingService.get_invoice_by_id(db, inv.id)

@router.post("/{invoice_id}/issue", response_model=InvoiceResponse)
def issue_invoice(
    invoice_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_operator_or_admin)
):
    inv = BillingService.issue_invoice(db, invoice_id, user_id=current_user.id)
    return BillingService.get_invoice_by_id(db, inv.id)

@router.post("/{invoice_id}/status", response_model=InvoiceResponse)
def update_invoice_status(
    invoice_id: str,
    data: InvoiceStatusUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_operator_or_admin)
):
    inv = BillingService.cancel_or_void_invoice(
        db=db,
        invoice_id=invoice_id,
        target_status=data.status,
        reason=data.reason,
        user_id=current_user.id
    )
    return BillingService.get_invoice_by_id(db, inv.id)

@router.put("/{invoice_id}", response_model=InvoiceResponse)
def update_invoice(
    invoice_id: str,
    data: InvoiceUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_operator_or_admin)
):
    """
    Edit a generated invoice: change customer, dates, line items, quantities.
    Stock is automatically reconciled (restored for removed/reduced items, 
    deducted for added/increased items).
    Guard: Cannot edit if payments are already allocated.
    """
    inv = BillingService.update_invoice(
        db=db,
        invoice_id=invoice_id,
        data=data,
        user_id=current_user.id,
        username=current_user.username,
        user_role=current_user.role
    )
    return BillingService.get_invoice_by_id(db, inv.id)

@router.delete("/{invoice_id}")
def delete_invoice(
    invoice_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_operator_or_admin)
):
    return BillingService.delete_invoice(
        db=db,
        invoice_id=invoice_id,
        user_id=current_user.id,
        username=current_user.username,
        user_role=current_user.role
    )

@router.get("/{invoice_id}/print-html", response_class=HTMLResponse)
def get_printable_invoice(
    invoice_id: str,
    db: Session = Depends(get_db)
):
    inv = BillingService.get_invoice_by_id(db, invoice_id)

    # Calculate live Customer Total Ledger Balance and Breakdown
    cust_total_due = None
    if getattr(inv, 'customer_outstanding_balance', None) is not None:
        try:
            cust_total_due = Decimal(str(inv.customer_outstanding_balance))
        except Exception:
            cust_total_due = None

    if cust_total_due is None and inv.customer_id:
        try:
            from app.services.customer_service import CustomerService
            _, _, cust_bal = CustomerService.get_customer_balances(db, str(inv.customer_id))
            cust_total_due = Decimal(str(cust_bal or "0.00"))
        except Exception:
            cust_total_due = Decimal(str(inv.outstanding_amount or "0.00"))

    if cust_total_due is None:
        cust_total_due = Decimal(str(inv.outstanding_amount or "0.00"))

    inv_out = Decimal(str(inv.outstanding_amount or "0.00"))
    inv_total = Decimal(str(inv.total_amount or "0.00"))
    inv_status = str(inv.status or "").upper()
    is_gst_invoice = bool(getattr(inv, "tax_amount", 0) and Decimal(str(inv.tax_amount)) > Decimal("0.00"))
    doc_badge = "TAX INVOICE" if is_gst_invoice else "WHOLESALE BILL"
    doc_title_label = "Tax Invoice" if is_gst_invoice else "Wholesale Bill"
    received_amt = Decimal(str(getattr(inv, "received_amount", None) or inv.paid_amount or "0.00"))
    is_settled = (inv_status == 'PAID') or (received_amt > Decimal("0.00")) or (inv.paid_amount and inv.paid_amount > Decimal("0.00"))

    # Determine Previous Balance and Total Customer Outstanding Balance
    if is_settled:
        prev_balance = max(Decimal("0.00"), cust_total_due + received_amt - inv_total)
        total_customer_due = cust_total_due
    elif inv_status in ['ISSUED', 'PARTIALLY_PAID', 'OVERDUE']:
        prev_balance = max(Decimal("0.00"), cust_total_due - inv_out)
        total_customer_due = cust_total_due
    else:
        prev_balance = max(Decimal("0.00"), cust_total_due)
        total_customer_due = prev_balance + inv_out
    
    # Format created_at to IST (UTC+5:30) with date & short time
    created_str = str(inv.invoice_date)
    if inv.created_at:
        try:
            ist_time = inv.created_at + timedelta(hours=5, minutes=30)
            created_str = ist_time.strftime("%d-%b-%Y, %I:%M %p")
        except Exception:
            created_str = str(inv.invoice_date)

    # Seasonal greeting strip strictly driven by BILL date (inv.invoice_date), never today's date
    from app.core.seasonal_invoice import get_active_season, render_seasonal_strip_html
    _cust_code_up = (getattr(inv, "customer_code", "") or "").upper().strip()
    _cust_name_lo = (getattr(inv, "customer_name", "") or "").lower()
    _is_retail_cash = _cust_code_up in ("CUST-0044", "CUST-0051") or ("cash" in _cust_name_lo) or ("walk-in" in _cust_name_lo)
    active_season = get_active_season(getattr(inv, "invoice_date", None), is_retail=_is_retail_cash)
    seasonal_strip_html = render_seasonal_strip_html(active_season)

    # Render rich HTML invoice template for direct print / PDF generation
    # Calculate intelligent in-stock restock recommendation based on customer history (strictly NO PRICES)
    # Rule: during an active season, hide the companion/restock recommendation strip to keep 1-page fit.
    restock_banner = ""
    if active_season is None:
        try:
            from app.services.recommendation_service import RecommendationService
            exclude_pids = [str(getattr(itm, 'product_id', '')) for itm in (inv.items or []) if getattr(itm, 'product_id', None)]
            current_descs = [getattr(itm, 'item_description', '') for itm in (inv.items or []) if getattr(itm, 'item_description', None)]
            suggestion = RecommendationService.get_customer_restock_suggestion(
                db=db,
                customer_id=str(inv.customer_id),
                exclude_product_ids=exclude_pids,
                current_item_descriptions=current_descs
            )
            if suggestion:
                ctx_note = suggestion.get("context_note", "In Stock at Depot")
                p_name = suggestion.get("name", "Product")
                p_unit = suggestion.get("packaging_unit", "PACKET")
                p_img = suggestion.get("image_url", "https://rais-frontend.onrender.com/assets/products/boxes_display_pizza_burger.jpg")
                te_note = suggestion.get("telugu_note", "రాయచోటి డిపోలో తాజా స్టాక్ సిద్ధంగా ఉంది")
                import urllib.parse
                encoded_pname = urllib.parse.quote(p_name)
                restock_banner = f"""
            <div class="mt-5 p-3.5 bg-gradient-to-r from-amber-50/90 via-orange-50/50 to-amber-50/90 border border-amber-300 rounded-xl text-xs flex items-center justify-between gap-4 shadow-sm">
                <div class="flex items-center gap-3.5">
                    <div class="w-16 h-16 rounded-lg bg-white border border-amber-200 p-1 flex items-center justify-center shrink-0 shadow-sm overflow-hidden">
                        <img src="{p_img}" alt="{p_name}" class="w-full h-full object-contain" onerror="this.style.display='none'; this.nextElementSibling.style.display='block';" />
                        <span class="text-2xl hidden">📦</span>
                    </div>
                    <div>
                        <div class="flex items-center gap-1.5 mb-0.5">
                            <span class="px-2 py-0.5 bg-amber-200/90 text-amber-900 rounded font-black text-[9px] uppercase tracking-wider">🔥 Popular Companion</span>
                            <span class="text-[10px] font-bold text-amber-800">{ctx_note}</span>
                        </div>
                        <div class="font-black text-sm text-gray-900">{p_name}</div>
                        <div class="text-gray-600 text-[11px] font-medium flex items-center gap-2 mt-0.5">
                            <span>Pack: <strong class="text-gray-800">{p_unit}</strong></span>
                            <span>•</span>
                            <span class="text-emerald-700 font-bold">100% In Depot Stock</span>
                        </div>
                        <div class="text-[10px] text-amber-800/80 font-medium mt-0.5 italic">{te_note}</div>
                    </div>
                </div>
                <div class="text-right shrink-0">
                    <span class="px-3 py-1 bg-emerald-600 text-white text-[10px] font-bold rounded uppercase tracking-wider shadow-sm block text-center">Ready to Dispatch</span>
                    <a href="https://wa.me/919347453135?text=Hi%20RAIS%20Agencies%2C%20please%20add%20{encoded_pname}%20to%20our%20next%20delivery" target="_blank" rel="noopener noreferrer" class="text-[10px] text-emerald-700 hover:text-emerald-800 font-bold underline mt-1.5 inline-block">1-Tap WhatsApp Order</a>
                </div>
            </div>
            """
        except Exception:
            restock_banner = ""

    # Build single smart All-in-1 Store QR code cleanly offline
    import base64
    qr_target_url = settings.PUBLIC_CONNECT_URL
    qr_badge_label = "SCAN ME"
    qr_data_uri = ""
    try:
        import qrcode
        qr_obj = qrcode.QRCode(
            version=None,
            error_correction=qrcode.constants.ERROR_CORRECT_L,
            box_size=5,
            border=2,
        )
        qr_obj.add_data(qr_target_url)
        qr_obj.make(fit=True)
        qr_pil = qr_obj.make_image(fill_color="#0f172a", back_color="#ffffff")
        q_buf = io.BytesIO()
        qr_pil.save(q_buf, format="PNG")
        qr_data_uri = f"data:image/png;base64,{base64.b64encode(q_buf.getvalue()).decode('utf-8')}"
    except Exception:
        qr_data_uri = ""

    qr_box_html = f"""
    <div class="shrink-0 bg-white border border-emerald-300 rounded-xl p-2 text-center shadow-xs">
        <img src="{qr_data_uri}" alt="{qr_badge_label}" class="w-28 h-28 mx-auto object-contain" />
        <div class="text-[9px] font-black uppercase tracking-wider mt-1 text-emerald-700">{qr_badge_label}</div>
    </div>
    """ if qr_data_uri else ""

    gst_breakdown_html = f"""
                    <div class="flex justify-between text-gray-800 font-semibold pt-1 border-t border-gray-200 text-xs">
                        <span>Taxable Value (ITC Eligible):</span>
                        <span class="font-bold text-sm">₹{inv.taxable_amount:.2f}</span>
                    </div>
                    <div class="flex justify-between text-xs text-gray-500 pl-1.5">
                        <span>• CGST:</span>
                        <span>₹{(Decimal(str(inv.tax_amount)) / Decimal('2')):.2f}</span>
                    </div>
                    <div class="flex justify-between text-xs text-gray-500 pl-1.5">
                        <span>• SGST:</span>
                        <span>₹{(Decimal(str(inv.tax_amount)) / Decimal('2')):.2f}</span>
                    </div>
    """ if is_gst_invoice else ""

    items_rows = ""
    for idx, entry in enumerate(group_invoice_items_for_display(inv.items), 1):
        if entry["kind"] == "combo":
            c_label = html_lib.escape(entry["combo_label"])
            c_qty_str = entry["combo_qty_display"]
            c_rate = entry["unit_rate"]
            c_total = entry["total"]
            bullets = "".join(
                f'<div class="text-xs font-medium text-gray-700 leading-snug mt-0.5">'
                f'• {html_lib.escape(m["desc"])} <span class="text-gray-500 font-normal">({html_lib.escape(m["pkg"])})</span> × <strong class="text-gray-900">{html_lib.escape(m["qty"])}</strong>'
                f'</div>'
                for m in entry["members"]
            )
            items_rows += f"""
        <tr class="border-b border-gray-200 text-sm">
            <td class="py-2.5 text-center text-gray-500 font-mono text-xs align-top">{idx}</td>
            <td class="py-2.5 font-semibold text-gray-900 pl-1">
                <span>{c_label}</span> <span class="inline-block ml-1 px-1.5 py-0.5 rounded bg-amber-100 border border-amber-300 text-amber-900 text-[10px] font-extrabold uppercase">COMBO</span>
                <div class="mt-1 pl-2 border-l-2 border-gray-200">{bullets}</div>
            </td>
            <td class="py-2.5 text-center text-gray-700 font-medium text-xs font-mono align-top">COMBO</td>
            <td class="py-2.5 text-center text-gray-500 font-mono text-xs align-top">-</td>
            <td class="py-2.5 text-center font-bold font-mono text-gray-900 align-top">{c_qty_str}</td>
            <td class="py-2.5 text-right font-mono text-gray-800 align-top">₹{c_rate:.2f}</td>
            <td class="py-2.5 text-right text-gray-600 font-mono text-xs align-top">0.0%</td>
            <td class="py-2.5 text-right font-bold font-mono text-gray-900 pr-1 align-top">₹{c_total:.2f}</td>
        </tr>
        """
            continue

        itm = entry["item"]
        desc = getattr(itm, 'item_description', 'Product')
        pkg = getattr(itm, 'packaging_unit', 'PKT') or 'PKT'
        if any(w in desc.upper() for w in ["BOX", "BUCKET", "CONTAINER"]) and "KG" in pkg.upper():
            pkg = "100 NOS"
        hsn = getattr(itm, 'hsn_code', '-') or '-'
        qty = getattr(itm, 'quantity', 1)
        price = float(getattr(itm, 'unit_price', 0))
        disc = float(getattr(itm, 'discount_rate', 0) or 0)
        ltotal = float(getattr(itm, 'line_total', 0))
        is_ret = float(qty or 0) < 0 or ltotal < 0
        row_cls = "border-b border-rose-200 text-sm bg-rose-50" if is_ret else "border-b border-gray-200 text-sm"
        desc_cls = "text-rose-800" if is_ret else "text-gray-900"
        desc_badge = ' <span class="inline-block ml-1 px-1.5 py-0.5 rounded bg-rose-100 border border-rose-300 text-rose-700 text-[10px] font-extrabold uppercase">CREDIT</span>' if is_ret else ""
        qty_cls = "text-rose-700" if is_ret else "text-gray-900"
        ltotal_cls = "text-rose-700" if is_ret else "text-gray-900"
        ltotal_str = f"-₹{abs(ltotal):.2f} (CR)" if is_ret else f"₹{ltotal:.2f}"
        items_rows += f"""
        <tr class="{row_cls}">
            <td class="py-2.5 text-center {'text-rose-600 font-bold' if is_ret else 'text-gray-500'} font-mono text-xs">{idx}</td>
            <td class="py-2.5 font-semibold {desc_cls} pl-1">{desc}{desc_badge}</td>
            <td class="py-2.5 text-center {'text-rose-700' if is_ret else 'text-gray-700'} font-medium text-xs font-mono">{pkg}</td>
            <td class="py-2.5 text-center {'text-rose-600' if is_ret else 'text-gray-500'} font-mono text-xs">{hsn}</td>
            <td class="py-2.5 text-center font-bold font-mono {qty_cls}">{qty}</td>
            <td class="py-2.5 text-right font-mono {'text-rose-700' if is_ret else 'text-gray-800'}">₹{price:.2f}</td>
            <td class="py-2.5 text-right {'text-rose-600' if is_ret else 'text-gray-600'} font-mono text-xs">{disc:.1f}%</td>
            <td class="py-2.5 text-right font-bold font-mono {ltotal_cls} pr-1">{ltotal_str}</td>
        </tr>
        """

    html = f"""
    <!DOCTYPE html>
    <html lang="en">
    <head>
        <meta charset="UTF-8">
        <title>{doc_title_label} {inv.invoice_number} - RAIS Agencies</title>
        <meta property="og:title" content="RAIS AGENCIES — {doc_title_label} #{inv.invoice_number}">
        <meta property="og:description" content="Billed To: {inv.customer_name} • Total: ₹{inv.total_amount:.2f} • Date: {created_str}">
        <meta property="og:image" content="https://rais-backend.onrender.com/api/invoices/{inv.id}/image">
        <meta property="og:type" content="website">
        <meta name="twitter:card" content="summary_large_image">
        <script src="https://cdn.tailwindcss.com"></script>
        <style>
            @import url('https://fonts.googleapis.com/css2?family=Noto+Sans+Telugu:wght@600;700;800&family=Plus+Jakarta+Sans:wght@400;500;600;700;800;900&display=swap');
            body {{
                font-family: 'Plus Jakarta Sans', 'Noto Sans Telugu', 'Nirmala UI', -apple-system, BlinkMacSystemFont, sans-serif;
            }}
            .telugu-text {{
                font-family: 'Noto Sans Telugu', 'Nirmala UI', 'Gautami', sans-serif;
            }}
            @media print {{
                @page {{ size: A4 portrait; margin: 7mm; }}
                .no-print {{ display: none !important; }}
                body {{ print-color-adjust: exact !important; -webkit-print-color-adjust: exact !important; background: #ffffff !important; padding: 0 !important; }}
                .invoice-sheet {{ padding: 6px 12px !important; border: none !important; box-shadow: none !important; max-width: 100% !important; }}
                .invoice-sheet table {{ margin-top: 8px !important; margin-bottom: 8px !important; }}
                .invoice-sheet table td, .invoice-sheet table th {{ padding-top: 5px !important; padding-bottom: 5px !important; }}
                .invoice-sheet .my-6 {{ margin-top: 8px !important; margin-bottom: 8px !important; }}
                .invoice-sheet .my-3 {{ margin-top: 6px !important; margin-bottom: 6px !important; }}
                .invoice-sheet .mt-8 {{ margin-top: 10px !important; }}
                .invoice-sheet .pb-6 {{ padding-bottom: 8px !important; }}
                .invoice-sheet .pb-4 {{ padding-bottom: 8px !important; }}
                .invoice-sheet .p-4 {{ padding: 9px 12px !important; }}
                .invoice-sheet .p-3\\.5 {{ padding: 8px 10px !important; }}
                .invoice-sheet .pt-4 {{ padding-top: 8px !important; }}
                .invoice-sheet img.w-28 {{ width: 92px !important; height: 92px !important; }}
                .seasonal-strip {{ print-color-adjust: exact !important; -webkit-print-color-adjust: exact !important; break-inside: avoid !important; page-break-inside: avoid !important; margin: 6px 0 !important; padding: 6px 10px !important; flex-wrap: nowrap !important; gap: 8px !important; }}
                .seasonal-chip {{ print-color-adjust: exact !important; -webkit-print-color-adjust: exact !important; padding: 3px 8px !important; font-size: 9.5px !important; }}
            }}
        </style>
    </head>
    <body class="bg-gray-100 p-6 text-gray-800">
        <div id="standalone-action-bar" class="no-print max-w-4xl mx-auto mb-4 flex justify-between items-center">
            <a href="javascript:window.close()" class="px-4 py-2 bg-gray-600 text-white rounded text-sm hover:bg-gray-700">Close</a>
            <button onclick="window.print()" class="px-5 py-2 bg-emerald-600 text-white font-semibold rounded text-sm shadow hover:bg-emerald-700 flex items-center gap-1.5">
                <span>🖨️ Print / Save as PDF</span>
            </button>
        </div>
        <script>
            if (window.self !== window.top) {{
                var ab = document.getElementById('standalone-action-bar');
                if (ab) ab.style.display = 'none';
            }}
        </script>

        <div class="invoice-sheet max-w-4xl mx-auto bg-white p-8 rounded-lg shadow-md border border-gray-200">
            <!-- Header -->
            <div class="flex justify-between items-start border-b-2 border-gray-900 {'pb-4' if seasonal_strip_html else 'pb-6'}">
                <div>
                    <div class="flex items-center gap-3">
                        {RAIS_CREST_SVG}
                        <div>
                            <h1 class="text-2xl font-black tracking-wide text-gray-900">{settings.COMPANY_NAME}</h1>
                            <p class="text-xs font-bold uppercase tracking-widest text-amber-600">Central Frozen Food Depot • Rayachoty</p>
                        </div>
                    </div>
                    <p class="text-xs text-gray-600 mt-2">{settings.COMPANY_ADDRESS}</p>
                    <p class="text-xs text-gray-600 font-semibold">Order Desk: {settings.COMPANY_PHONE_PRIMARY} | {settings.COMPANY_PHONE_SECONDARY} &nbsp;•&nbsp; Email: {settings.COMPANY_EMAIL}</p>
                    <p class="text-xs font-bold text-emerald-700 mt-0.5">🌐 Website: <a href="{settings.PUBLIC_WEBSITE_URL}" target="_blank" rel="noopener noreferrer" class="underline hover:text-emerald-800">rais-agencies-rct.github.io</a></p>
                </div>
                <div class="text-right relative">
                    {('<div class="inline-block -rotate-6 px-3 py-0.5 border-2 border-emerald-600 text-emerald-700 font-black text-sm rounded mr-3 bg-emerald-50">PAID</div>' if inv.status == 'PAID' and total_customer_due <= Decimal('0.01') else '')}
                    <span class="inline-block px-3 py-1 bg-gray-900 text-white font-bold text-xs uppercase tracking-widest rounded mb-2">{doc_badge}</span>
                    <h2 class="text-xl font-bold font-mono text-gray-900">{inv.invoice_number}</h2>
                    <p class="text-xs text-gray-500 mt-1">Date & Time: <span class="font-medium text-gray-800">{created_str}</span></p>
                    <p class="text-xs text-gray-500">Due Date: <span class="font-medium text-gray-800">{getattr(inv, 'due_date', '-') or '-'}</span></p>
                    <span class="inline-block mt-2 px-2.5 py-0.5 rounded text-xs font-bold uppercase {'bg-emerald-100 text-emerald-800' if inv.status == 'PAID' else 'bg-amber-100 text-amber-800' if inv.status == 'PARTIALLY_PAID' else 'bg-blue-100 text-blue-800'}">
                        {inv.status}
                    </span>
                </div>
            </div>

            {seasonal_strip_html}

            <!-- Bill To -->
            <div class="grid grid-cols-2 gap-6 {'my-3 p-3.5' if seasonal_strip_html else 'my-6 p-4'} bg-gray-50 rounded border border-gray-200 text-xs">
                <div>
                    <h3 class="font-bold text-gray-500 uppercase tracking-wider mb-1">Billed To (Customer):</h3>
                    <p class="text-base font-bold text-gray-900">{inv.customer_name}</p>
                    {f'<p class="text-xs font-semibold text-gray-700 mt-0.5">Contact Person: <strong class="text-gray-900">{inv.customer_contact}</strong></p>' if getattr(inv, 'customer_contact', None) and inv.customer_contact.strip() and inv.customer_contact.strip().lower() != inv.customer_name.strip().lower() and inv.customer_contact.strip().lower() not in (inv.customer_name or "").lower() else ''}
                    <p class="text-gray-600 mt-0.5">{inv.customer_address}</p>
                    <p class="text-gray-600 mt-0.5">Phone: <span class="font-medium text-gray-800">{inv.customer_phone}</span></p>
                    {f'<p class="text-xs font-bold text-amber-800 mt-1">Party / Name: {inv.notes.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")}</p>' if getattr(inv, 'notes', None) and str(inv.notes).strip() else ''}
                </div>
                <div class="text-right flex flex-col justify-center">
                    <p class="text-gray-500">Customer Code: <span class="font-mono font-bold text-gray-800">{inv.customer_code}</span></p>
                    <p class="text-gray-500 mt-1">Terms: <span class="font-medium text-gray-800">{inv.payment_terms or 'Standard Wholesale'}</span></p>
                </div>
            </div>

            <!-- Items Table -->
            <table class="w-full text-left border-collapse my-6">
                <thead>
                    <tr class="border-b-2 border-gray-900 text-xs font-bold text-gray-700 uppercase tracking-wider bg-gray-50">
                        <th class="py-2.5 text-center w-10">#</th>
                        <th class="py-2.5 pl-1">Item Description & SKU</th>
                        <th class="py-2.5 text-center">Packaging</th>
                        <th class="py-2.5 text-center">HSN</th>
                        <th class="py-2.5 text-center">Qty</th>
                        <th class="py-2.5 text-right">Rate</th>
                        <th class="py-2.5 text-right">Disc %</th>
                        <th class="py-2.5 text-right pr-1">Total (₹)</th>
                    </tr>
                </thead>
                <tbody>
                    {items_rows}
                </tbody>
            </table>

            <!-- Summary & Settlement / QR -->
            <div class="grid grid-cols-12 gap-6 pt-4 border-t-2 border-gray-300">
                <div class="col-span-7 text-xs text-gray-600 flex flex-col justify-between">
                    {'<div class="p-3 bg-emerald-50 border border-emerald-300 rounded-lg space-y-1">'
                     '<div class="flex items-center justify-between pb-1 border-b border-emerald-200">'
                     '  <span class="font-bold text-emerald-800 uppercase tracking-wider text-[11px] flex items-center gap-1.5">'
                     '    ✓ PAYMENT SETTLEMENT CONFIRMED'
                     '  </span>'
                     f'  <span class="px-2 py-0.5 bg-emerald-200 text-emerald-900 rounded font-bold font-mono text-[10px] uppercase">{inv.payment_method or "CASH"}</span>'
                     '</div>'
                     f'<div class="flex justify-between pt-1"><span class="text-gray-700">Total Received / Settled:</span><span class="font-bold font-mono text-gray-900">₹{getattr(inv, "received_amount", None) or inv.paid_amount:.2f}</span></div>'
                     f'<div class="flex justify-between"><span class="text-gray-700">Applied to This Bill:</span><span class="font-bold font-mono text-emerald-700">₹{inv.paid_amount:.2f}</span></div>'
                     + (f'<div class="flex justify-between text-amber-800 font-semibold"><span>Adjusted to Past Dues / Bills:</span><span class="font-bold font-mono">₹{inv.applied_to_previous:.2f}</span></div>' if getattr(inv, 'applied_to_previous', None) and inv.applied_to_previous > 0 else '')
                     + (f'<div class="mt-1 pt-1 border-t border-emerald-200 text-[11px] font-bold text-emerald-800">✓ ALL DUES FULLY CLEARED (Advance Credit: ₹{abs(total_customer_due):.2f})</div>' if total_customer_due < Decimal("-0.01") else (f'<div class="mt-1 pt-1 border-t border-emerald-200 text-[11px] font-bold text-emerald-800">✓ ALL DUES FULLY CLEARED (Current Ledger: ₹0.00)</div>' if total_customer_due <= Decimal("0.01") else f'<div class="mt-1 pt-1 border-t border-amber-200 text-[11px] font-bold text-amber-800">Remaining Ledger Balance: ₹{total_customer_due:.2f}</div>'))
                     + '</div>'
                     if (inv.status == 'PAID' or (getattr(inv, 'received_amount', None) and inv.received_amount > 0)) else
                     f'''<div>
                     <h4 class="font-bold text-gray-800 uppercase tracking-wider mb-1">Bank & UPI Settlement:</h4>
                     <p>UPI ID: <span class="font-mono font-bold text-gray-900">9347453135@ybl</span> (RAIS Agencies)</p>
                     <p class="mt-1">For direct orders & accounts support: <span class="font-bold">9347453135 / 9573261696</span></p>
                     <p class="mt-2 text-[11px] font-semibold text-emerald-700">{'✓ Wholesale GST Status: Intra-State AP Registered' if is_gst_invoice else '✓ Direct Wholesale Supply Rate • Standard Wholesale Pricing'}</p>
                     <div class="mt-2.5 p-2.5 bg-amber-50/90 border border-amber-300 rounded-lg text-xs space-y-1">
                         <div class="font-black text-amber-950 uppercase tracking-wider text-[10px] flex items-center justify-between border-b border-amber-200 pb-1">
                             <span>📋 Driver & Counter Collection Slip</span>
                             <span class="px-1.5 py-0.2 bg-amber-200/80 text-amber-900 rounded font-bold font-mono text-[9px]">{inv.customer_code}</span>
                         </div>
                         <div class="flex justify-between text-[11px] text-gray-700 pt-0.5">
                             <span>Current Bill Due:</span>
                             <span class="font-mono font-bold text-gray-900">₹{inv_out:.2f}</span>
                         </div>
                         <div class="flex justify-between text-[11px] text-gray-700">
                             <span>Previous Overdue Ledger:</span>
                             <span class="font-mono font-bold text-amber-900">₹{prev_balance:.2f}</span>
                         </div>
                         <div class="flex justify-between text-xs font-black text-rose-900 pt-1 border-t border-amber-300">
                             <span>Total Due to Collect:</span>
                             <span class="font-mono text-sm font-black text-rose-700">₹{total_customer_due:.2f}</span>
                         </div>
                     </div>
                     <p class="mt-2 italic text-gray-600 font-semibold">{f"Thank you, {str(inv.notes).strip() if (inv.customer_name or '').strip().lower() == 'cash account' and getattr(inv, 'notes', None) and str(inv.notes).strip() else (inv.customer_name or 'Valued Customer')} — We value your business!"}</p>
                     </div>'''}
                </div>

                <div class="col-span-5 text-sm space-y-1.5 font-mono">
                    <div class="flex justify-between text-gray-600">
                        <span>Subtotal:</span>
                        <span>₹{inv.subtotal:.2f}</span>
                    </div>
                    {f'<div class="flex justify-between text-emerald-600"><span>Discount:</span><span>-₹{inv.discount_amount:.2f}</span></div>' if inv.discount_amount > 0 else ''}
                    {gst_breakdown_html}
                    <div class="flex justify-between text-base font-bold text-gray-900 border-t border-b-2 border-gray-900 py-1.5 font-sans">
                        <span>{'Invoice Grand Total:' if is_gst_invoice else 'BILL TOTAL:'}</span>
                        <span class="font-mono font-black">₹{inv.total_amount:.2f}</span>
                    </div>
                    {f'<div class="flex justify-between text-xs text-emerald-700 pt-1 font-semibold"><span>Amount Received on Bill:</span><span>₹{inv.received_amount:.2f}</span></div>' if getattr(inv, 'received_amount', None) and inv.received_amount > 0 else f'<div class="flex justify-between text-xs text-emerald-700 pt-1 font-semibold"><span>Paid on this Bill:</span><span>₹{inv.paid_amount:.2f}</span></div>' if inv.paid_amount > 0 else ''}
                    {f'<div class="flex justify-between text-xs text-sky-700 font-semibold"><span>Past Dues Cleared:</span><span>₹{inv.applied_to_previous:.2f}</span></div>' if getattr(inv, 'applied_to_previous', None) and inv.applied_to_previous > 0 else ''}
                    <div class="flex justify-between text-xs text-gray-700 pt-0.5">
                        <span>This Bill Balance Due:</span>
                        <span class="font-mono font-bold text-gray-900">₹{inv_out:.2f}</span>
                    </div>
                    <div class="flex justify-between text-xs text-amber-800 font-medium">
                        <span>Previous Ledger Balance:</span>
                        <span class="font-mono font-bold">₹{prev_balance:.2f}</span>
                    </div>
                    {f'''
                    <div class="flex justify-between items-center text-sm font-black text-rose-800 bg-rose-50 border-2 border-rose-300 p-2.5 rounded-lg font-sans mt-2 shadow-sm">
                        <div>
                            <div class="uppercase tracking-wider text-[11px] text-rose-900 font-black">Total Outstanding Balance:</div>
                            <div class="text-[9px] font-medium text-rose-600">(This Bill + Previous Unpaid Dues)</div>
                        </div>
                        <span class="font-mono text-base font-black text-rose-700">₹{total_customer_due:.2f}</span>
                    </div>
                    ''' if total_customer_due > Decimal("0.01") else '''
                    <div class="flex justify-between items-center text-xs font-black text-emerald-800 bg-emerald-50 border border-emerald-300 p-2.5 rounded-lg font-sans mt-2 shadow-sm">
                        <span class="uppercase tracking-wider text-[10px]">Total Outstanding Balance:</span>
                        <span class="font-mono text-xs font-bold text-emerald-700">₹0.00 (All Dues Cleared)</span>
                    </div>
                    '''}
                </div>
            </div>

            {restock_banner}

            <!-- Dark Navy Hero 1-QR Bar -->
            <div class="mt-8 p-4 rounded-xl bg-slate-900 text-white border border-amber-400/70 flex items-center justify-between gap-4">
                <div class="space-y-2">
                    <div>
                        <div class="text-base font-extrabold text-white tracking-tight">Scan once: order, rate, follow</div>
                        <div class="text-xs font-bold text-amber-300">ఒకే స్కాన్: ఆర్డర్ &nbsp;•&nbsp; రేటింగ్ &nbsp;•&nbsp; ఫాలో &nbsp;•&nbsp; కేటలాగ్</div>
                    </div>
                    <div class="flex flex-wrap items-center gap-3 pt-0.5 text-[10px] font-bold text-slate-300">
                        <span class="inline-flex items-center gap-1"><span class="w-5 h-5 rounded-full bg-green-500 text-white inline-flex items-center justify-center">W</span>WhatsApp</span>
                        <span class="inline-flex items-center gap-1"><span class="w-5 h-5 rounded-full bg-red-500 text-white inline-flex items-center justify-center">G</span>Google</span>
                        <span class="inline-flex items-center gap-1"><span class="w-5 h-5 rounded-full bg-pink-600 text-white inline-flex items-center justify-center">IG</span>Instagram</span>
                        <span class="inline-flex items-center gap-1"><span class="w-5 h-5 rounded-full bg-red-600 text-white inline-flex items-center justify-center">▶</span>YouTube</span>
                        <span class="inline-flex items-center gap-1"><span class="w-5 h-5 rounded-full bg-blue-600 text-white inline-flex items-center justify-center">f</span>Facebook</span>
                        <span class="inline-flex items-center gap-1"><span class="w-5 h-5 rounded-full bg-sky-600 text-white inline-flex items-center justify-center">⊞</span>100+ Items</span>
                    </div>
                    <div class="text-xs font-bold text-slate-300">{settings.PUBLIC_WEBSITE_URL.replace('https://', '')}</div>
                </div>
                {qr_box_html}
            </div>

            <!-- Footer Signatures & Cold-Chain Rule -->
            <div class="mt-8 pt-4 text-xs text-gray-700 border-t border-gray-300 space-y-2">
                <div class="font-semibold text-gray-700">-18°C Deep-Freeze Cold-Chain Depot • Daily Dispatch (11 AM &amp; 5 PM)</div>
                <div class="flex justify-between items-end pt-1">
                    <div>
                        <p class="font-semibold text-gray-800">Delivered by: __________________ &nbsp;&nbsp; Received by: __________________</p>
                        <p class="text-[11px] text-gray-600 mt-1">Report damaged or thawed goods at delivery / within 2 hours.</p>
                    </div>
                    <div class="text-right">
                        <p class="font-bold text-gray-900">For RAIS AGENCIES — Authorised Signatory</p>
                    </div>
                </div>
            </div>
        </div>
    </body>
    </html>
    """
    return HTMLResponse(content=html)


@router.get("/{invoice_id}/image")
def get_invoice_image(
    invoice_id: str,
    db: Session = Depends(get_db)
):
    inv = BillingService.get_invoice_by_id(db, invoice_id)
    
    # Format date & short time in IST
    created_str = str(inv.invoice_date)
    if inv.created_at:
        try:
            ist_time = inv.created_at + timedelta(hours=5, minutes=30)
            created_str = ist_time.strftime("%d-%b-%Y, %I:%M %p")
        except Exception:
            created_str = str(inv.invoice_date)

    items = list(inv.items) if inv.items else []
    grouped_items = group_invoice_items_for_display(items)

    # Dynamic sizing based on item rows + combo sub-lines + restock recommendation strip
    width = 800
    row_height = 34
    combo_sub_h = 18
    if grouped_items:
        table_rows_h = sum(
            row_height + (len(g["members"]) * combo_sub_h) + 6 if g["kind"] == "combo" else row_height
            for g in grouped_items
        )
    else:
        table_rows_h = row_height
    
    suggestion = None
    try:
        from app.services.recommendation_service import RecommendationService
        exclude_pids = [str(getattr(itm, 'product_id', '')) for itm in items if getattr(itm, 'product_id', None)]
        current_descs = [getattr(itm, 'item_description', '') for itm in items if getattr(itm, 'item_description', None)]
        suggestion = RecommendationService.get_customer_restock_suggestion(
            db=db,
            customer_id=str(inv.customer_id),
            exclude_product_ids=exclude_pids,
            current_item_descriptions=current_descs
        )
    except Exception:
        suggestion = None

    rec_strip_h = 50 if suggestion else 0
    notes_extra_h = 18 if (getattr(inv, 'notes', None) and str(inv.notes).strip()) else 0
    height = 612 + table_rows_h + rec_strip_h + notes_extra_h
    
    img = Image.new("RGB", (width, height), color=(255, 255, 255))
    draw = ImageDraw.Draw(img)

    def load_font(size, bold=False):
        candidates = ["arial.ttf", "DejaVuSans-Bold.ttf" if bold else "DejaVuSans.ttf", "calibri.ttf", "segoeui.ttf"]
        for c in candidates:
            try:
                return ImageFont.truetype(c, size)
            except Exception:
                pass
        return ImageFont.load_default()

    f_title = load_font(24, bold=True)
    f_sub = load_font(12)
    f_bold = load_font(12, bold=True)
    f_regular = load_font(11)
    f_mono = load_font(12, bold=True)
    f_small = load_font(10)

    # 1. Header Banner (Navy + Gold Accent)
    draw.rectangle([(0, 0), (width, 134)], fill=(15, 23, 42))
    draw.rectangle([(0, 130), (width, 134)], fill=(245, 158, 11))

    # Circular Navy + Gold-Crown Crest
    draw_rais_crest(draw, cx=48, cy=34, r=18, font=f_bold)
    draw.text((74, 19), settings.COMPANY_NAME, fill=(245, 158, 11), font=f_title)
    draw.text((30, 54), settings.COMPANY_TAGLINE, fill=(148, 163, 184), font=f_sub)
    draw.text((30, 74), settings.COMPANY_ADDRESS, fill=(203, 213, 225), font=f_small)
    draw.text((30, 91), f"Order Desk: +91 {settings.COMPANY_PHONE_PRIMARY} | {settings.COMPANY_PHONE_SECONDARY}  •  Email: {settings.COMPANY_EMAIL}", fill=(203, 213, 225), font=f_small)
    draw.text((30, 108), "Website: rais-agencies-rct.github.io", fill=(125, 211, 252), font=f_bold)

    # Invoice Meta Box (Header Right)
    doc_badge = "TAX INVOICE" if (getattr(inv, "tax_amount", 0) and Decimal(str(inv.tax_amount)) > Decimal("0.00")) else "WHOLESALE BILL"
    draw.rectangle([(width - 240, 16), (width - 30, 118)], fill=(30, 41, 59), outline=(51, 65, 85))
    draw.text((width - 225, 24), doc_badge, fill=(248, 250, 252), font=f_bold)
    draw.text((width - 225, 44), f"#{inv.invoice_number}", fill=(245, 158, 11), font=f_mono)
    draw.text((width - 225, 64), f"Date: {created_str}", fill=(148, 163, 184), font=f_small)
    status_color = (16, 185, 129) if inv.status == "PAID" else (245, 158, 11)
    draw.text((width - 225, 86), f"STATUS: {inv.status}", fill=status_color, font=f_bold)

    # 2. Customer Info Card
    cust_box_h = 80 + notes_extra_h
    draw.rectangle([(30, 146), (width - 30, 146 + cust_box_h)], fill=(248, 250, 252), outline=(226, 232, 240))
    draw.text((45, 156), "BILLED TO (CUSTOMER):", fill=(100, 116, 139), font=f_small)
    c_biz = (inv.customer_name or "Customer").strip()
    c_person = (getattr(inv, "customer_contact", None) or "").strip()
    c_display = f"{c_biz} ({c_person})" if (c_person and c_person.lower() not in c_biz.lower()) else c_biz
    draw.text((45, 173), c_display[:58], fill=(15, 23, 42), font=f_bold)
    c_addr = (getattr(inv, "customer_address", None) or "").strip()
    meta_parts = [f"Phone: {inv.customer_phone or '-'}", f"Code: {inv.customer_code or '-'}"]
    if c_addr:
        meta_parts.append(c_addr[:36].rstrip(", "))
    else:
        meta_parts.append(f"Terms: {inv.payment_terms or 'Standard'}")
    draw.text((45, 193), "  •  ".join(meta_parts), fill=(71, 85, 105), font=f_regular)
    if notes_extra_h:
        draw.text((45, 212), f"Party / Name: {str(inv.notes).strip()[:65]}", fill=(180, 83, 9), font=f_bold)

    # 3. Items Table
    tbl_y = 146 + cust_box_h + 14
    tbl_right = width - 48  # 752px (18px clean padding inside 770px table boundary)

    def draw_right(x, y, text, fill, font):
        try:
            bbox = draw.textbbox((0, 0), text, font=font)
            w = bbox[2] - bbox[0]
            draw.text((x - w, y), text, fill=fill, font=font)
        except Exception:
            draw.text((x - 80, y), text, fill=fill, font=font)

    draw.rectangle([(30, tbl_y), (width - 30, tbl_y + 30)], fill=(15, 23, 42))
    draw.text((42, tbl_y + 8), "#", fill=(248, 250, 252), font=f_bold)
    draw.text((76, tbl_y + 8), "ITEM DESCRIPTION", fill=(248, 250, 252), font=f_bold)
    draw.text((385, tbl_y + 8), "UNIT", fill=(248, 250, 252), font=f_bold)
    draw_right(535, tbl_y + 8, "QTY", fill=(248, 250, 252), font=f_bold)
    draw_right(635, tbl_y + 8, "RATE (₹)", fill=(248, 250, 252), font=f_bold)
    draw_right(tbl_right, tbl_y + 8, "TOTAL (₹)", fill=(248, 250, 252), font=f_bold)

    cur_y = tbl_y + 30
    if grouped_items:
        for idx, entry in enumerate(grouped_items, 1):
            if entry["kind"] == "combo":
                sub_count = len(entry["members"])
                c_row_h = row_height + (sub_count * combo_sub_h) + 6
                bg = (255, 255, 255) if idx % 2 == 1 else (248, 250, 252)
                draw.rectangle([(30, cur_y), (width - 30, cur_y + c_row_h)], fill=bg)
                draw.line([(30, cur_y + c_row_h), (width - 30, cur_y + c_row_h)], fill=(241, 245, 249))
                draw.text((42, cur_y + 9), str(idx), fill=(100, 116, 139), font=f_regular)
                c_lbl = entry["combo_label"][:30] + ("..." if len(entry["combo_label"]) > 30 else "")
                draw.text((76, cur_y + 9), f"{c_lbl} (COMBO)", fill=(30, 41, 59), font=f_bold)
                draw.text((385, cur_y + 9), "COMBO", fill=(100, 116, 139), font=f_regular)
                draw_right(535, cur_y + 9, str(entry["combo_qty_display"]), fill=(15, 23, 42), font=f_bold)
                draw_right(635, cur_y + 9, f"₹{entry['unit_rate']:.2f}", fill=(71, 85, 105), font=f_regular)
                draw_right(tbl_right, cur_y + 9, f"₹{entry['total']:.2f}", fill=(15, 23, 42), font=f_bold)
                sub_y = cur_y + 30
                for mem in entry["members"]:
                    m_name = mem["desc"][:46] + ("..." if len(mem["desc"]) > 46 else "")
                    draw.text((88, sub_y), f"• {m_name} ({mem['pkg']}) x {mem['qty']}", fill=(71, 85, 105), font=f_regular)
                    sub_y += combo_sub_h
                cur_y += c_row_h
                continue

            itm = entry["item"]
            bg = (255, 255, 255) if idx % 2 == 1 else (248, 250, 252)
            draw.rectangle([(30, cur_y), (width - 30, cur_y + row_height)], fill=bg)
            draw.line([(30, cur_y + row_height), (width - 30, cur_y + row_height)], fill=(241, 245, 249))

            draw.text((42, cur_y + 9), str(idx), fill=(100, 116, 139), font=f_regular)
            desc = itm.item_description[:36] + ("..." if len(itm.item_description) > 36 else "")
            draw.text((76, cur_y + 9), desc, fill=(30, 41, 59), font=f_bold)
            pkg = str(itm.packaging_unit or "PKT")[:13]
            draw.text((385, cur_y + 9), pkg, fill=(100, 116, 139), font=f_regular)
            draw_right(535, cur_y + 9, str(itm.quantity), fill=(15, 23, 42), font=f_bold)
            draw_right(635, cur_y + 9, f"₹{itm.unit_price:.2f}", fill=(71, 85, 105), font=f_regular)
            draw_right(tbl_right, cur_y + 9, f"₹{itm.line_total:.2f}", fill=(15, 23, 42), font=f_bold)
            cur_y += row_height
    else:
        draw.rectangle([(30, cur_y), (width - 30, cur_y + row_height)], fill=(255, 255, 255))
        draw.text((76, cur_y + 9), "Wholesale frozen foods & supplies", fill=(30, 41, 59), font=f_bold)
        draw_right(535, cur_y + 9, "1", fill=(15, 23, 42), font=f_bold)
        draw_right(tbl_right, cur_y + 9, f"₹{inv.total_amount:.2f}", fill=(15, 23, 42), font=f_bold)
        cur_y += row_height

    # 3b. In-Stock Restock Strip on Image Card (strictly NO PRICES & DejaVu-safe glyphs)
    if suggestion:
        cur_y += 10
        strip_h = 40
        draw.rectangle([(30, cur_y), (width - 30, cur_y + strip_h)], fill=(254, 243, 199), outline=(251, 191, 36))
        ctx_tag = (suggestion.get("context_note") or "In Stock at Depot").upper()
        p_name = (suggestion.get("name") or "Product")[:34]
        p_unit = suggestion.get("packaging_unit") or "PACKET"
        draw.text((44, cur_y + 5), f"POPULAR COMPANION • {ctx_tag}", fill=(180, 83, 9), font=f_small)
        draw.text((44, cur_y + 20), f"{p_name} ({p_unit})", fill=(15, 23, 42), font=f_bold)
        draw.rectangle([(width - 172, cur_y + 8), (width - 42, cur_y + strip_h - 8)], fill=(5, 150, 105))
        draw.text((width - 160, cur_y + 13), "IN DEPOT STOCK", fill=(255, 255, 255), font=f_small)
        cur_y += strip_h

    # 4. Summary & Settlement / UPI Cards
    cur_y += 15
    box_h = 172
    sum_right = width - 48  # 752px
    left_right = 412        # 18px inner padding inside left card (430 - 18)

    # Calculate customer overall balance and prior balance
    cust_total_due = None
    if getattr(inv, 'customer_outstanding_balance', None) is not None:
        try:
            cust_total_due = Decimal(str(inv.customer_outstanding_balance))
        except Exception:
            cust_total_due = None

    if cust_total_due is None and inv.customer_id:
        try:
            from app.services.customer_service import CustomerService
            _, _, cust_bal = CustomerService.get_customer_balances(db, str(inv.customer_id))
            cust_total_due = Decimal(str(cust_bal or "0.00"))
        except Exception:
            cust_total_due = Decimal(str(inv.outstanding_amount or "0.00"))

    if cust_total_due is None:
        cust_total_due = Decimal(str(inv.outstanding_amount or "0.00"))

    inv_out = Decimal(str(inv.outstanding_amount or "0.00"))
    inv_total = Decimal(str(inv.total_amount or "0.00"))
    inv_status = str(inv.status or "").upper()
    received_amt = Decimal(str(getattr(inv, "received_amount", None) or inv.paid_amount or "0.00"))
    applied_to_prev = Decimal(str(getattr(inv, "applied_to_previous", None) or "0.00"))
    is_settled = (inv_status == 'PAID') or (received_amt > Decimal("0.00")) or (inv.paid_amount and inv.paid_amount > Decimal("0.00"))
    applied_to_curr = min(inv_total, received_amt if received_amt > Decimal("0.00") else (inv.paid_amount or inv_total))

    if is_settled:
        prev_balance = max(Decimal("0.00"), cust_total_due + received_amt - inv_total)
    else:
        prev_balance = max(Decimal("0.00"), cust_total_due - inv_out)
    total_obligation = inv_total + prev_balance

    # Left Box
    draw.rectangle([(30, cur_y), (430, cur_y + box_h)], fill=(240, 253, 244), outline=(134, 239, 172))
    if is_settled:
        # Header
        draw.text((48, cur_y + 12), "PAYMENT RECEIVED & VERIFIED", fill=(21, 128, 61), font=f_bold)
        mode_text = (inv.payment_method or "UPI").upper()
        draw.rectangle([(346, cur_y + 10), (412, cur_y + 26)], fill=(220, 252, 231), outline=(134, 239, 172))
        draw.text((356, cur_y + 12), mode_text, fill=(22, 101, 52), font=f_small)
        draw.line([(44, cur_y + 34), (416, cur_y + 34)], fill=(187, 247, 208))

        is_cleared = cust_total_due <= Decimal("0.01")
        if is_cleared:
            draw.text((48, cur_y + 54), f"Paid ₹{received_amt:.2f} via {mode_text}", fill=(6, 95, 70), font=f_title)
            draw.text((48, cur_y + 82), "Received by: RAIS AGENCIES (Rayachoty Depot)", fill=(51, 65, 85), font=f_regular)
            draw.text((48, cur_y + 100), "Save UPI 9347453135@ybl for future digital orders", fill=(100, 116, 139), font=f_small)
        else:
            # Primary UPI ID & Official Settlement Channel
            draw.text((48, cur_y + 54), "9347453135@ybl", fill=(15, 23, 42), font=f_title)
            draw.text((48, cur_y + 80), "Payee: RAIS AGENCIES (Rayachoty Depot)", fill=(51, 65, 85), font=f_regular)
            draw.text((48, cur_y + 98), "GPay • PhonePe • Paytm • BHIM | Instant Receipt Credit", fill=(5, 150, 105), font=f_regular)

        # Bottom Status Pill
        pill_fill = (220, 252, 231) if is_cleared else (254, 243, 199)
        pill_out = (134, 239, 172) if is_cleared else (253, 230, 138)
        draw.rectangle([(44, cur_y + 124), (416, cur_y + 158)], fill=pill_fill, outline=pill_out)
        if is_cleared:
            adv_txt = f" (Advance Credit: ₹{abs(cust_total_due):.2f})" if cust_total_due < Decimal("-0.01") else " (Current Balance: ₹0.00)"
            draw.text((54, cur_y + 135), f"ALL DUES FULLY CLEARED{adv_txt}", fill=(21, 128, 61), font=f_bold)
        else:
            draw.text((54, cur_y + 135), "Remaining Due for Next Settlement:", fill=(146, 64, 14), font=f_bold)
            draw_right(406, cur_y + 135, f"₹{cust_total_due:.2f}", fill=(146, 64, 14), font=f_mono)
    else:
        draw.text((48, cur_y + 12), "OFFICIAL UPI SETTLEMENT", fill=(21, 128, 61), font=f_bold)
        draw.line([(44, cur_y + 34), (416, cur_y + 34)], fill=(187, 247, 208))
        draw.text((48, cur_y + 54), "9347453135@ybl", fill=(15, 23, 42), font=f_title)
        draw.text((48, cur_y + 80), "Payee: RAIS AGENCIES", fill=(51, 65, 85), font=f_regular)
        draw.text((48, cur_y + 98), "GPay / PhonePe / Paytm: 9347453135", fill=(71, 85, 105), font=f_regular)
        draw.rectangle([(44, cur_y + 124), (416, cur_y + 158)], fill=(254, 243, 199), outline=(253, 230, 138))
        draw.text((54, cur_y + 135), "Driver Collection / Total Due:", fill=(146, 64, 14), font=f_bold)
        draw_right(406, cur_y + 135, f"₹{cust_total_due:.2f}", fill=(146, 64, 14), font=f_mono)

    # Totals Box (Right)
    draw.rectangle([(440, cur_y), (width - 30, cur_y + box_h)], fill=(248, 250, 252), outline=(226, 232, 240))
    draw.text((455, cur_y + 10), "Subtotal:", fill=(100, 116, 139), font=f_regular)
    draw_right(sum_right, cur_y + 10, f"₹{inv.subtotal:.2f}", fill=(30, 41, 59), font=f_bold)

    # Dark Card for Invoice Total
    draw.rectangle([(450, cur_y + 30), (width - 40, cur_y + 58)], fill=(15, 23, 42))
    draw.text((462, cur_y + 38), "INVOICE TOTAL:", fill=(245, 158, 11), font=f_bold)
    draw_right(width - 52, cur_y + 38, f"₹{inv.total_amount:.2f}", fill=(255, 255, 255), font=f_mono)

    due_color = (225, 29, 72) if cust_total_due > Decimal("0.01") else (5, 150, 105)

    if is_settled:
        if prev_balance > Decimal("0.01"):
            # Option 1 Waterfall
            draw.text((455, cur_y + 76), "Prior Past Due Balance:", fill=(180, 83, 9), font=f_regular)
            draw_right(sum_right, cur_y + 76, f"+₹{prev_balance:.2f}", fill=(180, 83, 9), font=f_bold)

            draw.text((455, cur_y + 94), "Total Account Obligation:", fill=(51, 65, 85), font=f_regular)
            draw_right(sum_right, cur_y + 94, f"₹{total_obligation:.2f}", fill=(15, 23, 42), font=f_bold)

            draw.text((455, cur_y + 112), "Total Payment Received:", fill=(21, 128, 61), font=f_regular)
            draw_right(sum_right, cur_y + 112, f"-₹{received_amt:.2f}", fill=(21, 128, 61), font=f_bold)

            draw.line([(450, cur_y + 128), (width - 40, cur_y + 128)], fill=(226, 232, 240))
            draw.text((455, cur_y + 140), "TOTAL BALANCE DUE:", fill=due_color, font=f_bold)
            draw_right(sum_right, cur_y + 140, f"₹{cust_total_due:.2f}" if cust_total_due > Decimal("0.01") else "₹0.00 (Cleared)", fill=due_color, font=f_mono)
        else:
            draw.text((455, cur_y + 80), "Total Payment Received:", fill=(21, 128, 61), font=f_regular)
            draw_right(sum_right, cur_y + 80, f"-₹{received_amt:.2f}", fill=(21, 128, 61), font=f_bold)

            draw.line([(450, cur_y + 115), (width - 40, cur_y + 115)], fill=(226, 232, 240))
            draw.text((455, cur_y + 140), "TOTAL BALANCE DUE:", fill=due_color, font=f_bold)
            draw_right(sum_right, cur_y + 140, f"₹{cust_total_due:.2f}" if cust_total_due > Decimal("0.01") else "₹0.00 (Cleared)", fill=due_color, font=f_mono)
    else:
        if prev_balance > Decimal("0.01"):
            draw.text((455, cur_y + 76), "Prior Past Due Balance:", fill=(180, 83, 9), font=f_regular)
            draw_right(sum_right, cur_y + 76, f"+₹{prev_balance:.2f}", fill=(180, 83, 9), font=f_bold)

            draw.text((455, cur_y + 96), "This Bill Balance Due:", fill=(100, 116, 139), font=f_regular)
            draw_right(sum_right, cur_y + 96, f"₹{inv_out:.2f}", fill=(30, 41, 59), font=f_bold)
        else:
            draw.text((455, cur_y + 80), "This Bill Balance Due:", fill=(100, 116, 139), font=f_regular)
            draw_right(sum_right, cur_y + 80, f"₹{inv_out:.2f}", fill=(30, 41, 59), font=f_bold)

        draw.line([(450, cur_y + 122), (width - 40, cur_y + 122)], fill=(226, 232, 240))
        draw.text((455, cur_y + 140), "TOTAL BALANCE DUE:", fill=due_color, font=f_bold)
        draw_right(sum_right, cur_y + 140, f"₹{cust_total_due:.2f}", fill=due_color, font=f_mono)

    # 4b. Direct Quick Links Banner + Smart QR (Zero DB egress, DejaVu-safe glyphs)
    cur_y += box_h + 10
    links_h = 74
    draw.rectangle([(30, cur_y), (width - 30, cur_y + links_h)], fill=(236, 253, 245), outline=(167, 243, 208))
    draw.text((45, cur_y + 10), "• WhatsApp Orders: 9347453135 (wa.me/919347453135)", fill=(4, 120, 87), font=f_bold)
    draw.text((45, cur_y + 30), "• Store: rais-agencies-rct.github.io/#/products", fill=(6, 95, 70), font=f_bold)
    qr_target = settings.PUBLIC_CONNECT_URL
    qr_caption = "1 QR • ALL-IN-1"
    draw.text((45, cur_y + 50), f"• 100+ Frozen & Packaging SKUs • Scan QR → ({qr_caption})", fill=(4, 120, 87), font=f_bold)

    try:
        import qrcode
        qr = qrcode.QRCode(
            version=None,
            error_correction=qrcode.constants.ERROR_CORRECT_L,
            box_size=4,
            border=2,
        )
        qr.add_data(qr_target)
        qr.make(fit=True)
        qr_img = qr.make_image(fill_color="#0f172a", back_color="#ffffff").convert("RGB").resize((66, 66))
        draw.rectangle([(width - 108, cur_y + 2), (width - 34, cur_y + 72)], fill=(255, 255, 255), outline=(110, 231, 183))
        img.paste(qr_img, (width - 104, cur_y + 4))
    except Exception:
        pass

    # 5. Thank You & Footer
    cur_y += links_h + 10
    draw.line([(0, cur_y), (width, cur_y)], fill=(226, 232, 240))
    _ty_target = str(inv.notes).strip() if (c_biz.lower() == "cash account" and getattr(inv, "notes", None) and str(inv.notes).strip()) else c_display
    _ty_line = (
        f"Thank you, {_ty_target} — We value your business!"
        if _ty_target and _ty_target.lower() not in ("cash account", "valued customer", "customer")
        else "Thank you for partnering with RAIS AGENCIES — We value your business!"
    )
    draw.text((30, cur_y + 8), f"{_ty_line[:68]} • (-18°C Depot)", fill=(6, 95, 70), font=f_bold)
    draw.text((30, cur_y + 26), "Official Computer Generated Bill • Beside Indel Money Bank, Sundupalli Road", fill=(100, 116, 139), font=f_small)

    buf = io.BytesIO()
    img.save(buf, format="PNG", optimize=True)
    return Response(
        content=buf.getvalue(),
        media_type="image/png",
        headers={"Content-Disposition": f'inline; filename="RAIS_Invoice_{inv.invoice_number}.png"'}
    )

@router.get("/{invoice_id}/restock-suggestion")
def get_invoice_restock_suggestion(
    invoice_id: str,
    db: Session = Depends(get_db)
):
    """
    Returns an intelligent, in-stock restock suggestion based on customer history (strictly NO PRICES).
    Safe, read-only endpoint with graceful empty fallback.
    """
    try:
        from app.services.recommendation_service import RecommendationService
        inv = BillingService.get_invoice_by_id(db, invoice_id)
        exclude_pids = [str(getattr(itm, 'product_id', '')) for itm in (inv.items or []) if getattr(itm, 'product_id', None)]
        current_descs = [getattr(itm, 'item_description', '') for itm in (inv.items or []) if getattr(itm, 'item_description', None)]
        suggestion = RecommendationService.get_customer_restock_suggestion(
            db=db,
            customer_id=str(inv.customer_id),
            exclude_product_ids=exclude_pids,
            current_item_descriptions=current_descs
        )
        return {"suggestion": suggestion}
    except Exception:
        return {"suggestion": None}

