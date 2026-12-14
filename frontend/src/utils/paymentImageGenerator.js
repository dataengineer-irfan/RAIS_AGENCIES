/**
 * RAIS AGENCIES — High-Resolution Canvas Payment Settlement Receipt Generator
 * Generates an ultra-crisp, branded PNG payment receipt card client-side
 * for direct WhatsApp image sharing and 1-click downloads.
 */

import {
  formatInvoiceDateTime,
  formatCustomerDisplayName,
  deriveThreeCrossSells,
  deriveNextDispatchLabel,
} from './invoiceImageGenerator.js';
import { getProductImageUrl, preloadImage } from './productMediaMap.js';
import { saveOrShareBlob } from './mobileHelpers.js';
import { resolvePaymentOverallDue, resolvePaymentBuyerInfo } from './creditAccountHelpers.js';
import {
  SANS_FONT,
  cleanDisplayText,
  formatDisplayTitleCase,
  getDynamicSkuLabel,
  drawRaisBrandHeaderLeft,
  drawQuickLinksAndQrBanner,
  drawThankYouFooter,
  fitTextToWidth,
  buildPersonalThankYouText,
  drawSlantedStatusStamp,
  drawThreeCrossSellCardsStrip,
  CATALOGUE_QR_URL
} from './receiptCanvasHelpers.js';

const resolveEffectiveSettledItems = (payment, settledItems = []) => {
  if (Array.isArray(settledItems) && settledItems.length > 0) return settledItems;
  if (Array.isArray(payment?.settled_items) && payment.settled_items.length > 0) return payment.settled_items;
  if (Array.isArray(payment?.items) && payment.items.length > 0) return payment.items;
  const allocations = payment?.allocations || [];
  const found = [];
  try {
    const cachedInvoices = JSON.parse(localStorage.getItem('rais_cached_invoices') || '[]');
    const allocInvoiceIds = new Set(allocations.map(a => a.invoice_id).filter(Boolean));
    const allocInvoiceNums = new Set(allocations.map(a => a.invoice_number).filter(Boolean));
    cachedInvoices.forEach(inv => {
      if ((allocInvoiceIds.has(inv.id) || allocInvoiceNums.has(inv.invoice_number)) && Array.isArray(inv.items)) {
        found.push(...inv.items);
      }
    });
  } catch (_) {}
  return found;
};

const loadProductsWithCache = (products = []) => {
  if (Array.isArray(products) && products.length > 0) return products;
  try {
    const cached = JSON.parse(localStorage.getItem('rais_cached_products') || '[]');
    if (Array.isArray(cached) && cached.length > 0) return cached;
  } catch (_) {}
  return [];
};

