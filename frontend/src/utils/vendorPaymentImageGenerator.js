/**
 * RAIS AGENCIES — Vendor Payment Advice, Contra Notice & Ledger Statement Image Generator
 * Reuses receiptCanvasHelpers for zero duplication and zero DB egress.
 */

import {
  SANS_FONT,
  cleanDisplayText,
  drawRaisBrandHeaderLeft,
  drawSlantedStatusStamp,
  fitTextToWidth,
  numberToIndianWords,
} from './receiptCanvasHelpers.js';
import { saveOrShareBlob } from './mobileHelpers.js';

const formatINR = (v) =>
  `₹${Number(v || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export const generateVendorAdviceCanvas = ({
  vendor,
  entry = null, // { type, ref, date, amount, detail, status, notes } OR null for full statement
  ledgerData = null,
}) => {
  const isStatement = !entry;
  const vName = cleanDisplayText(vendor?.business_name || ledgerData?.business_name || 'Supplier');
  const vPhone = cleanDisplayText(vendor?.phone || '');
  const vContact = cleanDisplayText(vendor?.contact_person || '');
  const vCode = vendor?.customer_code || '';
  const vGstin = vendor?.gstin ? `GSTIN: ${vendor.gstin}` : '';

  const payableNow = Number(ledgerData?.payable_by_rais ?? vendor?.payable_by_rais ?? 0);
  const receivableNow = Number(ledgerData?.receivable_by_rais ?? vendor?.receivable_by_rais ?? 0);
  const recentEntries = (ledgerData?.entries || []).slice(0, 8);

  const width = 800;
  const scale = 2;
  const headerH = 152;
  const partyBoxH = 74;
  const heroH = isStatement ? 0 : 104;
  const tableRowsCount = isStatement ? Math.max(recentEntries.length, 1) : 0;
  const tableH = isStatement ? 34 + tableRowsCount * 34 + 14 : 0;
  const summaryH = 82;
  const footerH = 84;
  const height = headerH + 14 + partyBoxH + 14 + (heroH ? heroH + 14 : 0) + tableH + summaryH + 14 + footerH;

  const canvas = document.createElement('canvas');
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1;
  ctx.strokeRect(1, 1, width - 2, height - 2);

  // Header
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, width, headerH);
  ctx.fillStyle = '#e5b84b';
  ctx.fillRect(0, headerH - 4, width, 4);

  drawRaisBrandHeaderLeft(ctx, {
    accentColor: '#e5b84b',
    contactLine: 'Accounts Desk: +91 93474 53135 • 95732 61696  •  Email: Rais.frozenfoods@gmail.com',
  });

  // Right badge
  ctx.fillStyle = '#1e293b';
  if (ctx.roundRect) {
    ctx.beginPath();
    ctx.roundRect(width - 245, 20, 215, 112, 8);
    ctx.fill();
    ctx.strokeStyle = '#334155';
    ctx.stroke();
  } else {
    ctx.fillRect(width - 245, 20, 215, 112);
  }

  const badgeTitle = isStatement
    ? 'VENDOR STATEMENT'
    : entry.type === 'CONTRA'
      ? 'CONTRA SETTLEMENT'
      : entry.type === 'PURCHASE_RETURN'
        ? 'DEBIT / RETURN NOTE'
        : 'PAYMENT ADVICE';
  ctx.fillStyle = '#f8fafc';
  ctx.font = `bold 11px ${SANS_FONT}`;
  ctx.fillText(badgeTitle, width - 230, 44);

  ctx.fillStyle = '#e5b84b';
  ctx.font = `bold 14px ${SANS_FONT}`;
  ctx.fillText(isStatement ? (vCode || 'ACCOUNT') : `#${entry.ref}`, width - 230, 66);

  ctx.fillStyle = '#cbd5e1';
  ctx.font = `500 11px ${SANS_FONT}`;
  const dtText = isStatement ? new Date().toISOString().slice(0, 10) : entry.date;
  ctx.fillText(`Date: ${dtText}`, width - 230, 88);

  const stampText = isStatement ? 'STATEMENT' : (entry.status === 'APPROVED' ? 'APPROVED' : 'PENDING');
  drawSlantedStatusStamp(ctx, {
    text: stampText,
    w: 102,
    font: `900 13px ${SANS_FONT}`,
    border: stampText === 'PENDING' ? '#f59e0b' : '#10b981',
    fill: stampText === 'PENDING' ? 'rgba(245, 158, 11, 0.16)' : 'rgba(16, 185, 129, 0.14)',
    textCol: stampText === 'PENDING' ? '#fbbf24' : '#34d399',
    cx: width - 306,
    cy: 62,
  });

  // Party box
  let curY = headerH + 14;
  ctx.fillStyle = '#f8fafc';
  if (ctx.roundRect) {
    ctx.beginPath();
    ctx.roundRect(30, curY, width - 60, partyBoxH, 8);
    ctx.fill();
    ctx.strokeStyle = '#cbd5e1';
    ctx.stroke();
  } else {
    ctx.fillRect(30, curY, width - 60, partyBoxH);
  }
  ctx.fillStyle = '#475569';
  ctx.font = `bold 10px ${SANS_FONT}`;
  ctx.fillText('PAID TO / VENDOR PARTY:', 46, curY + 20);

  ctx.fillStyle = '#0f172a';
  ctx.font = `bold 15px ${SANS_FONT}`;
  const titleLine = [vName, vContact ? `(${vContact})` : '', vPhone].filter(Boolean).join('  •  ');
  ctx.fillText(fitTextToWidth(ctx, titleLine, width - 110), 46, curY + 42);

  ctx.fillStyle = '#475569';
  ctx.font = `500 11px ${SANS_FONT}`;
  const subParts = [vCode ? `Code: ${vCode}` : '', vGstin, vendor?.payment_terms ? `Terms: ${vendor.payment_terms}` : ''].filter(Boolean);
  ctx.fillText(subParts.join('  •  ') || 'Registered Supplier Account', 46, curY + 60);

  curY += partyBoxH + 14;

  // Single-transaction Hero box
  if (!isStatement) {
    ctx.fillStyle = '#ecfdf5';
    if (ctx.roundRect) {
      ctx.beginPath();
      ctx.roundRect(30, curY, width - 60, heroH, 8);
      ctx.fill();
      ctx.strokeStyle = '#86efac';
      ctx.stroke();
    } else {
      ctx.fillRect(30, curY, width - 60, heroH);
    }

    ctx.fillStyle = '#047857';
    ctx.font = `bold 11px ${SANS_FONT}`;
    ctx.fillText(
      entry.type === 'CONTRA'
        ? 'MUTUAL CONTRA SETTLEMENT AMOUNT:'
        : entry.type === 'PURCHASE_RETURN'
          ? 'PURCHASE RETURN CREDIT ADJUSTED:'
          : 'AMOUNT REMITTED / PAID BY RAIS AGENCIES:',
      46,
      curY + 24
    );

    ctx.fillStyle = '#065f46';
    ctx.font = `800 28px ${SANS_FONT}`;
    ctx.fillText(formatINR(entry.amount), 46, curY + 60);

    ctx.fillStyle = '#334155';
    ctx.font = `600 10.5px ${SANS_FONT}`;
    ctx.fillText(fitTextToWidth(ctx, numberToIndianWords(entry.amount), width - 380), 46, curY + 86);

    ctx.fillStyle = '#0f172a';
    ctx.font = `bold 12px ${SANS_FONT}`;
    ctx.fillText(`Details: ${entry.detail || entry.type}`, width - 320, curY + 34);
    if (entry.notes) {
      ctx.fillStyle = '#475569';
      ctx.font = `500 11px ${SANS_FONT}`;
      ctx.fillText(fitTextToWidth(ctx, `Notes: ${entry.notes}`, 280), width - 320, curY + 58);
    }

    curY += heroH + 14;
  } else {
    // Statement Ledger Table
    const tx = 30;
    const tw = width - 60;
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(tx, curY, tw, 34);
    ctx.fillStyle = '#f8fafc';
    ctx.font = `bold 10.5px ${SANS_FONT}`;
    ctx.fillText('DATE', tx + 14, curY + 21);
    ctx.fillText('REFERENCE / TYPE', tx + 115, curY + 21);
    ctx.fillText('DETAILS', tx + 320, curY + 21);
    ctx.textAlign = 'right';
    ctx.fillText('AMOUNT', tx + tw - 125, curY + 21);
    ctx.fillText('PAYABLE BAL', tx + tw - 14, curY + 21);
    ctx.textAlign = 'left';
    curY += 34;

    if (recentEntries.length === 0) {
      ctx.fillStyle = '#64748b';
      ctx.font = `italic 11px ${SANS_FONT}`;
      ctx.fillText('No ledger transactions recorded.', tx + 14, curY + 22);
      curY += 34;
    } else {
      recentEntries.forEach((e, idx) => {
        ctx.fillStyle = idx % 2 === 0 ? '#ffffff' : '#f8fafc';
        ctx.fillRect(tx, curY, tw, 34);
        ctx.strokeStyle = '#f1f5f9';
        ctx.beginPath();
        ctx.moveTo(tx, curY + 34);
        ctx.lineTo(tx + tw, curY + 34);
        ctx.stroke();

        ctx.fillStyle = '#475569';
        ctx.font = `500 10.5px ${SANS_FONT}`;
        ctx.fillText(e.date, tx + 14, curY + 21);

        ctx.fillStyle = '#0f172a';
        ctx.font = `bold 11px ${SANS_FONT}`;
        ctx.fillText(fitTextToWidth(ctx, `${e.ref} (${e.type})`, 195), tx + 115, curY + 21);

        ctx.fillStyle = '#475569';
        ctx.font = `500 10.5px ${SANS_FONT}`;
        ctx.fillText(fitTextToWidth(ctx, e.detail || e.status, 180), tx + 320, curY + 21);

        ctx.textAlign = 'right';
        ctx.fillStyle = e.direction === 'PAYABLE+' ? '#b91c1c' : '#047857';
        ctx.font = `bold 11px ${SANS_FONT}`;
        ctx.fillText(`${e.direction === 'PAYABLE+' ? '+' : '-'}${formatINR(e.amount)}`, tx + tw - 125, curY + 21);

        ctx.fillStyle = '#0f172a';
        ctx.fillText(formatINR(e.running_payable ?? 0), tx + tw - 14, curY + 21);
        ctx.textAlign = 'left';
        curY += 34;
      });
    }
    curY += 14;
  }

  // Closing Balance Summary Box
  ctx.fillStyle = '#f8fafc';
  if (ctx.roundRect) {
    ctx.beginPath();
    ctx.roundRect(30, curY, width - 60, summaryH, 8);
    ctx.fill();
    ctx.strokeStyle = '#cbd5e1';
    ctx.stroke();
  } else {
    ctx.fillRect(30, curY, width - 60, summaryH);
  }

  ctx.fillStyle = '#334155';
  ctx.font = `bold 11.5px ${SANS_FONT}`;
  ctx.fillText('CURRENT ACCOUNT POSITION (AS OF TODAY):', 46, curY + 28);

  ctx.fillStyle = payableNow > 0.01 ? '#dc2626' : '#047857';
  ctx.font = `800 15px ${SANS_FONT}`;
  ctx.fillText(`Payable by RAIS: ${formatINR(payableNow)}`, 46, curY + 56);

  if (receivableNow > 0.01) {
    ctx.fillStyle = '#047857';
    ctx.font = `bold 13px ${SANS_FONT}`;
    ctx.textAlign = 'right';
    ctx.fillText(`Receivable from Party: ${formatINR(receivableNow)}`, width - 46, curY + 56);
    ctx.textAlign = 'left';
  }

  curY += summaryH + 14;

  // Footer
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, curY, width, footerH);
  ctx.strokeStyle = '#cbd5e1';
  ctx.beginPath();
  ctx.moveTo(0, curY);
  ctx.lineTo(width, curY);
  ctx.stroke();

  ctx.fillStyle = '#0f172a';
  ctx.font = `bold 11.5px ${SANS_FONT}`;
  ctx.fillText(`Issued by RAIS AGENCIES — Rayachoty Central Cold-Chain Depot`, 30, curY + 28);
  ctx.fillStyle = '#475569';
  ctx.font = `500 10.5px ${SANS_FONT}`;
  ctx.fillText('For account reconciliation queries contact +91 93474 53135 / +91 95732 61696', 30, curY + 52);

  return canvas;
};

