from datetime import date, datetime
import urllib.parse

from app.core.seasonal_invoice import get_active_season, render_seasonal_strip_html


def test_season_date_boundaries():
    # Off-season before New Year
    assert get_active_season(date(2026, 12, 27)) is None
    # New Year: 28 Dec 2026 – 5 Jan 2027
    assert get_active_season(date(2026, 12, 28))["id"] == "new_year_2027"
    assert get_active_season(datetime(2027, 1, 5, 23, 59))["id"] == "new_year_2027"
    # Gap: 6–7 Jan 2027
    assert get_active_season("2027-01-06") is None
    assert get_active_season("2027-01-07") is None
    # Sankranti: 8–16 Jan 2027
    assert get_active_season(date(2027, 1, 8))["id"] == "sankranti_2027"
    assert get_active_season(date(2027, 1, 16))["id"] == "sankranti_2027"
    # Gap: 17–31 Jan 2027
    assert get_active_season(date(2027, 1, 17)) is None
    assert get_active_season(date(2027, 1, 31)) is None
    # Ramzan: 1 Feb – 8 Mar 2027
    assert get_active_season(date(2027, 2, 1))["id"] == "ramzan_2027"
    assert get_active_season(date(2027, 3, 8))["id"] == "ramzan_2027"
    # Eid: 9–12 Mar 2027
    assert get_active_season(date(2027, 3, 9))["id"] == "eid_2027"
    assert get_active_season(date(2027, 3, 12))["id"] == "eid_2027"
    # Off-season after Eid
    assert get_active_season(date(2027, 3, 13)) is None


def test_strip_html_contains_telugu_offer_and_whatsapp_links():
    s = get_active_season(date(2027, 2, 10))
    assert s is not None
    html_out = render_seasonal_strip_html(s)
    assert "రంజాన్ ముబారక్" in html_out
    assert "Free delivery in Rayachoty above ₹1000." in html_out
    assert "print-color-adjust:exact" in html_out
    assert "Noto Sans Telugu" in html_out
    for prod in ["Chicken Nuggets", "Chicken Momos", "Shawarma Boxes"]:
        assert prod in html_out
        assert f"https://wa.me/919347453135?text=" in html_out
        assert urllib.parse.quote(prod) in html_out


def test_off_season_renders_empty_string():
    assert render_seasonal_strip_html(None) == ""
