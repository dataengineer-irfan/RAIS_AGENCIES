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

const CROSS_SELL_TYPO_MAP = [
  [/\bBLUECURCO\b/gi, 'Blue Curacao Syrup'],
  [/\bMOZEROLLA\b/gi, 'Mozzarella'],
  [/\bMAYONIES\b/gi, 'Mayonnaise'],
  [/\bBUKETS?\b/gi, 'Buckets'],
  [/\bVENIGER\b/gi, 'Vinegar'],
  [/\bKECHUP\b/gi, 'Ketchup'],
  [/\bBARBIQUE\b/gi, 'Barbeque'],
  [/\bMARINDE\b/gi, 'Marinade'],
];

export const formatCrossSellDisplayName = (str) => {
  let raw = cleanDisplayText(str);
  if (!raw) return 'Depot Staple';
  for (const [pat, rep] of CROSS_SELL_TYPO_MAP) {
    raw = raw.replace(pat, rep);
  }
  const keepUpper = new Set(['VKL', 'ITC', 'KFC', 'BBQ', 'OGR', 'NOS']);
  return raw
    .split(/\s+/)
    .map((word) => {
      const stripped = word.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
      if (keepUpper.has(stripped)) return word.toUpperCase();
      return word.toLowerCase().replace(/(^|[(\-\/])([a-z])/g, (_, prefix, ch) => prefix + ch.toUpperCase());
    })
    .join(' ');
};

export const formatCrossSellUnit = (unit) => {
  const raw = cleanDisplayText(unit || 'Packet');
  return raw
    .replace(/\bGRAMS?\b/gi, 'g')
    .replace(/(\d)\s*G\b/gi, '$1g')
    .replace(/\bKG\b/gi, 'kg')
    .replace(/\bML\b/gi, 'ml')
    .replace(/\bNOS\b/gi, 'Nos')
    .replace(/\bPKT\b/gi, 'Pkt')
    .replace(/\bPACKETS?\b/gi, 'Packet')
    .replace(/\bBOTTLES?\b/gi, 'Bottle')
    .replace(/\bSHEETS?\b/gi, 'Sheets')
    .replace(/\bUNIT\b/gi, 'Unit')
    .replace(/\s+(g)\b/g, '$1');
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
    accentColor = '#e5b84b',
    contactLine = 'Order Desk: +91 93474 53135 • 95732 61696  •  Email: Rais.frozenfoods@gmail.com',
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

  // Brand Name next to crest (Standee Metallic Gold)
  ctx.fillStyle = accentColor;
  ctx.font = 'bold 27px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.fillText('RAIS AGENCIES', 80, 46);

  ctx.fillStyle = '#cbd5e1';
  ctx.font = 'bold 11.5px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.fillText('FROZEN FOODS & RESTAURANT PACKAGING SOLUTIONS', 30, 76);

  ctx.fillStyle = '#cbd5e1';
  ctx.font = '400 10.5px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.fillText(DEPOT_ADDRESS_LINE, 30, 96);
  ctx.fillText(contactLine, 30, 114);

  if (websiteUrl) {
    const prefix = 'Website: ';
    ctx.fillStyle = '#cbd5e1';
    ctx.font = '500 10.5px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    ctx.fillText(prefix, 30, 132);
    const prefixWidth = ctx.measureText(prefix).width;
    ctx.fillStyle = '#e5b84b';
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
    const labelReserve = boxWidth >= 180 ? 22 : 16;
    const startX = Math.floor(x + (boxWidth - renderedSize) / 2);
    const startY = Math.floor(y + Math.max(4, (boxHeight - labelReserve - renderedSize) / 2));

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
  ctx.font = `bold ${boxWidth >= 180 ? 10 : 8.5}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
  ctx.textAlign = 'center';
  ctx.fillText(label, x + boxWidth / 2, y + boxHeight - (boxWidth >= 180 ? 6 : 4));
  ctx.textAlign = 'left';
};

/**
 * Draws the green Quick Links card + single smart scannable QR code on the right.
 */
export const numberToIndianWords = (num) => {
  const n = Math.round(Math.abs(Number(num) || 0));
  if (n === 0) return 'Rupees Zero Only';
  const ones = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten',
    'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
  const twoDigits = (x) => (x < 20 ? ones[x] : `${tens[Math.floor(x / 10)]}${x % 10 ? ' ' + ones[x % 10] : ''}`);
  const threeDigits = (x) => {
    const h = Math.floor(x / 100);
    const rem = x % 100;
    if (h && rem) return `${ones[h]} Hundred ${twoDigits(rem)}`;
    if (h) return `${ones[h]} Hundred`;
    return twoDigits(rem);
  };
  let parts = [];
  const crore = Math.floor(n / 10000000);
  const lakh = Math.floor((n % 10000000) / 100000);
  const thousand = Math.floor((n % 100000) / 1000);
  const rest = n % 1000;
  if (crore) parts.push(`${twoDigits(crore)} Crore`);
  if (lakh) parts.push(`${twoDigits(lakh)} Lakh`);
  if (thousand) parts.push(`${twoDigits(thousand)} Thousand`);
  if (rest) parts.push(threeDigits(rest));
  return `Rupees ${parts.join(' ').trim()} Only`;
};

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
  const bannerHeight = 186;
  ctx.fillStyle = '#0f172a';
  if (ctx.roundRect) {
    ctx.beginPath();
    ctx.roundRect(30, curY, width - 60, bannerHeight, 10);
    ctx.fill();
    ctx.strokeStyle = '#d4a238';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  } else {
    ctx.fillRect(30, curY, width - 60, bannerHeight);
  }

  // Hero Heading (English + Telugu)
  ctx.fillStyle = '#f8fafc';
  ctx.font = 'bold 18.5px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.fillText('Scan once: order, rate, follow', 50, curY + 34);

  ctx.fillStyle = '#e5b84b';
  ctx.font = 'bold 12.5px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.fillText('ఒకే స్కాన్: ఆర్డర్  •  రేటింగ్  •  ఫాలో  •  కేటలాగ్', 50, curY + 58);

  // 6 Authentic Vector Brand Icons + Larger Crisp White Labels
  const channels = [
    { id: 'wa', label: 'WhatsApp' },
    { id: 'gg', label: 'Google' },
    { id: 'ig', label: 'Instagram' },
    { id: 'yt', label: 'YouTube' },
    { id: 'fb', label: 'Facebook' },
    { id: 'cat', label: '100+ Items' },
  ];
  channels.forEach((ch, idx) => {
    const cx = 76 + idx * 76;
    const cy = curY + 100;
    ctx.save();
    if (ch.id === 'wa') {
      // Official WhatsApp green disc + white speech-bubble ring with pointed tail + phone handset
      ctx.beginPath();
      ctx.arc(cx, cy, 14, 0, Math.PI * 2);
      ctx.fillStyle = '#25D366';
      ctx.fill();

      // White speech-bubble outline leaving a gap at bottom-left for the pointed tail
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2.1;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.arc(cx, cy - 0.5, 9.2, 0.85 * Math.PI, 2.6 * Math.PI);
      ctx.stroke();

      // Pointed speech tail connected at bottom-left (~7:30 position)
      ctx.beginPath();
      ctx.moveTo(cx - 8.2, cy + 3.8);
      ctx.lineTo(cx - 10.6, cy + 9.2);
      ctx.lineTo(cx - 4.4, cy + 7.4);
      ctx.stroke();

      // Inner crisp handset curve
      ctx.lineWidth = 2.0;
      ctx.beginPath();
      ctx.arc(cx + 0.8, cy - 1.2, 4.4, 0.35 * Math.PI, 1.3 * Math.PI);
      ctx.stroke();
    } else if (ch.id === 'gg') {
      // White disc + 4-color Google G arcs
      ctx.beginPath();
      ctx.arc(cx, cy, 14, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      const segs = [
        ['#EA4335', -0.85 * Math.PI, -0.15 * Math.PI],
        ['#FBBC05', 0.85 * Math.PI, 1.15 * Math.PI],
        ['#34A853', 0.15 * Math.PI, 0.85 * Math.PI],
        ['#4285F4', -0.1 * Math.PI, 0.25 * Math.PI],
      ];
      segs.forEach(([col, a0, a1]) => {
        ctx.beginPath();
        ctx.arc(cx, cy, 8, a0, a1);
        ctx.strokeStyle = col;
        ctx.lineWidth = 3.2;
        ctx.stroke();
      });
      ctx.strokeStyle = '#4285F4';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(cx + 1, cy);
      ctx.lineTo(cx + 9, cy);
      ctx.stroke();
    } else if (ch.id === 'ig') {
      // Instagram pink-amber rounded camera frame + lens ring
      ctx.fillStyle = '#E1306C';
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(cx - 13, cy - 13, 26, 26, 7);
      else ctx.rect(cx - 13, cy - 13, 26, 26);
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(cx - 8, cy - 8, 16, 16, 4);
      else ctx.rect(cx - 8, cy - 8, 16, 16);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx, cy, 3.8, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(cx + 4.8, cy - 4.8, 1.2, 0, Math.PI * 2);
      ctx.fill();
    } else if (ch.id === 'yt') {
      // YouTube red rounded rect + white play triangle
      ctx.fillStyle = '#FF0000';
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(cx - 15, cy - 11, 30, 22, 6);
      else ctx.rect(cx - 15, cy - 11, 30, 22);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.moveTo(cx - 3.5, cy - 5);
      ctx.lineTo(cx - 3.5, cy + 5);
      ctx.lineTo(cx + 5.5, cy);
      ctx.closePath();
      ctx.fill();
    } else if (ch.id === 'fb') {
      // Facebook blue circle + white crisp f
      ctx.beginPath();
      ctx.arc(cx, cy, 14, 0, Math.PI * 2);
      ctx.fillStyle = '#1877F2';
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 18px Georgia, serif';
      ctx.textAlign = 'center';
      ctx.fillText('f', cx + 1, cy + 7);
    } else {
      // Sky Store 2x2 Grid Icon
      ctx.beginPath();
      ctx.arc(cx, cy, 14, 0, Math.PI * 2);
      ctx.fillStyle = '#0284c7';
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      [[-5, -5], [1, -5], [-5, 1], [1, 1]].forEach(([dx, dy]) => {
        ctx.fillRect(cx + dx, cy + dy, 4.5, 4.5);
      });
    }

    // 30% Larger Crisp Pure-White Label
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 11.5px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(ch.label, cx, cy + 29);
    ctx.restore();
  });
  ctx.textAlign = 'left';

  // Short clean website URL beneath icons
  ctx.fillStyle = '#e2e8f0';
  ctx.font = 'bold 12.5px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.fillText(WEBSITE_DISPLAY_URL, 50, curY + 166);

  // Right Hero Bigger & Wider White ALL-IN-1 QR box (216x172 white frame)
  drawCanvasQrBox(ctx, {
    data: qrData,
    x: width - 30 - 226,
    y: curY + 7,
    boxWidth: 216,
    boxHeight: 172,
    qrSize: 148,
    label: qrLabel,
    labelColor: qrLabelColor,
  });

  return bannerHeight;
};

/**
 * Draws a clean, dark-readable cold-chain depot & delivery footer.
 */
export const drawThankYouFooter = (
  ctx,
  {
    curY,
    width = 800,
    footerHeight = 132,
    generatedLine,
    thankYouText = 'Thank you for partnering with RAIS AGENCIES — We value your business!',
  }
) => {
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, curY, width, footerHeight);
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, curY);
  ctx.lineTo(width, curY);
  ctx.stroke();

  // Warm Gold Thank You strip
  ctx.fillStyle = '#fefce8';
  if (ctx.roundRect) {
    ctx.beginPath();
    ctx.roundRect(30, curY + 8, width - 60, 26, 6);
    ctx.fill();
    ctx.strokeStyle = '#e5b84b';
    ctx.lineWidth = 1;
    ctx.stroke();
  } else {
    ctx.fillRect(30, curY + 8, width - 60, 26);
  }
  ctx.fillStyle = '#78350f';
  ctx.font = 'bold 11.5px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(thankYouText, width / 2, curY + 25);
  ctx.textAlign = 'left';

  ctx.fillStyle = '#334155';
  ctx.font = '600 10.5px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.fillText('Rayachoty Central Cold-Chain Depot • -18°C Deep-Freeze Storage • Daily Dispatch (11 AM & 5 PM)', 30, curY + 52);

  // Wider Driver / Receiver Signature Lines + Dedicated Stamp Box on Right
  ctx.fillStyle = '#334155';
  ctx.font = '600 10.5px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.fillText('Delivered by:', 30, curY + 82);
  ctx.fillText('Received by:', 308, curY + 82);

  ctx.strokeStyle = '#94a3b8';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(98, curY + 83);
  ctx.lineTo(294, curY + 83);
  ctx.moveTo(376, curY + 83);
  ctx.lineTo(568, curY + 83);
  ctx.stroke();

  // Dashed Receiver Stamp Box on right
  ctx.save();
  ctx.strokeStyle = '#94a3b8';
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 3]);
  if (ctx.roundRect) {
    ctx.beginPath();
    ctx.roundRect(width - 210, curY + 46, 180, 44, 6);
    ctx.stroke();
  } else {
    ctx.strokeRect(width - 210, curY + 46, 180, 44);
  }
  ctx.setLineDash([]);
  ctx.fillStyle = '#64748b';
  ctx.font = '600 9.5px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('Receiver Stamp / Sign', width - 120, curY + 82);
  ctx.restore();
  ctx.textAlign = 'left';

  ctx.fillStyle = '#475569';
  ctx.font = '500 10px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.fillText('Report damaged or thawed goods at delivery / within 2 hours.', 30, curY + 114);

  ctx.fillStyle = '#1e293b';
  ctx.font = 'bold 10px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText('For RAIS AGENCIES — Authorised Signatory', width - 30, curY + 114);
  ctx.textAlign = 'left';
};

export const SANS_FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';

export const fitTextToWidth = (ctx, text, maxWidth) => {
  const raw = String(text || '').trim();
  if (!raw || maxWidth <= 0) return raw;
  if (ctx.measureText(raw).width <= maxWidth) return raw;
  const suffix = '...';
  let lo = 0;
  let hi = raw.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (ctx.measureText(raw.slice(0, mid) + suffix).width <= maxWidth) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return raw.slice(0, Math.max(1, lo)).trimEnd() + suffix;
};

export const buildPersonalThankYouText = (bName, ctx, maxWidth = 710) => {
  const trimmed = String(bName || '').trim();
  const isGenericWalkIn = /^(Valued Customer|Walk-in Cash Customer|Cash Account)$/i.test(trimmed);
  if (!isGenericWalkIn && trimmed) {
    const msg = `Thank you, ${formatDisplayTitleCase(trimmed)} — We value your business!`;
    return ctx ? fitTextToWidth(ctx, msg, maxWidth) : msg;
  }
  return 'Thank you for partnering with RAIS AGENCIES — We value your business!';
};

export const drawSlantedStatusStamp = (ctx, stampCfg) => {
  if (!stampCfg) return;
  ctx.save();
  ctx.translate(stampCfg.cx, stampCfg.cy ?? 62);
  ctx.rotate(-0.14);
  ctx.strokeStyle = stampCfg.border;
  ctx.lineWidth = 2.5;
  ctx.fillStyle = stampCfg.fill;
  if (ctx.roundRect) {
    ctx.beginPath();
    ctx.roundRect(-stampCfg.w / 2, -16, stampCfg.w, 30, 5);
    ctx.fill();
    ctx.stroke();
  } else {
    ctx.fillRect(-stampCfg.w / 2, -16, stampCfg.w, 30);
    ctx.strokeRect(-stampCfg.w / 2, -16, stampCfg.w, 30);
  }
  ctx.fillStyle = stampCfg.textCol;
  ctx.font = stampCfg.font;
  ctx.textAlign = 'center';
  ctx.fillText(stampCfg.text, 0, 5);
  ctx.restore();
  ctx.textAlign = 'left';
};

export const drawThumbOrBadge = (ctx, img, title, x, y, size, bgColor) => {
  if (img && img.complete && img.naturalWidth > 0) {
    ctx.save();
    ctx.fillStyle = '#ffffff';
    if (ctx.roundRect) {
      ctx.beginPath();
      ctx.roundRect(x, y, size, size, 6);
      ctx.fill();
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.beginPath();
      ctx.roundRect(x + 2, y + 2, size - 4, size - 4, 4);
      ctx.clip();
    } else {
      ctx.fillRect(x, y, size, size);
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 1;
      ctx.strokeRect(x, y, size, size);
    }
    const pad = 2;
    const scale = Math.min((size - pad * 2) / img.naturalWidth, (size - pad * 2) / img.naturalHeight);
    const dw = img.naturalWidth * scale;
    const dh = img.naturalHeight * scale;
    ctx.drawImage(img, x + (size - dw) / 2, y + (size - dh) / 2, dw, dh);
    ctx.restore();
    return;
  }
  ctx.fillStyle = bgColor;
  if (ctx.roundRect) {
    ctx.beginPath();
    ctx.roundRect(x, y, size, size, 6);
    ctx.fill();
  } else {
    ctx.fillRect(x, y, size, size);
  }
  ctx.fillStyle = '#ffffff';
  ctx.font = `bold ${Math.round(size * 0.46)}px ${SANS_FONT}`;
  ctx.textAlign = 'center';
  ctx.fillText(((title || 'R').trim()[0] || 'R').toUpperCase(), x + size / 2, y + size * 0.67);
  ctx.textAlign = 'left';
};

export const drawThreeCrossSellCardsStrip = (
  ctx,
  { curY, width = 800, crossSells = [], preloadedImagesMap = {}, preloadedSuggestionImage = null }
) => {
  if (!Array.isArray(crossSells) || crossSells.length === 0) return 0;
  let y = curY + 12;
  ctx.fillStyle = '#0f172a';
  ctx.font = `bold 11.5px ${SANS_FONT}`;
  ctx.fillText('Shops like yours also order  •  మీకు ఉపయోగపడేవి', 30, y + 13);
  y += 22;

  const gap = 12;
  const totalW = width - 60;
  const cardW = (totalW - gap * 2) / 3;
  const cardH = 82;
  const cardColors = ['#d97706', '#dc2626', '#059669'];

  crossSells.forEach((cs, i) => {
    const cx = 30 + i * (cardW + gap);
    ctx.fillStyle = '#f8fafc';
    if (ctx.roundRect) {
      ctx.beginPath();
      ctx.roundRect(cx, y, cardW, cardH, 8);
      ctx.fill();
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 1;
      ctx.stroke();
    } else {
      ctx.fillRect(cx, y, cardW, cardH);
    }

    const csImg = preloadedImagesMap[cs.image_url] || (i === 0 ? preloadedSuggestionImage : null);
    drawThumbOrBadge(ctx, csImg, cs.name, cx + 10, y + 12, 38, cardColors[i % cardColors.length]);

    const title = formatCrossSellDisplayName(cs.name || 'Depot Staple');
    ctx.fillStyle = '#0f172a';
    ctx.font = `bold 11.5px ${SANS_FONT}`;
    ctx.fillText(fitTextToWidth(ctx, title, cardW - 66), cx + 56, y + 26);

    const unitStr = formatCrossSellUnit(cs.packaging_unit || 'Packet');
    ctx.fillStyle = '#334155';
    ctx.font = `600 10px ${SANS_FONT}`;
    ctx.fillText(fitTextToWidth(ctx, `${unitStr}  •  In stock`, cardW - 66), cx + 56, y + 42);

    ctx.fillStyle = '#047857';
    ctx.font = `bold 10px ${SANS_FONT}`;
    ctx.fillText('Ask on WhatsApp →', cx + 56, y + 66);
  });

  return 116; // 12 + 22 + 82
};
