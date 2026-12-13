"""Shared RAIS Agencies brand crest helpers (SVG for print-html, Pillow vector crest for PNGs)."""

RAIS_CREST_SVG = """<svg viewBox="0 0 100 100" class="w-12 h-12 shrink-0" role="img" aria-label="RAIS Logo">
  <circle cx="50" cy="50" r="46" fill="#0b1222" stroke="#d4a238" stroke-width="3.5" />
  <path d="M35 30 L39 18 L46 25 L50 15 L54 25 L61 18 L65 30 Z" fill="#e5b84b" />
  <text x="50" y="61" text-anchor="middle" fill="#e5b84b" font-family="Georgia, serif" font-weight="bold" font-size="36">R</text>
  <text x="50" y="81" text-anchor="middle" fill="#e5b84b" font-family="Georgia, serif" font-weight="bold" font-size="15" letter-spacing="1.5">RAIS</text>
</svg>"""


def draw_rais_crest(draw, cx: int = 47, cy: int = 34, r: int = 18, font=None) -> None:
    """Draws the circular navy + gold-ringed crown 'R RAIS' crest on a Pillow ImageDraw surface."""
    navy = (11, 18, 34)
    gold = (229, 184, 75)
    draw.ellipse([(cx - r, cy - r), (cx + r, cy + r)], fill=navy, outline=gold, width=2)
    crown = [
        (cx - 7, cy - 8),
        (cx - 5, cy - 13),
        (cx - 2, cy - 10),
        (cx, cy - 14),
        (cx + 2, cy - 10),
        (cx + 5, cy - 13),
        (cx + 7, cy - 8),
    ]
    draw.polygon(crown, fill=gold)
    if font is not None:
        draw.text((cx - 6, cy - 5), "R", fill=gold, font=font)