export const generatePaymentCanvas = ({
  payment,
  customer,
  products = [],
  settledItems = [],
  restockSuggestion = null,
  includeRestockSuggestion = true,
  preloadedSuggestionImage = null,
  preloadedImagesMap = {}
}) => {
  const pNumber = payment?.payment_number || 'PAY-RECEIPT';
  const buyer = resolvePaymentBuyerInfo(payment, customer);
  const bName = buyer.businessName;
  const cPerson = buyer.contactPerson;
  const custName = formatDisplayTitleCase(formatCustomerDisplayName(bName, cPerson));
  const custPhone = cleanDisplayText(buyer.phone || '');
  const custAddress = cleanDisplayText(buyer.address || '');
  const extraPayNote = cleanDisplayText(buyer.extraNotes || '');
  const custCode = customer?.customer_code || payment?.customer_code || '';
  const method = (payment?.payment_method || 'CASH').toUpperCase();
  const fallbackRef = method === 'CASH' ? 'Direct Cash Settlement' : method === 'UPI' ? 'UPI Transfer' : 'Direct Bank Settlement';
  const refStr = payment?.reference_number || fallbackRef;

  const payAmt = parseFloat(payment?.amount || 0);
  const payAmtFormatted = payAmt.toLocaleString('en-IN', { minimumFractionDigits: 2 });
  const unallocAmt = parseFloat(payment?.unallocated_amount || 0);
  const overallDue = resolvePaymentOverallDue(payment, customer);
  const hasDueBalance = overallDue !== null && overallDue > 0.01;
  const { fullText: paymentDateTimeStr } = formatInvoiceDateTime(payment?.payment_date, payment?.created_at);
  const allocations = payment?.allocations || [];

  const effectiveSettledItems = resolveEffectiveSettledItems(payment, settledItems);
  const effectiveProducts = loadProductsWithCache(products);
  const custContext = bName || customer?.business_name || payment?.customer_name || '';

  const crossSells = includeRestockSuggestion !== false
    ? deriveThreeCrossSells(
        effectiveSettledItems,
        effectiveProducts,
        restockSuggestion || payment?.restock_suggestion,
        custContext,
        customer?.recent_purchases || customer?.customerPricingHistory,
        `${pNumber}|${custContext}`
      )
    : [];

  // Exact Pixel-Tight Canvas Sizing
  const scale = 2;
  const width = 800;
  const headerHeight = 160;
  const custBoxHeight = extraPayNote ? 92 : 76;
  const heroBoxHeight = 84;
  const tableHeaderHeight = 34;
  const rowHeight = 36;
  const tableHeight = tableHeaderHeight + Math.max(allocations.length, 1) * rowHeight;
  const unallocBannerH = unallocAmt > 0 ? 40 : 0;
  const ledgerStatusH = overallDue !== null ? 52 : 0;
  const crossSellHeight = crossSells.length > 0 ? 116 : 0;
  const linksBoxHeight = 186;
  const footerHeight = 132;
  const height =
    headerHeight + 14 +
    custBoxHeight + 14 +
    heroBoxHeight + 14 +
    tableHeight + 12 +
    unallocBannerH +
    ledgerStatusH +
    crossSellHeight + 12 +
    linksBoxHeight + 12 +
    footerHeight;

  const canvas = document.createElement('canvas');
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);

  // Background & Border
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1;
  ctx.strokeRect(1, 1, width - 2, height - 2);

  // 1. Header Banner (Deep Navy #0f172a with Standee Metallic Gold #e5b84b)
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, width, headerHeight);
  ctx.fillStyle = '#e5b84b';
  ctx.fillRect(0, headerHeight - 4, width, 4);

  drawRaisBrandHeaderLeft(ctx, {
    accentColor: '#e5b84b',
    contactLine: 'Accounts Desk: +91 93474 53135 • 95732 61696  •  Email: Rais.frozenfoods@gmail.com',
  });

  // Right Header Badge
  ctx.fillStyle = '#1e293b';
  if (ctx.roundRect) {
    ctx.beginPath();
    ctx.roundRect(width - 240, 22, 210, 115, 8);
    ctx.fill();
    ctx.strokeStyle = '#334155';
    ctx.stroke();
  } else {
    ctx.fillRect(width - 240, 22, 210, 115);
  }

  ctx.fillStyle = '#f8fafc';
  ctx.font = `bold 11.5px ${SANS_FONT}`;
  ctx.fillText('SETTLEMENT RECEIPT', width - 225, 48);

  ctx.fillStyle = '#e5b84b';
  ctx.font = `bold 14.5px ${SANS_FONT}`;
  ctx.fillText(`#${pNumber}`, width - 225, 68);

  ctx.fillStyle = '#cbd5e1';
  ctx.font = `500 11px ${SANS_FONT}`;
  ctx.fillText(`Date: ${paymentDateTimeStr}`, width - 225, 88);

  if (hasDueBalance) {
    ctx.fillStyle = '#fbbf24';
    ctx.font = `900 16px ${SANS_FONT}`;
    ctx.fillText(
      fitTextToWidth(ctx, `DUE ₹${overallDue.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`, 185),
      width - 225,
      117
    );
  } else {
    const billSummary = allocations.length > 0
      ? `${allocations.length} ${allocations.length === 1 ? 'Bill Settled' : 'Bills Settled'}  •  ${method}`
      : `On-Account Receipt  •  ${method}`;
    ctx.fillStyle = '#34d399';
    ctx.font = `600 11px ${SANS_FONT}`;
    ctx.fillText(fitTextToWidth(ctx, billSummary, 185), width - 225, 116);
  }

  // Slanted Status Stamp (PAID / PARTIAL DUE) matching invoices
  drawSlantedStatusStamp(
    ctx,
    hasDueBalance
      ? {
          text: 'SETTLED',
          w: 96,
          font: `900 13.5px ${SANS_FONT}`,
          border: '#f59e0b',
          fill: 'rgba(245, 158, 11, 0.16)',
          textCol: '#fbbf24',
          cx: width - 302,
          cy: 62,
        }
      : {
          text: 'PAID',
          w: 84,
          font: `900 15px ${SANS_FONT}`,
          border: '#10b981',
          fill: 'rgba(16, 185, 129, 0.14)',
          textCol: '#34d399',
          cx: width - 296,
          cy: 62,
        }
  );

  // 2. Customer Info Card
  let curY = headerHeight + 14;
  ctx.fillStyle = '#f8fafc';
  if (ctx.roundRect) {
    ctx.beginPath();
    ctx.roundRect(30, curY, width - 60, custBoxHeight, 8);
    ctx.fill();
    ctx.strokeStyle = '#cbd5e1';
    ctx.stroke();
  } else {
    ctx.fillRect(30, curY, width - 60, custBoxHeight);
  }

  ctx.fillStyle = '#475569';
  ctx.font = `bold 10px ${SANS_FONT}`;
  ctx.fillText('RECEIVED FROM:', 46, curY + 20);

  ctx.fillStyle = '#0f172a';
  ctx.font = `bold 15px ${SANS_FONT}`;
  const topCustLine = [custName, custPhone].filter(Boolean).join('  •  ');
  ctx.fillText(fitTextToWidth(ctx, topCustLine, width - 110), 46, curY + 41);

  ctx.fillStyle = '#334155';
  ctx.font = `500 11.5px ${SANS_FONT}`;
  const metaParts = [];
  if (custCode) metaParts.push(`Code: ${custCode}`);
  if (buyer.hasWalkInOrParty && buyer.accountLabel) metaParts.push(`Account: ${buyer.accountLabel}`);
  if (custAddress) metaParts.push(custAddress);
  ctx.fillText(fitTextToWidth(ctx, metaParts.join('  •  ') || 'Depot Ledger Account', width - 110), 46, curY + 60);

  if (extraPayNote) {
    ctx.fillStyle = '#92400e';
    ctx.font = `bold 11px ${SANS_FONT}`;
    ctx.fillText(`Party / Notes: ${extraPayNote.slice(0, 74)}`, 46, curY + 79);
  }

  // 3. Hero Amount Received Box
  curY += custBoxHeight + 14;
  ctx.fillStyle = '#ecfdf5';
  if (ctx.roundRect) {
    ctx.beginPath();
    ctx.roundRect(30, curY, width - 60, heroBoxHeight, 8);
    ctx.fill();
    ctx.strokeStyle = '#86efac';
    ctx.stroke();
  } else {
    ctx.fillRect(30, curY, width - 60, heroBoxHeight);
  }

  ctx.fillStyle = '#047857';
  ctx.font = `bold 11px ${SANS_FONT}`;
  ctx.fillText('TOTAL AMOUNT SETTLED & RECEIVED:', 48, curY + 25);

  ctx.fillStyle = '#065f46';
  ctx.font = `800 28px ${SANS_FONT}`;
  ctx.fillText(`₹${payAmtFormatted}`, 48, curY + 61);

  ctx.fillStyle = '#0f172a';
  ctx.font = `bold 12px ${SANS_FONT}`;
  ctx.fillText(`Payment Mode: ${method}`, width - 320, curY + 28);

  ctx.fillStyle = '#334155';
  ctx.font = `500 11px ${SANS_FONT}`;
  ctx.fillText(`Ref / UTR: ${refStr}`, width - 320, curY + 50);

  const dispatchMsg = deriveNextDispatchLabel(payment?.payment_date, payment?.created_at);
  if (dispatchMsg) {
    ctx.fillStyle = '#047857';
    ctx.font = `600 10.5px ${SANS_FONT}`;
    ctx.fillText(dispatchMsg, width - 320, curY + 70);
  }

  // 4. Allocations Table
  curY += heroBoxHeight + 14;
  const payTableX = 30;
  const payTableWidth = width - 60;
  const payTableRightX = payTableX + payTableWidth - 18;

  ctx.fillStyle = '#0f172a';
  ctx.fillRect(payTableX, curY, payTableWidth, tableHeaderHeight);

  ctx.fillStyle = '#f8fafc';
  ctx.font = `bold 11px ${SANS_FONT}`;
  ctx.textAlign = 'left';
  ctx.fillText('#', 44, curY + 22);
  ctx.fillText('ALLOCATED INVOICE #', 80, curY + 22);
  ctx.fillText('ALLOCATION DATE', 440, curY + 22);
  ctx.textAlign = 'right';
  ctx.fillText('SETTLED AMOUNT (₹)', payTableRightX, curY + 22);
  ctx.textAlign = 'left';

  curY += tableHeaderHeight;
  if (allocations.length > 0) {
    allocations.forEach((a, idx) => {
      ctx.fillStyle = idx % 2 === 0 ? '#ffffff' : '#f8fafc';
      ctx.fillRect(payTableX, curY, payTableWidth, rowHeight);

      ctx.strokeStyle = '#f1f5f9';
      ctx.beginPath();
      ctx.moveTo(payTableX, curY + rowHeight);
      ctx.lineTo(payTableX + payTableWidth, curY + rowHeight);
      ctx.stroke();

      ctx.fillStyle = '#64748b';
      ctx.font = `500 11px ${SANS_FONT}`;
      ctx.textAlign = 'left';
      ctx.fillText(String(idx + 1), 44, curY + 22);

      const invNum = a.invoice_number || `INV-${a.invoice_id?.slice(0, 8) || idx + 1}`;
      ctx.fillStyle = '#0f172a';
      ctx.font = `bold 12px ${SANS_FONT}`;
      ctx.fillText(`Bill #${invNum}`, 80, curY + 22);

      let allocDate = payment?.payment_date || '-';
      if (a.allocated_at) {
        try {
          const d = new Date(a.allocated_at);
          allocDate = d.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric' });
        } catch {}
      }
      ctx.fillStyle = '#475569';
      ctx.font = `500 11px ${SANS_FONT}`;
      ctx.fillText(allocDate, 440, curY + 22);

      const allocAmtFormatted = parseFloat(a.allocated_amount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 });
      ctx.fillStyle = '#047857';
      ctx.font = `bold 12px ${SANS_FONT}`;
      ctx.textAlign = 'right';
      ctx.fillText(`₹${allocAmtFormatted}`, payTableRightX, curY + 22);
      ctx.textAlign = 'left';

      curY += rowHeight;
    });
  } else {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(payTableX, curY, payTableWidth, rowHeight);
    ctx.fillStyle = '#475569';
    ctx.font = `italic 11.5px ${SANS_FONT}`;
    ctx.fillText('Direct credit settlement recorded against customer account ledger.', 80, curY + 22);
    curY += rowHeight;
  }

  // 5. Ledger Balance & Advance Credit Notes
  curY += 12;
  if (unallocAmt > 0) {
    ctx.fillStyle = '#fef3c7';
    if (ctx.roundRect) {
      ctx.beginPath();
      ctx.roundRect(30, curY, width - 60, 32, 6);
      ctx.fill();
      ctx.strokeStyle = '#fde68a';
      ctx.stroke();
    } else {
      ctx.fillRect(30, curY, width - 60, 32);
    }
    ctx.fillStyle = '#b45309';
    ctx.font = `bold 11px ${SANS_FONT}`;
    ctx.fillText(`Advance / On-Account Credit Retained: ₹${unallocAmt.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`, 46, curY + 20);
    curY += 40;
  }

  if (overallDue !== null) {
    if (overallDue > 0.01) {
      ctx.fillStyle = '#fff1f2';
      if (ctx.roundRect) {
        ctx.beginPath();
        ctx.roundRect(30, curY, width - 60, 42, 8);
        ctx.fill();
        ctx.strokeStyle = '#fecdd3';
        ctx.stroke();
      } else {
        ctx.fillRect(30, curY, width - 60, 42);
      }
      ctx.fillStyle = '#9f1239';
      ctx.font = `bold 11.5px ${SANS_FONT}`;
      ctx.fillText('CURRENT REMAINING LEDGER DUE BALANCE:', 46, curY + 25);

      ctx.fillStyle = '#dc2626';
      ctx.font = `bold 16px ${SANS_FONT}`;
      ctx.textAlign = 'right';
      ctx.fillText(`₹${overallDue.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`, width - 48, curY + 26);
      ctx.textAlign = 'left';
    } else {
      ctx.fillStyle = '#ecfdf5';
      if (ctx.roundRect) {
        ctx.beginPath();
        ctx.roundRect(30, curY, width - 60, 42, 8);
        ctx.fill();
        ctx.strokeStyle = '#86efac';
        ctx.stroke();
      } else {
        ctx.fillRect(30, curY, width - 60, 42);
      }
      ctx.fillStyle = '#047857';
      ctx.font = `bold 12px ${SANS_FONT}`;
      ctx.fillText('✓ CURRENT LEDGER STATUS: ALL DUES FULLY CLEARED (₹0.00)', 46, curY + 25);
    }
    curY += 52;
  }

  // 5a. 3-Card Smart Cross-Sell Strip (Matches Invoice Design — Zero Prices)
  curY += drawThreeCrossSellCardsStrip(ctx, {
    curY,
    width,
    crossSells,
    preloadedImagesMap,
    preloadedSuggestionImage,
  });

  // 5b. Dark Navy Hero 1-QR All-in-1 Banner
  curY += 12;
  const qrData = hasDueBalance
    ? `upi://pay?pa=9347453135@ybl&pn=RAIS%20AGENCIES&am=${overallDue.toFixed(2)}&cu=INR&tn=${encodeURIComponent('Balance ' + pNumber)}`
    : CATALOGUE_QR_URL;
  const linksBannerH = drawQuickLinksAndQrBanner(ctx, {
    curY,
    width,
    skuLabel: getDynamicSkuLabel(effectiveProducts),
    qrData,
    qrLabel: hasDueBalance ? 'SCAN TO PAY' : 'SCAN ME',
    qrLabelColor: hasDueBalance ? '#b45309' : '#047857',
  });

  curY += linksBannerH + 12;

  // 6. Personalized Warm Thank You Strip + Cold-Chain Depot Footer
  drawThankYouFooter(ctx, {
    curY,
    width,
    footerHeight,
    generatedLine: `Generated electronically on ${paymentDateTimeStr}. Computer generated settlement receipt — no physical signature required.`,
    thankYouText: buildPersonalThankYouText(bName, ctx, width - 90),
  });

  return canvas;
};

