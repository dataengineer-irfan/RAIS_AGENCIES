/**
 * RAIS AGENCIES — High-Resolution Canvas Payment Settlement Receipt Generator
 * Generates an ultra-crisp, branded PNG payment receipt card client-side
 * for direct WhatsApp image sharing and 1-click downloads.
 */

import { formatInvoiceDateTime, formatCustomerDisplayName, deriveRestockSuggestion } from './invoiceImageGenerator.js';
import { getProductImageUrl, preloadImage, getTeluguCompanionPhrase } from './productMediaMap.js';
import { saveOrShareBlob } from './mobileHelpers.js';
import { resolvePaymentOverallDue, resolvePaymentBuyerInfo } from './creditAccountHelpers.js';
import {
  cleanDisplayText,
  formatDisplayTitleCase,
  getDynamicSkuLabel,
  polishTeluguText,
  drawRaisBrandHeaderLeft,
  drawQuickLinksAndQrBanner,
  drawThankYouFooter,
  CATALOGUE_QR_URL
} from './receiptCanvasHelpers.js';

export const generatePaymentCanvas = ({
  payment,
  customer,
  products = [],
  settledItems = [],
  restockSuggestion = null,
  includeRestockSuggestion = true,
  preloadedSuggestionImage = null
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

  let overallDue = resolvePaymentOverallDue(payment, customer);

  const { fullText: paymentDateTimeStr } = formatInvoiceDateTime(payment?.payment_date, payment?.created_at);

  const allocations = payment?.allocations || [];

  // Collect all items from the settled invoices to strictly exclude them from cross-sell
  const effectiveSettledItems = [];
  if (Array.isArray(settledItems) && settledItems.length > 0) {
    effectiveSettledItems.push(...settledItems);
  } else if (Array.isArray(payment?.settled_items) && payment.settled_items.length > 0) {
    effectiveSettledItems.push(...payment.settled_items);
  } else if (Array.isArray(payment?.items) && payment.items.length > 0) {
    effectiveSettledItems.push(...payment.items);
  } else {
    try {
      const cachedInvoices = JSON.parse(localStorage.getItem('rais_cached_invoices') || '[]');
      const allocInvoiceIds = new Set((allocations || []).map(a => a.invoice_id).filter(Boolean));
      const allocInvoiceNums = new Set((allocations || []).map(a => a.invoice_number).filter(Boolean));
      cachedInvoices.forEach(inv => {
        if (allocInvoiceIds.has(inv.id) || allocInvoiceNums.has(inv.invoice_number)) {
          if (Array.isArray(inv.items)) {
            effectiveSettledItems.push(...inv.items);
          }
        }
      });
    } catch (_) {}
  }

  // Derive companion restock suggestion (strictly ZERO PRICES & NEVER recommend settled items)
  let effectiveProducts = products;
  if (!effectiveProducts || !effectiveProducts.length) {
    try {
      const cached = JSON.parse(localStorage.getItem('rais_cached_products') || '[]');
      if (Array.isArray(cached) && cached.length > 0) effectiveProducts = cached;
    } catch (_) {}
  }
  const custContext = customer?.business_name || payment?.customer_name || '';
  const suggestion = includeRestockSuggestion !== false
    ? (restockSuggestion || payment?.restock_suggestion || deriveRestockSuggestion(effectiveSettledItems, effectiveProducts || [], null, custContext))
    : null;
  const restockStripHeight = suggestion ? 84 : 0;

  // Canvas Sizing
  const scale = 2; // 2x Retina / Mobile High-DPI
  const width = 800;
  const headerHeight = 155;
  const custBoxHeight = extraPayNote ? 96 : 80;
  const heroBoxHeight = 85;
  const tableHeaderHeight = 36;
  const rowHeight = 36;
  const tableHeight = tableHeaderHeight + (Math.max(allocations.length, 1) * rowHeight) + 15;
  const ledgerBoxHeight = 75;
  const linksBoxHeight = 198;
  const footerHeight = 132;
  const height = headerHeight + 20 + custBoxHeight + 15 + heroBoxHeight + 15 + tableHeight + ledgerBoxHeight + restockStripHeight + linksBoxHeight + footerHeight;

  const canvas = document.createElement('canvas');
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);

  // Background
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);

  // Outer Border
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 1;
  ctx.strokeRect(1, 1, width - 2, height - 2);

  // 1. Header Banner (Deep Navy #0f172a with Emerald Accent)
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, width, headerHeight);

  // Emerald accent bar
  ctx.fillStyle = '#10b981';
  ctx.fillRect(0, headerHeight - 4, width, 4);

  // Brand Header Left (Logo Badge + Depot Address + Accounts Desk & Email + Website)
  drawRaisBrandHeaderLeft(ctx, {
    accentColor: '#10b981',
    contactLine: 'Accounts Desk: +91 93474 53135 • 95732 61696  •  Email: Rais.frozenfoods@gmail.com',
  });

  // Right Side Header Badge
  ctx.fillStyle = '#1e293b';
  if (ctx.roundRect) {
    ctx.beginPath();
    ctx.roundRect(width - 245, 18, 215, 105, 8);
    ctx.fill();
    ctx.strokeStyle = '#334155';
    ctx.stroke();
  } else {
    ctx.fillRect(width - 245, 18, 215, 105);
  }

  ctx.fillStyle = '#f8fafc';
  ctx.font = 'bold 11px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.fillText('SETTLEMENT RECEIPT', width - 230, 40);

  ctx.fillStyle = '#10b981';
  ctx.font = 'bold 15px monospace';
  ctx.fillText(`#${pNumber}`, width - 230, 62);

  ctx.fillStyle = '#94a3b8';
  ctx.font = '400 11px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.fillText(`Date: ${paymentDateTimeStr}`, width - 230, 82);

  ctx.fillStyle = '#10b981';
  ctx.font = 'bold 11px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.fillText('STATUS: CONFIRMED', width - 230, 104);

  // 2. Customer Info Card
  let curY = headerHeight + 15;
  ctx.fillStyle = '#f8fafc';
  if (ctx.roundRect) {
    ctx.beginPath();
    ctx.roundRect(30, curY, width - 60, custBoxHeight, 8);
    ctx.fill();
    ctx.strokeStyle = '#e2e8f0';
    ctx.stroke();
  } else {
    ctx.fillRect(30, curY, width - 60, custBoxHeight);
  }

  ctx.fillStyle = '#64748b';
  ctx.font = 'bold 10px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.fillText('RECEIVED FROM (CUSTOMER / SHOP ACCOUNT):', 46, curY + 22);

  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 15px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  const fitCustName = ctx.measureText(custName).width > 700
    ? (() => {
        let s = custName;
        while (s.length > 4 && ctx.measureText(s + '...').width > 700) s = s.slice(0, -1);
        return s + '...';
      })()
    : custName;
  ctx.fillText(fitCustName, 46, curY + 44);

  ctx.fillStyle = '#475569';
  ctx.font = '400 11px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  const metaParts = [
    `Phone: ${custPhone || '-'}`,
    `Code: ${custCode || '-'}`,
    buyer.hasWalkInOrParty && buyer.accountLabel ? `Account: ${buyer.accountLabel}` : (custAddress || 'Depot Ledger Account'),
  ];
  if (buyer.hasWalkInOrParty && custAddress) metaParts.push(custAddress);
  const metaText = metaParts.join('  •  ');
  ctx.fillText(metaText, 46, curY + 64);

  if (extraPayNote) {
    ctx.fillStyle = '#92400e';
    ctx.font = 'bold 11px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    ctx.fillText(`Party / Notes: ${extraPayNote.slice(0, 74)}`, 46, curY + 84);
  }

  // 3. Hero Amount Received Box
  curY += custBoxHeight + 15;
  ctx.fillStyle = '#ecfdf5';
  if (ctx.roundRect) {
    ctx.beginPath();
    ctx.roundRect(30, curY, width - 60, heroBoxHeight, 8);
    ctx.fill();
    ctx.strokeStyle = '#a7f3d0';
    ctx.stroke();
  } else {
    ctx.fillRect(30, curY, width - 60, heroBoxHeight);
  }

  ctx.fillStyle = '#047857';
  ctx.font = 'bold 11px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.fillText('TOTAL AMOUNT SETTLED & RECEIVED:', 48, curY + 26);

  ctx.fillStyle = '#065f46';
  ctx.font = 'bold 28px monospace';
  ctx.fillText(`₹${payAmtFormatted}`, 48, curY + 62);

  // Right details in Hero box
  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 12px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.fillText(`Payment Mode: ${method}`, width - 320, curY + 30);

  ctx.fillStyle = '#475569';
  ctx.font = '500 11px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.fillText(`Ref / UTR: ${refStr}`, width - 320, curY + 54);

  // 4. Allocations Table
  curY += heroBoxHeight + 15;
  const payTableX = 30;
  const payTableWidth = width - 60; // 740px
  const payTableRightX = payTableX + payTableWidth - 18; // 752px

  ctx.fillStyle = '#0f172a';
  ctx.fillRect(payTableX, curY, payTableWidth, tableHeaderHeight);

  ctx.fillStyle = '#f8fafc';
  ctx.font = 'bold 11px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('#', 44, curY + 22);
  ctx.fillText('ALLOCATED INVOICE #', 80, curY + 22);
  ctx.fillText('ALLOCATION DATE', 440, curY + 22);
  ctx.textAlign = 'right';
  ctx.fillText('SETTLED AMOUNT (₹)', payTableRightX, curY + 22);
  ctx.textAlign = 'left';

  curY += tableHeaderHeight;
  if (allocations && allocations.length > 0) {
    allocations.forEach((a, idx) => {
      const bg = idx % 2 === 0 ? '#ffffff' : '#f8fafc';
      ctx.fillStyle = bg;
      ctx.fillRect(payTableX, curY, payTableWidth, rowHeight);

      ctx.strokeStyle = '#f1f5f9';
      ctx.beginPath();
      ctx.moveTo(payTableX, curY + rowHeight);
      ctx.lineTo(payTableX + payTableWidth, curY + rowHeight);
      ctx.stroke();

      ctx.fillStyle = '#64748b';
      ctx.font = '400 11px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(String(idx + 1), 44, curY + 22);

      const invNum = a.invoice_number || `INV-${a.invoice_id?.slice(0, 8) || idx + 1}`;
      ctx.fillStyle = '#0f172a';
      ctx.font = 'bold 11px monospace';
      ctx.fillText(`Bill #${invNum}`, 80, curY + 22);

      let allocDate = payment?.payment_date || '-';
      if (a.allocated_at) {
        try {
          const d = new Date(a.allocated_at);
          allocDate = d.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric' });
        } catch {}
      }
      ctx.fillStyle = '#64748b';
      ctx.font = '400 11px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
      ctx.fillText(allocDate, 440, curY + 22);

      const allocAmtFormatted = parseFloat(a.allocated_amount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 });
      ctx.fillStyle = '#047857';
      ctx.font = 'bold 12px monospace';
      ctx.textAlign = 'right';
      ctx.fillText(`₹${allocAmtFormatted}`, payTableRightX, curY + 22);
      ctx.textAlign = 'left';

      curY += rowHeight;
    });
  } else {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(payTableX, curY, payTableWidth, rowHeight);
    ctx.fillStyle = '#64748b';
    ctx.font = 'italic 11px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    ctx.fillText('Direct credit settlement recorded against customer account ledger.', 80, curY + 22);
    curY += rowHeight;
  }

  // 5. Ledger Balance & Advance Credit Notes
  curY += 15;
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
    ctx.font = 'bold 11px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    ctx.fillText(`Advance / On-Account Credit Retained: ₹${unallocAmt.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`, 46, curY + 20);
    curY += 40;
  }

  if (overallDue !== null) {
    if (overallDue > 0) {
      ctx.fillStyle = '#fff1f2';
      if (ctx.roundRect) {
        ctx.beginPath();
        ctx.roundRect(30, curY, width - 60, 44, 8);
        ctx.fill();
        ctx.strokeStyle = '#fecdd3';
        ctx.stroke();
      } else {
        ctx.fillRect(30, curY, width - 60, 44);
      }
      ctx.fillStyle = '#9f1239';
      ctx.font = 'bold 11px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
      ctx.fillText('CURRENT REMAINING LEDGER DUE BALANCE:', 46, curY + 26);

      ctx.fillStyle = '#be123c';
      ctx.font = 'bold 16px monospace';
      ctx.fillText(`₹${overallDue.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`, width - 220, curY + 28);
    } else {
      ctx.fillStyle = '#ecfdf5';
      if (ctx.roundRect) {
        ctx.beginPath();
        ctx.roundRect(30, curY, width - 60, 44, 8);
        ctx.fill();
        ctx.strokeStyle = '#a7f3d0';
        ctx.stroke();
      } else {
        ctx.fillRect(30, curY, width - 60, 44);
      }
      ctx.fillStyle = '#047857';
      ctx.font = 'bold 12px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
      ctx.fillText('✅ CURRENT LEDGER STATUS: ALL DUES FULLY CLEARED (₹0.00)', 46, curY + 27);
    }
    curY += 55;
  }

  // 5a. High-Impact Visual Companion Spotlight Card on Payment Receipt (strictly NO PRICES)
  if (suggestion) {
    const stripH = 72;
    const pillX = 30;
    const pillW = width - 60;

    // Card background: warm emerald/amber tinted card
    ctx.fillStyle = '#ecfdf5';
    if (ctx.roundRect) {
      ctx.beginPath();
      ctx.roundRect(pillX, curY, pillW, stripH, 8);
      ctx.fill();
      ctx.strokeStyle = '#10b981';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    } else {
      ctx.fillRect(pillX, curY, pillW, stripH);
    }

    // Thumbnail container: white rounded frame
    const thumbSize = 58;
    const thumbX = pillX + 7;
    const thumbY = curY + 7;

    ctx.fillStyle = '#ffffff';
    if (ctx.roundRect) {
      ctx.beginPath();
      ctx.roundRect(thumbX, thumbY, thumbSize, thumbSize, 6);
      ctx.fill();
      ctx.strokeStyle = '#a7f3d0';
      ctx.lineWidth = 1;
      ctx.stroke();
    } else {
      ctx.fillRect(thumbX, thumbY, thumbSize, thumbSize);
    }

    if (preloadedSuggestionImage && preloadedSuggestionImage.complete && preloadedSuggestionImage.naturalWidth > 0) {
      const imgW = preloadedSuggestionImage.naturalWidth;
      const imgH = preloadedSuggestionImage.naturalHeight;
      const scaleFit = Math.min((thumbSize - 6) / imgW, (thumbSize - 6) / imgH);
      const drawW = imgW * scaleFit;
      const drawH = imgH * scaleFit;
      const drawX = thumbX + (thumbSize - drawW) / 2;
      const drawY = thumbY + (thumbSize - drawH) / 2;

      ctx.save();
      if (ctx.roundRect) {
        ctx.beginPath();
        ctx.roundRect(thumbX + 2, thumbY + 2, thumbSize - 4, thumbSize - 4, 4);
        ctx.clip();
      }
      ctx.drawImage(preloadedSuggestionImage, drawX, drawY, drawW, drawH);
      ctx.restore();
    } else {
      ctx.font = '26px -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('📦', thumbX + thumbSize / 2, thumbY + thumbSize / 2 + 9);
      ctx.textAlign = 'start';
    }

    // Text content next to image
    const textX = thumbX + thumbSize + 14;
    const ctxTag = (suggestion.context_note || 'Ready for Next Order').toUpperCase();
    const pName = suggestion.name || 'Packaging & Food Solutions';
    const pUnit = suggestion.packaging_unit || 'PACKET';
    const teNote = polishTeluguText(suggestion.telugu_note || getTeluguCompanionPhrase(pName));

    ctx.fillStyle = '#065f46';
    ctx.font = 'bold 10px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    ctx.fillText(`🔥 READY FOR YOUR NEXT ORDER • ${ctxTag}`, textX, curY + 18);

    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 13px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    const hasUnitInName = pUnit && pName.toUpperCase().includes(pUnit.toUpperCase());
    const fullSuggTitle = hasUnitInName ? pName : `${pName} (${pUnit})`;
    const truncSuggTitle = fullSuggTitle.length > 46 ? fullSuggTitle.substring(0, 44) + '...' : fullSuggTitle;
    ctx.fillText(truncSuggTitle, textX, curY + 37);

    ctx.fillStyle = '#059669';
    ctx.font = '600 10px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    ctx.fillText(`✓ 100% In Depot Stock • ${teNote}`, textX, curY + 56);

    // Right side: In Depot Stock Green Button
    const badgeW = 145;
    const badgeH = 26;
    const badgeX = pillX + pillW - badgeW - 10;
    const badgeY = curY + 23;

    ctx.fillStyle = '#059669';
    if (ctx.roundRect) {
      ctx.beginPath();
      ctx.roundRect(badgeX, badgeY, badgeW, badgeH, 6);
      ctx.fill();
    } else {
      ctx.fillRect(badgeX, badgeY, badgeW, badgeH);
    }
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 10px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    ctx.fillText('● IN DEPOT STOCK', badgeX + 16, badgeY + 17);

    curY += stripH + 12;
  }

  // 5b. Bold Green Quick Links Banner + Smart QR
  const qrData = (overallDue !== null && overallDue > 0.01)
    ? `upi://pay?pa=9347453135@ybl&pn=RAIS%20AGENCIES&am=${overallDue.toFixed(2)}&cu=INR&tn=${encodeURIComponent('Balance ' + pNumber)}`
    : CATALOGUE_QR_URL;
  const linksBannerH = drawQuickLinksAndQrBanner(ctx, {
    curY,
    width,
    skuLabel: getDynamicSkuLabel(effectiveProducts),
    qrData,
    qrLabel: (overallDue !== null && overallDue > 0.01) ? 'SCAN TO PAY' : 'LIVE CATALOGUE',
    qrLabelColor: (overallDue !== null && overallDue > 0.01) ? '#b45309' : '#047857',
  });

  curY += linksBannerH + 12;

  // 6. Warm Thank You Strip + Cold-Chain Depot Footer
  drawThankYouFooter(ctx, {
    curY,
    width,
    footerHeight,
    generatedLine: `Generated electronically on ${paymentDateTimeStr}. Computer generated settlement receipt — no physical signature required.`,
    thankYouText: '🙏 Thank you for your prompt payment & partnership! — RAIS AGENCIES',
  });

  return canvas;
};

