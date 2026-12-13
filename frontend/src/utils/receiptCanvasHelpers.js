import QRCode from 'qrcode';

export const DEPOT_ADDRESS_LINE = 'Beside Indel Money Bank, Reddies Colony, Sundupalli Road, Rayachoty - 516269';
export const WEBSITE_DISPLAY_URL = 'rais-agencies-rct.github.io';
export const CATALOGUE_QR_URL = 'https://rais-agencies-rct.github.io/connect.html';
export const WHATSAPP_ORDER_URL = 'https://wa.me/919347453135';

/**
 * Cleans punctuation and whitespace glitches in stored addresses/notes
 * (e.g. "Sundupalli Road , Rayachoty" -> "Sundupalli Road, Rayachoty").
 */
export const cleanDisplayText = (str) => {
  if (!str) return '';
  return String(str)
    .replace(/\s+,/g, ',')
    .replace(/,([^\s])/g, ', $1')
    .replace(/\s{2,}/g, ' ')
    .trim();
};

/**
 * Normalizes lowercase outlet/contact names (e.g. "Lazeez food court (Mohammed anas)")
 * into clean Title Case while preserving uppercase business acronyms (KFC, AFC, NFC, RAIS).
 */
export const formatDisplayTitleCase = (str) => {
  const cleaned = cleanDisplayText(str);
  if (!cleaned) return '';
  return cleaned
    .split(/\s+/)
    .map((word) => {
      const stripped = word.replace(/[^A-Za-z0-9]/g, '');
      if (stripped && stripped === stripped.toUpperCase() && /[A-Z]/.test(stripped)) {
        return word;
      }
      return word.replace(/(^|[(\-\/])([a-z])/g, (_, prefix, ch) => prefix + ch.toUpperCase());
    })
    .join(' ');
};

/**
 * Resolves live SKU count text from loaded/cached products without extra DB egress.
 */
export const getDynamicSkuLabel = (products = []) => {
  let count = Array.isArray(products) ? products.length : 0;
  if (count === 0 && typeof window !== 'undefined') {
    try {
      const cached = JSON.parse(localStorage.getItem('rais_cached_products') || '[]');
      if (Array.isArray(cached)) count = cached.length;
    } catch (_) {}
  }
  const displayCount = count >= 80 ? `${count}+` : '100+';
  return `${displayCount} Frozen & Packaging SKUs Available`;
};

/**
 * Replaces Telugu conjunct/ZWNJ sequences that fuse awkwardly on canvas fallback fonts.
 */
export const polishTeluguText = (text) => {
  if (!text) return '';
  return String(text).replace(/ఫ్రెంచ్\s*ఫ్రైస్\u200c?కు/g, 'ఫ్రెంచ్ ఫ్రైస్ పై');
};

/**
 * Draws the shared left-side brand emblem ("R") + depot address block in canvas headers.
 */
export const drawRaisBrandHeaderLeft = (
  ctx,
  {
    accentColor = '#f59e0b',
    contactLine = 'Order Desk: +91 9347453135 | 9573261696  •  Email: Rais.frozenfoods@gmail.com',
    websiteUrl = WEBSITE_DISPLAY_URL,
  } = {}
) => {
  // Circular Navy + Gold-Crown "R RAIS" Crest Emblem
  const cx = 50;
  const cy = 36;
  const r = 20;
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = '#0b1222';
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#e5b84b';
  ctx.stroke();

  // Mini Gold Crown above R
  ctx.fillStyle = '#e5b84b';
  ctx.beginPath();
  ctx.moveTo(cx - 7, cy - 9);
  ctx.lineTo(cx - 5, cy - 14);
  ctx.lineTo(cx - 2, cy - 11);
  ctx.lineTo(cx, cy - 15.5);
  ctx.lineTo(cx + 2, cy - 11);
  ctx.lineTo(cx + 5, cy - 14);
  ctx.lineTo(cx + 7, cy - 9);
  ctx.closePath();
  ctx.fill();

  // Serif Gold "R" and "RAIS"
  ctx.textAlign = 'center';
  ctx.font = 'bold 16px Georgia, "Times New Roman", serif';
  ctx.fillText('R', cx, cy + 5);
  ctx.font = 'bold 6.5px Georgia, "Times New Roman", serif';
  ctx.fillText('RAIS', cx, cy + 14);
  ctx.restore();
  ctx.textAlign = 'left';

  // Brand Name next to crest
  ctx.fillStyle = accentColor;
  ctx.font = 'bold 27px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.fillText('RAIS AGENCIES', 80, 46);

  ctx.fillStyle = '#94a3b8';
  ctx.font = '600 12px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.fillText('❄️ FROZEN FOODS & 📦 RESTAURANT PACKAGING SOLUTIONS', 30, 76);

  ctx.fillStyle = '#cbd5e1';
  ctx.font = '400 10.5px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.fillText(`📍 ${DEPOT_ADDRESS_LINE}`, 30, 96);
  ctx.fillText(contactLine, 30, 114);

  if (websiteUrl) {
    const prefix = '🌐 Website: ';
    ctx.fillStyle = '#cbd5e1';
    ctx.font = '500 10.5px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Apple Color Emoji", "Segoe UI Emoji", sans-serif';
    ctx.fillText(prefix, 30, 132);
    const prefixWidth = ctx.measureText(prefix).width;
    ctx.fillStyle = '#7dd3fc';
    ctx.font = 'bold 10.5px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    ctx.fillText(websiteUrl, 30 + prefixWidth, 132);
  }
};

/**
 * Generates and draws a crisp QR code purely client-side via QRCode.create (zero network calls).
 */
export const drawCanvasQrBox = (ctx, { data, x, y, boxWidth = 74, boxHeight = 74, qrSize = 54, label = 'SCAN QR', labelColor = '#047857' }) => {
  ctx.fillStyle = '#ffffff';
  if (ctx.roundRect) {
    ctx.beginPath();
    ctx.roundRect(x, y, boxWidth, boxHeight, 7);
    ctx.fill();
    ctx.strokeStyle = '#6ee7b7';
    ctx.lineWidth = 1.2;
    ctx.stroke();
  } else {
    ctx.fillRect(x, y, boxWidth, boxHeight);
  }

  try {
    const qr = QRCode.create(String(data || CATALOGUE_QR_URL), { errorCorrectionLevel: 'L' });
    const modules = qr.modules;
    const count = modules.size;
    const modulePx = Math.max(1, Math.floor(qrSize / count));
    const renderedSize = modulePx * count;
    const startX = Math.floor(x + (boxWidth - renderedSize) / 2);
    const startY = Math.floor(y + 5);

    ctx.fillStyle = '#0f172a';
    for (let r = 0; r < count; r++) {
      for (let c = 0; c < count; c++) {
        if (modules.get(r, c)) {
          ctx.fillRect(
            startX + c * modulePx,
            startY + r * modulePx,
            modulePx,
            modulePx
          );
        }
      }
    }
  } catch (_) {
    ctx.fillStyle = '#047857';
    ctx.font = 'bold 10px monospace';
    ctx.textAlign = 'center';
    ctx.fillText('QR', x + boxWidth / 2, y + boxHeight / 2);
  }

  ctx.fillStyle = labelColor;
  ctx.font = 'bold 8.5px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(label, x + boxWidth / 2, y + boxHeight - 4);
  ctx.textAlign = 'left';
};

/**
 * Draws the green Quick Links card + single smart scannable QR code on the right.
 */
export const drawQuickLinksAndQrBanner = (
  ctx,
  {
    curY,
    width = 800,
    skuLabel,
    qrData,
    qrLabel = '1 QR • ALL-IN-1',
    qrLabelColor = '#047857',
  }
) => {
  const bannerHeight = 128;
  ctx.fillStyle = '#ecfdf5';
  if (ctx.roundRect) {
    ctx.beginPath();
    ctx.roundRect(30, curY, width - 60, bannerHeight, 8);
    ctx.fill();
    ctx.strokeStyle = '#a7f3d0';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  } else {
    ctx.fillRect(30, curY, width - 60, bannerHeight);
  }

  // Left text links
  ctx.fillStyle = '#047857';
  ctx.font = 'bold 12px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.fillText('🟢 WhatsApp Order Desk: 9347453135 (wa.me/919347453135)', 46, curY + 34);

  ctx.fillStyle = '#065f46';
  ctx.font = 'bold 11.5px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.fillText(`🌐 Store: ${WEBSITE_DISPLAY_URL}/#/products`, 46, curY + 66);

  ctx.fillStyle = '#047857';
  ctx.font = 'bold 11.5px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  const hint = qrLabel === 'SCAN TO PAY'
    ? 'Scan QR on right for instant UPI payment →'
    : 'Scan QR on right for Photo Catalogue →';
  ctx.fillText(`📖 ${skuLabel} • ${hint}`, 46, curY + 98);

  // Right single smart QR box (large integer-aligned modules for instant scan without zoom)
  drawCanvasQrBox(ctx, {
    data: qrData,
    x: width - 30 - 124,
    y: curY + 5,
    boxWidth: 116,
    boxHeight: 118,
    qrSize: 100,
    label: qrLabel,
    labelColor: qrLabelColor,
  });

  return bannerHeight;
};

/**
 * Draws a warm highlighted Thank You banner with symbol + cold-chain depot footer.
 */
export const drawThankYouFooter = (
  ctx,
  {
    curY,
    width = 800,
    footerHeight = 104,
    generatedLine,
    thankYouText = '🙏 Thank you for partnering with RAIS AGENCIES — We value your business!',
  }
) => {
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, curY, width, footerHeight);
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, curY);
  ctx.lineTo(width, curY);
  ctx.stroke();

  // Warm Thank You pill strip
  ctx.fillStyle = '#fffbeb';
  if (ctx.roundRect) {
    ctx.beginPath();
    ctx.roundRect(30, curY + 10, width - 60, 28, 6);
    ctx.fill();
    ctx.strokeStyle = '#fde68a';
    ctx.lineWidth = 1;
    ctx.stroke();
  } else {
    ctx.fillRect(30, curY + 10, width - 60, 28);
  }
  ctx.fillStyle = '#92400e';
  ctx.font = 'bold 11.5px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(thankYouText, width / 2, curY + 28);
  ctx.textAlign = 'left';

  ctx.fillStyle = '#64748b';
  ctx.font = '500 10.5px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.fillText('Rayachoty Central Cold-Chain Depot • Certified -18°C Deep-Freeze Storage • Fresh Daily Delivery (11 AM & 5 PM)', 30, curY + 56);

  ctx.fillStyle = '#94a3b8';
  ctx.font = '400 10px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.fillText(generatedLine, 30, curY + 75);
};