export const downloadAndShareVendorAdvice = async ({ vendor, entry = null, ledgerData = null }) => {
  const canvas = generateVendorAdviceCanvas({ vendor, entry, ledgerData });
  const blob = await new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Blob failed'))), 'image/png', 0.95);
  });
  const ref = entry?.ref || `Statement_${vendor?.customer_code || 'Vendor'}`;
  const filename = `RAIS_${ref}.png`;
  const title = entry ? `RAIS ${entry.type} #${ref}` : `RAIS Statement — ${vendor?.business_name || ''}`;
  await saveOrShareBlob(blob, filename, 'image/png', title);

  const phone = String(vendor?.phone || '').replace(/\D/g, '');
  if (phone.length >= 10) {
    const waNum = phone.length === 10 ? `91${phone}` : phone;
    const payableNow = Number(ledgerData?.payable_by_rais ?? vendor?.payable_by_rais ?? 0);
    const msg = entry
      ? `*RAIS AGENCIES — Payment / Settlement Advice*\nParty: *${vendor?.business_name || ''}*\nRef: *${entry.ref}* (${entry.date})\nAmount: *${formatINR(entry.amount)}* (${entry.detail || entry.type})\nCurrent Payable Balance: *${formatINR(payableNow)}*`
      : `*RAIS AGENCIES — Vendor Account Statement*\nParty: *${vendor?.business_name || ''}*\nCurrent Payable Balance: *${formatINR(payableNow)}*`;
    try {
      window.open(`https://wa.me/${waNum}?text=${encodeURIComponent(msg)}`, '_blank', 'noopener,noreferrer');
    } catch (_) {}
  }
};
