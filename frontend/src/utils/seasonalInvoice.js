/**
 * Bill-date-driven seasonal/festival greeting strip for the WhatsApp Canvas Image Card.
 * Mirrors `backend/app/core/seasonal_themes.json` (kept local inside frontend/ for Render rootDir builds).
 */
import seasonalConfig from './seasonalThemes.json';

const normalizeBillDate = (rawDate) => {
  if (!rawDate) return null;
  if (rawDate instanceof Date && !isNaN(rawDate.getTime())) {
    const y = rawDate.getFullYear();
    const m = String(rawDate.getMonth() + 1).padStart(2, '0');
    const d = String(rawDate.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  const str = String(rawDate).trim();
  const match = str.match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : null;
};

/**
 * Returns the active season for the BILL date (never today's date), or null off-season.
 * When `isRetail` is true (e.g. CUST-0044 / CUST-0051 walk-in Cash Accounts), swaps bulk
 * packaging items for `retail_products` if configured.
 */
export const getActiveSeason = (billDate, isRetail = false) => {
  const iso = normalizeBillDate(billDate);
  if (!iso) return null;
  const waNumber = String(seasonalConfig.whatsapp_number || '919347453135').trim();
  const defaultOffer = seasonalConfig.default_offer || 'Free delivery in Rayachoty above ₹1000.';
  const seasons = Array.isArray(seasonalConfig.seasons) ? seasonalConfig.seasons : [];

  for (const season of seasons) {
    if (!season?.start_date || !season?.end_date) continue;
    if (iso >= season.start_date && iso <= season.end_date) {
      const chosenProducts = isRetail && Array.isArray(season.retail_products) && season.retail_products.length > 0
        ? season.retail_products
        : (Array.isArray(season.products) ? season.products : []);
      return {
        ...season,
        offer: season.offer || defaultOffer,
        whatsapp_number: waNumber,
        products: chosenProducts.slice(0, 3),
      };
    }
  }
  return null;
};

const drawRoundedBox = (ctx, x, y, w, h, r, fill, stroke, lineWidth = 1) => {
  ctx.beginPath();
  if (ctx.roundRect) {
    ctx.roundRect(x, y, w, h, r);
  } else {
    ctx.rect(x, y, w, h);
  }
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lineWidth;
    ctx.stroke();
  }
};

/**
 * Draws the compact seasonal/festival greeting banner right below the navy header.
 * Returns the vertical height consumed (including bottom gap).
 */
export const drawSeasonalBannerStrip = (ctx, { curY, width, season }) => {
  if (!season) return 0;

  const boxX = 30;
  const boxW = width - 60;
  const boxH = 62;
  const accent = season.accent_color || '#047857';
  const softBg = season.accent_soft || '#ecfdf5';
  const border = season.accent_border || '#a7f3d0';
  const badgeColor = season.badge_color || accent;
  const waDisplay = String(season.whatsapp_number || '919347453135').replace(/^91(\d{10})$/, '$1');

  // Card background & border
  drawRoundedBox(ctx, boxX, curY, boxW, boxH, 8, softBg, border, 1.2);

  // Left accent bar clipped cleanly inside left rounded edge
  ctx.save();
  ctx.beginPath();
  if (ctx.roundRect) {
    ctx.roundRect(boxX, curY, boxW, boxH, 8);
  } else {
    ctx.rect(boxX, curY, boxW, boxH);
  }
  ctx.clip();
  ctx.fillStyle = accent;
  ctx.fillRect(boxX, curY, 5, boxH);
  ctx.restore();

  // Row 1 Left: Telugu greeting + small uppercase season badge
  ctx.textAlign = 'left';
  ctx.fillStyle = accent;
  ctx.font = '800 14.5px "Noto Sans Telugu", "Nirmala UI", "Gautami", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  const greetingText = String(season.greeting || '');
  ctx.fillText(greetingText, boxX + 16, curY + 24);
  const greetW = ctx.measureText(greetingText).width;

  const badgeText = String(season.name || 'FESTIVE OFFER').toUpperCase();
  ctx.font = '800 8.5px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  const badgeW = Math.ceil(ctx.measureText(badgeText).width) + 14;
  const badgeX = boxX + 16 + greetW + 10;
  if (badgeX + badgeW < boxX + boxW - 210) {
    drawRoundedBox(ctx, badgeX, curY + 11, badgeW, 17, 9, badgeColor, null);
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.fillText(badgeText, badgeX + badgeW / 2, curY + 22.5);
    ctx.textAlign = 'left';
  }

  // Row 1 Right: Static PNG order note (since images cannot carry clickable links)
  ctx.fillStyle = '#475569';
  ctx.font = '700 9.5px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText(`WhatsApp ${waDisplay} to order`, boxX + boxW - 14, curY + 22);
  ctx.textAlign = 'left';

  // Row 2 Left: Offer line
  ctx.fillStyle = '#334155';
  ctx.font = '600 10.5px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.fillText(String(season.offer || ''), boxX + 16, curY + 46);

  // Row 2 Right: 3 compact festive product pills (right-aligned)
  const products = Array.isArray(season.products) ? season.products.slice(0, 3) : [];
  if (products.length > 0) {
    ctx.font = '700 10px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    const chipSpecs = products.map((label) => {
      const text = `+ ${String(label)}`;
      return { text, w: Math.ceil(ctx.measureText(text).width) + 16 };
    });
    let chipCursorX = boxX + boxW - 14;
    for (let i = chipSpecs.length - 1; i >= 0; i -= 1) {
      const chip = chipSpecs[i];
      chipCursorX -= chip.w;
      drawRoundedBox(ctx, chipCursorX, curY + 32, chip.w, 21, 10.5, '#ffffff', accent, 1);
      ctx.fillStyle = accent;
      ctx.textAlign = 'center';
      ctx.fillText(chip.text, chipCursorX + chip.w / 2, curY + 46);
      chipCursorX -= 6;
    }
    ctx.textAlign = 'left';
  }

  return boxH + 10;
};