export const generatePaymentBlob = async (data) => {
  let preloadedImg = null;
  try {
    let effectiveProducts = data?.products;
    if (!effectiveProducts || !effectiveProducts.length) {
      try {
        const cached = JSON.parse(localStorage.getItem('rais_cached_products') || '[]');
        if (Array.isArray(cached) && cached.length > 0) effectiveProducts = cached;
      } catch (_) {}
    }
    const custContext = data?.customer?.business_name || data?.payment?.customer_name || '';
    const effectiveSettled = (Array.isArray(data?.settledItems) && data.settledItems.length > 0)
      ? data.settledItems
      : (Array.isArray(data?.payment?.settled_items) && data.payment.settled_items.length > 0)
      ? data.payment.settled_items
      : (Array.isArray(data?.payment?.items) && data.payment.items.length > 0)
      ? data.payment.items
      : [];
    const suggestion = data?.includeRestockSuggestion !== false
      ? (data?.restockSuggestion || data?.payment?.restock_suggestion || deriveRestockSuggestion(effectiveSettled, effectiveProducts || [], null, custContext))
      : null;
    if (suggestion) {
      const imgUrl = suggestion.image_url || getProductImageUrl(suggestion);
      preloadedImg = await preloadImage(imgUrl, 4000);
    }
  } catch (err) {
    console.warn('Payment suggestion image preload failed gracefully:', err);
  }

  const canvas = generatePaymentCanvas({
    ...data,
    preloadedSuggestionImage: preloadedImg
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
