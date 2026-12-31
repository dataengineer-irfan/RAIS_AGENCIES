"""Single-file seasonal greeting strip loader & HTML renderer for /print-html invoices.

To swap or add a season, edit ONLY `backend/app/core/seasonal_themes.json`.
"""
import html
import json
import urllib.parse
from datetime import date, datetime
from pathlib import Path
from typing import Any, Dict, Optional

_CONFIG_PATH = Path(__file__).with_name("seasonal_themes.json")


def _load_config() -> Dict[str, Any]:
    with _CONFIG_PATH.open("r", encoding="utf-8") as f:
        return json.load(f)


def _normalize_bill_date(bill_date: Any) -> Optional[date]:
    if bill_date is None:
        return None
    if isinstance(bill_date, datetime):
        return bill_date.date()
    if isinstance(bill_date, date):
        return bill_date
    raw = str(bill_date).strip()
    if not raw:
        return None
    # Handle ISO date or datetime strings ("2026-12-28" or "2026-12-28T10:30:00")
    try:
        return date.fromisoformat(raw[:10])
    except ValueError:
        return None


def get_active_season(bill_date: Any, is_retail: bool = False) -> Optional[Dict[str, Any]]:
    """Return the matching season dict for the BILL date (never today's date), or None.

    When `is_retail` is True (e.g. walk-in Cash Account CUST-0044 / CUST-0051), uses
    `retail_products` if configured so bulk packaging boxes are never suggested.
    """
    target = _normalize_bill_date(bill_date)
    if target is None:
        return None
    cfg = _load_config()
    wa_number = str(cfg.get("whatsapp_number", "919347453135")).strip()
    default_offer = cfg.get("default_offer", "Free delivery in Rayachoty above ₹1000.")
    for season in cfg.get("seasons", []):
        try:
            start = date.fromisoformat(str(season["start_date"]))
            end = date.fromisoformat(str(season["end_date"]))
        except (KeyError, ValueError):
            continue
        if start <= target <= end:
            chosen_products = (
                season.get("retail_products")
                if is_retail and season.get("retail_products")
                else season.get("products", [])
            )
            return {
                **season,
                "offer": season.get("offer") or default_offer,
                "whatsapp_number": wa_number,
                "products": list(chosen_products)[:3],
            }
    return None


def render_seasonal_strip_html(season: Optional[Dict[str, Any]]) -> str:
    """Render a compact, print-safe seasonal greeting strip with 3 WhatsApp order pills."""
    if not season:
        return ""

    greeting = html.escape(str(season.get("greeting", "")))
    offer = html.escape(str(season.get("offer", "")))
    accent = html.escape(str(season.get("accent_color", "#047857")))
    soft_bg = html.escape(str(season.get("accent_soft", "#ecfdf5")))
    border = html.escape(str(season.get("accent_border", "#a7f3d0")))
    badge_color = html.escape(str(season.get("badge_color", accent)))
    wa_num = html.escape(str(season.get("whatsapp_number", "919347453135")))
    season_name = html.escape(str(season.get("name", "Seasonal Offer")))

    chips_html = ""
    for product in season.get("products", [])[:3]:
        p_label = html.escape(str(product))
        msg = f"Hi RAIS Agencies, please add {product} to our {season.get('name', 'festive')} order."
        href = f"https://wa.me/{wa_num}?text={urllib.parse.quote(msg)}"
        chips_html += (
            f'<a href="{href}" target="_blank" rel="noopener noreferrer" '
            f'class="seasonal-chip" '
            f'style="display:inline-flex;align-items:center;gap:4px;'
            f'padding:4px 10px;border-radius:999px;'
            f'background:#ffffff;color:{accent};border:1px solid {accent};'
            f'font-size:10.5px;font-weight:700;text-decoration:none;white-space:nowrap;'
            f'-webkit-print-color-adjust:exact;print-color-adjust:exact;">'
            f'<span>+ {p_label}</span>'
            f'<span style="color:#15803d;font-weight:800;">↗</span>'
            f'</a>'
        )

    return f"""
            <!-- Seasonal Greeting Strip (bill-date driven via seasonal_themes.json) -->
            <div class="seasonal-strip" style="margin:10px 0;padding:8px 12px;border-radius:8px;background:{soft_bg};border:1px solid {border};border-left:5px solid {accent};display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;break-inside:avoid;page-break-inside:avoid;-webkit-print-color-adjust:exact;print-color-adjust:exact;">
                <div style="min-width:190px;flex:1 1 auto;">
                    <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                        <span class="telugu-text" style="font-family:'Noto Sans Telugu','Nirmala UI','Gautami',sans-serif;font-size:13.5px;font-weight:800;color:{accent};line-height:1.25;">{greeting}</span>
                        <span style="padding:1px 6px;border-radius:999px;background:{badge_color};color:#ffffff;font-size:8px;font-weight:800;letter-spacing:0.04em;text-transform:uppercase;white-space:nowrap;-webkit-print-color-adjust:exact;print-color-adjust:exact;">{season_name}</span>
                    </div>
                    <div style="font-size:10px;font-weight:600;color:#334155;margin-top:2px;">{offer}</div>
                </div>
                <div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap;justify-content:flex-end;flex-shrink:0;">
                    <span style="font-size:8.5px;font-weight:800;text-transform:uppercase;letter-spacing:0.03em;color:#475569;">Order:</span>
                    {chips_html}
                </div>
            </div>
    """