export const generatePaymentBlob = async (data) => {
  let preloadedImg = null;
  const preloadedImagesMap = {};
  try {
    const effectiveProducts = loadProductsWithCache(data?.products);
    const buyer = resolvePaymentBuyerInfo(data?.payment, data?.customer);
    const custContext = buyer.businessName || data?.customer?.business_name || data?.payment?.customer_name || '';
    const effectiveSettled = resolveEffectiveSettledItems(data?.payment, data?.settledItems);
    const pNumber = data?.payment?.payment_number || 'PAY-RECEIPT';

    const crossSells = data?.includeRestockSuggestion !== false
      ? deriveThreeCrossSells(
          effectiveSettled,
          effectiveProducts,
          data?.restockSuggestion || data?.payment?.restock_suggestion,
          custContext,
          data?.customer?.recent_purchases || data?.customer?.customerPricingHistory,
          `${pNumber}|${custContext}`
        )
      : [];

    const urls = Array.from(
      new Set(crossSells.map((cs) => cs.image_url || getProductImageUrl(cs)).filter(Boolean))
    );
    await Promise.all(
      urls.map(async (u) => {
        const img = await preloadImage(u, 2000);
        if (img) preloadedImagesMap[u] = img;
      })
    );
    if (crossSells[0]?.image_url) {
      preloadedImg = preloadedImagesMap[crossSells[0].image_url] || null;
    }
  } catch (err) {
    console.warn('Payment cross-sell preload failed gracefully:', err);
  }

  const canvas = generatePaymentCanvas({
    ...data,
    preloadedSuggestionImage: preloadedImg,
    preloadedImagesMap
  });

  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Canvas blob generation failed'));
      },
      'image/png',
      0.95
    );
  });
};

export const generatePaymentFile = async (data) => {
  const blob = await generatePaymentBlob(data);
  const pNumber = data?.payment?.payment_number || 'RECEIPT';
  return new File([blob], `RAIS_Receipt_${pNumber}.png`, { type: 'image/png' });
};

export const downloadPaymentImage = async (data) => {
  const blob = await generatePaymentBlob(data);
  const pNumber = data?.payment?.payment_number || 'RECEIPT';
  return saveOrShareBlob(blob, `RAIS_Receipt_${pNumber}.png`, 'image/png', `RAIS Receipt #${pNumber}`);
};
