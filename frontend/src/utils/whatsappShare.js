import { openWhatsApp, isNativeCapacitor } from './mobileHelpers.js';
import { 
  generateInvoiceFile, 
  downloadInvoiceImage, 
  formatInvoiceDateTime,
  formatCustomerDisplayName,
  deriveRestockSuggestion
} from './invoiceImageGenerator.js';
import { generatePaymentFile, downloadPaymentImage } from './paymentImageGenerator.js';
import { resolveInvoiceOverallDue, resolvePaymentOverallDue } from './creditAccountHelpers.js';
import { formatDisplayTitleCase } from './receiptCanvasHelpers.js';

export { formatCustomerDisplayName };

/**
 * Always returns the public production Render URL for PDF receipts.
 * Strictly avoids localhost/capacitor URLs so customers can open receipts anywhere.
 */
import { API_BASE_URL } from '../services/api.js';

const PROD_RENDER_HOST = 'https://rais-backend.onrender.com/api';

/**
 * Returns a guaranteed absolute, public HTTPS backend URL for WhatsApp messages.
 * Prevents broken relative (/api) or localhost URLs on customer devices.
 */
export const getPublicApiBaseUrl = () => {
  if (
    typeof API_BASE_URL === 'string' &&
    API_BASE_URL.startsWith('http') &&
    !API_BASE_URL.includes('localhost') &&
    !API_BASE_URL.includes('127.0.0.1')
  ) {
    return API_BASE_URL.replace(/\/$/, '');
  }
  return PROD_RENDER_HOST;
};

/**
 * Returns the active API URL for PDF receipts.
 */
export const getPublicInvoicePdfUrl = (invoiceId) => {
  if (!invoiceId) return '';
  return `${getPublicApiBaseUrl()}/invoices/${invoiceId}/print-html`;
};

export const getPublicPaymentPdfUrl = (paymentId) => {
  if (!paymentId) return '';
  return `${getPublicApiBaseUrl()}/payments/${paymentId}/print-html`;
};

export const getPublicOrderPdfUrl = (orderId) => {
  if (!orderId) return '';
  return `${getPublicApiBaseUrl()}/orders/${orderId}/print-html`;
};

export const getPublicCustomerStatementPdfUrl = (customerId) => {
  if (!customerId) return '';
  return `${getPublicApiBaseUrl()}/customers/${customerId}/statement/print-html`;
};

export const PUBLIC_WEBSITE_URL = 'https://rais-agencies-rct.github.io';
export const PUBLIC_CATALOGUE_URL = 'https://rais-agencies-rct.github.io/#/products';
export const PUBLIC_PRODUCTS_URL = 'https://rais-agencies-rct.github.io/#/products';
export const PUBLIC_WA_ORDER_URL = 'https://wa.me/919347453135';

export const getCleanBillUrl = (id, type = 'invoice') => {
  if (!id) return '';
  if (type === 'payment' || type === 'receipt') return getPublicPaymentPdfUrl(id);
  if (type === 'order') return getPublicOrderPdfUrl(id);
  if (type === 'statement') return getPublicCustomerStatementPdfUrl(id);
  return getPublicInvoicePdfUrl(id);
};

export const getCompactQuickLinks = (billUrl, billLabel = 'Download Bill') => {
  const downloadLine = billUrl ? `📥 *${billLabel}:* ${billUrl}\n` : '';
  return `━━━━━━━━━━━━━━━━━━━━
${downloadLine}🌐 *Website:* ${PUBLIC_WEBSITE_URL}
📖 *Photo Catalogue:* ${PUBLIC_CATALOGUE_URL}
📲 *1-Tap Order Desk:* ${PUBLIC_WA_ORDER_URL}
🙏 _Thank you for your business!_ • ❄️ _RAIS AGENCIES Rayachoty (Beside Indel Money Bank)_`;
};

export const QUICK_LINKS_WHATSAPP_SECTION = getCompactQuickLinks('', 'Download Bill');

export { deriveRestockSuggestion };

export const shareInvoiceOnWhatsApp = async ({
  invoice,
  customer,
  items = [],
  products = [],
  recentPurchases = null,
  restockSuggestion = null,
  showRestock = true,
  mode = 'direct'
}) => {
  const invNumber = invoice?.invoice_number || 'DRAFT';
  const bName = customer?.business_name || invoice?.customer_name || 'Customer';
  const cPerson = customer?.contact_person || invoice?.customer_contact;
  const custName = formatDisplayTitleCase(formatCustomerDisplayName(bName, cPerson));
  const custPhone = customer?.phone || invoice?.customer_phone || '';
  const terms = invoice?.payment_terms || 'Cash on Delivery';
  const billAmt = parseFloat(invoice?.total_amount || 0);
  const totalAmtFormatted = billAmt.toLocaleString('en-IN', { minimumFractionDigits: 2 });
  const invOutstanding = parseFloat(invoice?.outstanding_amount !== undefined ? invoice.outstanding_amount : invoice?.total_amount || 0);

  // Fallback to cached products from localStorage if products array is empty
  let effectiveProducts = products;
  if ((!effectiveProducts || !effectiveProducts.length) && typeof window !== 'undefined') {
    try {
      const cached = JSON.parse(localStorage.getItem('rais_cached_products') || '[]');
      if (Array.isArray(cached) && cached.length > 0) effectiveProducts = cached;
    } catch (_) {}
  }

  // Resolve customer recent purchases from args, customer object, or pricing history
  const effectiveRecentPurchases = recentPurchases || 
    customer?.recent_purchases || 
    customer?.pricing_history || 
    customer?.customerPricingHistory || 
    invoice?.recent_purchases;

  // Overall customer ledger due balance (isolated per party for shared credit buckets like CUST-0051)
  let overallDue = resolveInvoiceOverallDue(invoice, customer);

  const status = (invoice?.status || 'ISSUED').toUpperCase();
  const isPaid = status === 'PAID';

  let receivedAmount = parseFloat(invoice?.received_amount ?? 0);
  let appliedToPrev = parseFloat(invoice?.applied_to_previous ?? 0);
  let paymentMethod = (invoice?.payment_method || '').toUpperCase();
  let closingBalance = (invoice?.closing_balance !== undefined && invoice?.closing_balance !== null)
    ? parseFloat(invoice.closing_balance)
    : (overallDue !== null ? overallDue : null);

  // Check allocations if present
  if (invoice?.allocations && invoice.allocations.length > 0) {
    let totalAlloc = 0;
    invoice.allocations.forEach(a => {
      totalAlloc += parseFloat(a.allocated_amount || 0);
      if (!paymentMethod && a.payment_method) paymentMethod = a.payment_method.toUpperCase();
      if (!paymentMethod && a.reference_number) {
        paymentMethod = a.reference_number.toUpperCase().includes('UPI') ? 'UPI' : 'CASH';
      }
      if (a.payment?.amount && (!receivedAmount || parseFloat(a.payment.amount) > receivedAmount)) {
        receivedAmount = parseFloat(a.payment.amount);
      }
    });
    if (receivedAmount > totalAlloc && !appliedToPrev) {
      appliedToPrev = receivedAmount - totalAlloc;
    }
    if (!receivedAmount) {
      receivedAmount = totalAlloc;
    }
  }

  if (isPaid && !receivedAmount) {
    receivedAmount = parseFloat(invoice?.paid_amount || billAmt);
  }
  if (!paymentMethod) {
    paymentMethod = (terms.toUpperCase().includes('UPI') || (invoice?.notes || '').toUpperCase().includes('UPI')) ? 'UPI' : 'CASH';
  }

  const isSettled = isPaid || receivedAmount > 0;
  const appliedToCurrent = Math.min(billAmt, receivedAmount > 0 ? receivedAmount : (isPaid ? billAmt : 0));

  // Date + Short Time format (e.g., "29 Oct 2026 • 03:55 PM")
  const { fullText: invoiceDateTimeStr } = formatInvoiceDateTime(invoice?.invoice_date, invoice?.created_at);

  // Mobile-Optimized Compact Item Lines (capped at 5 to avoid 'Read more')
  const totalItemsCount = (items || []).length;
  const maxDisplayItems = 5;
  const displayedItems = (items || []).slice(0, maxDisplayItems);

  let itemLines = displayedItems.map((itm) => {
    const p = products.find(prod => prod.id === itm.product_id);
    const name = p?.name || itm.item_description || itm.product_name || 'Item';
    const rawQty = parseFloat(itm.quantity || 1);
    const qty = Number.isInteger(rawQty) ? rawQty : rawQty.toFixed(2);
    const unit = itm.packaging_unit || p?.packaging_unit || 'PKT';
    const lineTotal = (rawQty * parseFloat(itm.unit_price || 0)).toLocaleString('en-IN', { minimumFractionDigits: 2 });
    return `▫️ ${name} (${unit}) × ${qty} = ₹${lineTotal}`;
  }).join('\n');

  if (totalItemsCount > maxDisplayItems) {
    const remaining = totalItemsCount - maxDisplayItems;
    itemLines += `\n▫️ _...and ${remaining} more item${remaining > 1 ? 's' : ''} (see full bill)_`;
  }

  if (!itemLines) {
    itemLines = '▫️ Wholesale frozen food supplies';
  }

  let settlementSection = '';
  if (isSettled) {
    const finalBalance = (closingBalance !== null && closingBalance !== undefined) ? closingBalance : overallDue;
    let priorBal = 0;
    if (finalBalance !== null && finalBalance !== undefined) {
      priorBal = Math.max(0, finalBalance + receivedAmount - billAmt);
    } else if (appliedToPrev > 0) {
      priorBal = appliedToPrev;
    }
    const totalObligation = billAmt + priorBal;

    const appliedToOld = Math.min(priorBal, receivedAmount);
    const appliedToThis = Math.max(0, receivedAmount - appliedToOld);
    const isThisBillPaid = isPaid || (appliedToThis >= billAmt - 0.01 && billAmt > 0);

    let statusLabel = 'PAID IN FULL';
    let statusIcon = '✅';
    if (isThisBillPaid) {
      if (finalBalance !== null && finalBalance !== undefined && finalBalance <= 0.01) {
        statusLabel = 'PAID IN FULL';
        statusIcon = '✅';
      } else {
        statusLabel = 'THIS BILL PAID IN FULL';
        statusIcon = '✅';
      }
    } else if (appliedToThis <= 0.01 && receivedAmount > 0) {
      statusLabel = 'THIS BILL PENDING (PRIOR DUE CLEARED)';
      statusIcon = '🟠';
    } else if (appliedToThis > 0.01) {
      statusLabel = 'PARTIALLY PAID';
      statusIcon = '🟠';
    }

    settlementSection = `${statusIcon} *Status:* *${statusLabel}*\n💵 *Settlement Received:* *₹${receivedAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}* (${paymentMethod || 'CASH'})\n`;
    if (priorBal > 0.01) {
      settlementSection += `📋 *Prior Past Due:* +₹${priorBal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}\n`;
      settlementSection += `📊 *Total Account Obligation:* ₹${totalObligation.toLocaleString('en-IN', { minimumFractionDigits: 2 })}\n`;
      settlementSection += `💵 *Total Payment Received:* -₹${receivedAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}\n`;
    } else {
      settlementSection += `🔹 *Applied to Current Bill:* ₹${appliedToCurrent.toLocaleString('en-IN', { minimumFractionDigits: 2 })}\n`;
      if (appliedToPrev > 0) {
        settlementSection += `🔹 *Adjusted to Past Dues:* ₹${appliedToPrev.toLocaleString('en-IN', { minimumFractionDigits: 2 })}\n`;
      }
    }
    if (closingBalance !== null && closingBalance <= 0.01) {
      settlementSection += `🎉 *Ledger Status:* *ALL DUES FULLY CLEARED (₹0.00)*\n`;
    } else if (closingBalance !== null && closingBalance > 0.01) {
      settlementSection += `⚠️ *Remaining Account Balance:* *₹${closingBalance.toLocaleString('en-IN', { minimumFractionDigits: 2 })}*\n`;
    }
  } else {
    const effectiveDue = (overallDue !== null && overallDue !== undefined) ? overallDue : invOutstanding;
    const priorBal = Math.max(0, effectiveDue - invOutstanding);
    if (effectiveDue > 0) {
      if (priorBal > 0.01) {
        settlementSection = `📋 *Prior Balance:* ₹${priorBal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}\n📄 *This Bill Balance:* ₹${invOutstanding.toLocaleString('en-IN', { minimumFractionDigits: 2 })}\n⚠️ *TOTAL BALANCE DUE:* *₹${effectiveDue.toLocaleString('en-IN', { minimumFractionDigits: 2 })}*\n`;
      } else {
        settlementSection = `⚠️ *TOTAL BALANCE DUE:* *₹${effectiveDue.toLocaleString('en-IN', { minimumFractionDigits: 2 })}*\n`;
      }
    } else {
      settlementSection = `🎉 *Ledger Status:* *ALL DUES FULLY CLEARED (₹0.00)*\n`;
    }
  }

  // Only show UPI payment instructions if the bill is not fully paid OR if there is an active ledger due
  let upiSection = '';
  const isThisBillPaidFinal = isPaid || (invOutstanding <= 0.01);
  const isCompletelyCleared = isThisBillPaidFinal && (closingBalance === null || closingBalance <= 0.01);
  if (!isCompletelyCleared) {
    upiSection = `📲 *Pay via UPI:* \`9347453135@ybl\` (RAIS AGENCIES)\nGPay / PhonePe: 9347453135\n`;
  }

  const billIdentifier = invoice?.invoice_number || invoice?.id || '';
  const cleanBillUrl = getCleanBillUrl(billIdentifier, 'invoice');

  // Derive in-stock restock suggestion (strictly NO PRICES, honoring recent purchases)
  let restockSection = '';
  if (showRestock) {
    const finalSuggestion = deriveRestockSuggestion(items, effectiveProducts, restockSuggestion, bName, effectiveRecentPurchases);
    if (finalSuggestion && finalSuggestion.display_text) {
      restockSection = `\n${finalSuggestion.display_text}\n`;
    }
  }

  const invNotes = (invoice?.notes || '').trim();
  const waDocTitle = parseFloat(invoice?.tax_amount || 0) > 0 ? 'TAX INVOICE' : 'WHOLESALE BILL';
  const message = 
`🧾 *${waDocTitle} — RAIS AGENCIES*
📄 *Bill #${invNumber}* • ${invoiceDateTimeStr}
🏪 *Customer:* *${custName}*${invNotes ? `\n👤 *Party / Name:* ${invNotes}` : ''}
━━━━━━━━━━━━━━━━━━━━
📦 *Items (${totalItemsCount}):*
${itemLines}
━━━━━━━━━━━━━━━━━━━━
💰 *Bill Total:* *₹${totalAmtFormatted}*
${settlementSection}${restockSection}${upiSection}${getCompactQuickLinks(cleanBillUrl, 'Download Bill')}`;

  const cleanPhone = (custPhone || '').toString().replace(/[^0-9]/g, '');
  const hasDirectCustomer = cleanPhone.length >= 10;

  try {
    let invoiceFile = null;
    try {
      invoiceFile = await generateInvoiceFile({
        invoice,
        customer: customer || { business_name: custName, phone: custPhone },
        items,
        products: effectiveProducts,
        recentPurchases: effectiveRecentPurchases,
        restockSuggestion,
        includeRestockSuggestion: showRestock
      });
    } catch (imgErr) {
      console.warn('Canvas image generation skipped/failed:', imgErr);
    }

    // MODE 1: EXPLICIT FILE SHARE (User tapped "Share Image Card")
    if (mode === 'file') {
      if (
        invoiceFile &&
        typeof navigator !== 'undefined' &&
        navigator.canShare &&
        navigator.canShare({ files: [invoiceFile] })
      ) {
        try {
          await navigator.share({
            title: `RAIS Invoice #${invNumber}`,
            text: message,
            files: [invoiceFile]
          });
          return;
        } catch (shareErr) {
          if (shareErr.name === 'AbortError') return;
          console.warn('Native file share cancelled or failed, falling back to direct link:', shareErr);
        }
      }

      // If file share not supported or failed on desktop, download image card
      if (invoiceFile) {
        try {
          await downloadInvoiceImage({
            invoice,
            customer: { ...(customer || {}), business_name: bName, contact_person: cPerson, phone: custPhone },
            items,
            products: effectiveProducts,
            recentPurchases: effectiveRecentPurchases,
            restockSuggestion,
            includeRestockSuggestion: showRestock
          });
        } catch (dlErr) {
          console.warn('Image auto-download failed:', dlErr);
        }
      }
      openWhatsApp(custPhone, message);
      return;
    }

    // MODE 2: DIRECT CUSTOMER CHAT (Default 1-tap WhatsApp delivery)
    if (hasDirectCustomer) {
      // Auto-cache image card only on web browsers (avoid hijacking direct WhatsApp chat on native Android Share Sheet)
      if (invoiceFile && !isNativeCapacitor()) {
        try {
          await downloadInvoiceImage({
            invoice,
            customer: { ...(customer || {}), business_name: bName, contact_person: cPerson, phone: custPhone },
            items,
            products: effectiveProducts,
            recentPurchases: effectiveRecentPurchases,
            restockSuggestion,
            includeRestockSuggestion: showRestock
          });
        } catch (dlErr) {
          // non-blocking
        }
      }
      // Instantly open direct chat with customer
      openWhatsApp(custPhone, message);
      return;
    }

    // MODE 3: Fallback when customer has NO registered phone number
    if (
      invoiceFile &&
      typeof navigator !== 'undefined' &&
      navigator.canShare &&
      navigator.canShare({ files: [invoiceFile] })
    ) {
      try {
        await navigator.share({
          title: `RAIS Invoice #${invNumber}`,
          text: message,
          files: [invoiceFile]
        });
        return;
      } catch (shareErr) {
        if (shareErr.name === 'AbortError') return;
      }
    }

    if (invoiceFile) {
      try {
        await downloadInvoiceImage({
          invoice,
          customer: { ...(customer || {}), business_name: bName, contact_person: cPerson, phone: custPhone },
          items,
          products
        });
      } catch (dlErr) {
        console.warn('Image auto-download failed:', dlErr);
      }
    }
    openWhatsApp(custPhone, message);
  } catch (err) {
    console.error('Invoice share pipeline error:', err);
    openWhatsApp(custPhone, message);
  }
};

/**
 * Dedicated helper to share high-resolution invoice image card file
 * via the native OS share sheet (WhatsApp, Drive, Email, etc.)
 */
export const shareInvoiceImageFile = async (params) => {
  return shareInvoiceOnWhatsApp({ ...params, mode: 'file' });
};

export const shareOrderOnWhatsApp = ({
  order,
  customer,
  items = [],
  products = []
}) => {
  const ordNumber = order?.order_number || 'ORD-NEW';
  const ordDate = order?.order_date || new Date().toISOString().split('T')[0];
  const bName = customer?.business_name || order?.customer_name || 'Customer';
  const cPerson = customer?.contact_person || order?.customer_contact;
  const custName = formatDisplayTitleCase(formatCustomerDisplayName(bName, cPerson));
  const custPhone = customer?.phone || order?.customer_phone || '';
  const deliveryDate = order?.expected_delivery_date || 'Same-Day / Next Morning';
  const totalAmt = parseFloat(order?.total_amount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 });

  const totalItemsCount = (items || []).length;
  const maxDisplayItems = 5;
  const displayedItems = (items || []).slice(0, maxDisplayItems);

  let lines = displayedItems.map((itm) => {
    const p = products.find(prod => prod.id === itm.product_id);
    const name = p?.name || itm.item_name || itm.item_description || itm.product_name || 'Item';
    const qty = itm.quantity || 1;
    const unit = itm.packaging_unit || p?.packaging_unit || 'PKT';
    return `▫️ ${name} (${unit}) × ${qty}`;
  }).join('\n');

  if (totalItemsCount > maxDisplayItems) {
    const remaining = totalItemsCount - maxDisplayItems;
    lines += `\n▫️ _...and ${remaining} more item${remaining > 1 ? 's' : ''}_`;
  }

  if (!lines) {
    lines = '▫️ Wholesale products ordered';
  }

  const ordIdentifier = order?.order_number || order?.id || '';
  const cleanOrderUrl = getCleanBillUrl(ordIdentifier, 'order');

  const message = 
`✅ *ORDER BOOKED — RAIS AGENCIES*
📦 *Order #${ordNumber}* • ${ordDate}
🏪 *Outlet:* *${custName}*
━━━━━━━━━━━━━━━━━━━━
*Booked Items (${totalItemsCount}):*
${lines}
━━━━━━━━━━━━━━━━━━━━
🚚 *Delivery:* ${deliveryDate}
💰 *Est. Total:* *₹${totalAmt}*
${getCompactQuickLinks(cleanOrderUrl, 'Download Order Slip')}`;

  openWhatsApp(custPhone, message);
};

export const sharePaymentOnWhatsApp = async ({
  payment,
  customer,
  products = [],
  restockSuggestion = null,
  showRestock = true,
  mode = 'direct'
}) => {
  const pNumber = payment?.payment_number || 'RECEIPT';
  const bName = customer?.business_name || payment?.customer_name || 'Valued Customer';
  const cPerson = customer?.contact_person || payment?.customer_contact;
  const custName = formatDisplayTitleCase(formatCustomerDisplayName(bName, cPerson));
  const custPhone = customer?.phone || payment?.customer_phone || '';
  const payAmt = parseFloat(payment?.amount || 0);
  const payAmtFormatted = payAmt.toLocaleString('en-IN', { minimumFractionDigits: 2 });
  const method = (payment?.payment_method || 'CASH').toUpperCase();
  const fallbackRef = method === 'CASH' ? 'Direct Cash Settlement' : method === 'UPI' ? 'UPI Transfer' : 'Direct Bank Settlement';
  const refStr = payment?.reference_number || fallbackRef;

  // Format payment date & time
  const { fullText: paymentDateTimeStr } = formatInvoiceDateTime(payment?.payment_date, payment?.created_at);

  // Allocations breakdown
  let allocSection = '';
  if (payment?.allocations && payment.allocations.length > 0) {
    const lines = payment.allocations.map((a, idx) => {
      const invNum = a.invoice_number || `INV-${a.invoice_id?.slice(0, 6) || idx + 1}`;
      const allocAmt = parseFloat(a.allocated_amount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 });
      return `▫️ Bill #${invNum} ➔ Settled ₹${allocAmt}`;
    }).join('\n');
    allocSection = `📄 *Settled Invoices:*\n${lines}\n`;
  }

  // Unallocated advance note
  let advanceNote = '';
  const unallocAmt = parseFloat(payment?.unallocated_amount || 0);
  if (unallocAmt > 0) {
    advanceNote = `ℹ️ *Advance / On-Account Credit:* ₹${unallocAmt.toLocaleString('en-IN', { minimumFractionDigits: 2 })}\n`;
  }

  // Outstanding ledger balance (isolated per party for shared credit buckets like CUST-0051)
  let ledgerSection = '';
  let overallDue = resolvePaymentOverallDue(payment, customer);

  if (overallDue !== null) {
    if (overallDue > 0) {
      ledgerSection = `⚠️ *Remaining Ledger Due:* *₹${overallDue.toLocaleString('en-IN', { minimumFractionDigits: 2 })}*\n`;
    } else {
      ledgerSection = `✅ *Current Ledger Status:* *All Dues Cleared (₹0.00)*\n`;
    }
  }

  // Optional in-stock restock note for next order (strictly NO PRICES & NEVER recommend settled items)
  let restockSection = '';
  let effectiveProducts = products;
  if (!effectiveProducts || !effectiveProducts.length) {
    try {
      const cached = JSON.parse(localStorage.getItem('rais_cached_products') || '[]');
      if (Array.isArray(cached) && cached.length > 0) effectiveProducts = cached;
    } catch (_) {}
  }
  const effectiveSettled = (Array.isArray(payment?.settled_items) && payment.settled_items.length > 0)
    ? payment.settled_items
    : (Array.isArray(payment?.items) && payment.items.length > 0)
    ? payment.items
    : [];
  const finalSuggestion = showRestock
    ? (restockSuggestion || payment?.restock_suggestion || deriveRestockSuggestion(effectiveSettled, effectiveProducts || [], null, bName))
    : null;
  if (finalSuggestion && finalSuggestion.display_text) {
    restockSection = `${finalSuggestion.display_text}\n`;
  }

  const payIdentifier = payment?.payment_number || payment?.id || '';
  const cleanPayUrl = getCleanBillUrl(payIdentifier, 'payment');

  const message =
`🟢 *PAYMENT RECEIPT — RAIS AGENCIES*
🧾 *Receipt #${pNumber}* • ${paymentDateTimeStr}
🏪 *Customer:* *${custName}*
━━━━━━━━━━━━━━━━━━━━
💰 *Amount Received:* *₹${payAmtFormatted}*
💳 *Payment Mode:* ${method} (${refStr})
${allocSection}${advanceNote}━━━━━━━━━━━━━━━━━━━━
${ledgerSection}${restockSection}${getCompactQuickLinks(cleanPayUrl, 'Download Voucher')}`;

  const cleanPhone = (custPhone || '').toString().replace(/[^0-9]/g, '');
  const hasDirectCustomer = cleanPhone.length >= 10;

  try {
    let paymentFile = null;
    try {
      paymentFile = await generatePaymentFile({
        payment,
        customer: { ...(customer || {}), business_name: bName, contact_person: cPerson, phone: custPhone },
        products,
        restockSuggestion: finalSuggestion,
        includeRestockSuggestion: showRestock
      });
    } catch (imgErr) {
      console.warn('Payment canvas image generation skipped/failed:', imgErr);
    }

    // MODE 1: EXPLICIT FILE SHARE (User tapped "Share Image Card")
    if (mode === 'file') {
      if (
        paymentFile &&
        typeof navigator !== 'undefined' &&
        navigator.canShare &&
        navigator.canShare({ files: [paymentFile] })
      ) {
        try {
          await navigator.share({
            title: `RAIS Payment Receipt #${pNumber}`,
            text: message,
            files: [paymentFile]
          });
          return;
        } catch (shareErr) {
          if (shareErr.name === 'AbortError') return;
          console.warn('Native payment share cancelled or failed, falling back to direct link:', shareErr);
        }
      }

      if (paymentFile) {
        try {
          await downloadPaymentImage({
            payment,
            customer: { ...(customer || {}), business_name: bName, contact_person: cPerson, phone: custPhone },
            products,
            restockSuggestion: finalSuggestion,
            includeRestockSuggestion: showRestock
          });
        } catch (dlErr) {
          console.warn('Payment image auto-download failed:', dlErr);
        }
      }
      openWhatsApp(custPhone, message);
      return;
    }

    // MODE 2: DIRECT CUSTOMER CHAT (Default 1-tap WhatsApp delivery)
    if (hasDirectCustomer) {
      if (paymentFile && !isNativeCapacitor()) {
        try {
          await downloadPaymentImage({
            payment,
            customer: { ...(customer || {}), business_name: bName, contact_person: cPerson, phone: custPhone },
            products,
            restockSuggestion: finalSuggestion,
            includeRestockSuggestion: showRestock
          });
        } catch (dlErr) {
          // non-blocking
        }
      }
      openWhatsApp(custPhone, message);
      return;
    }

    // MODE 3: Fallback when customer has NO registered phone number
    if (
      paymentFile &&
      typeof navigator !== 'undefined' &&
      navigator.canShare &&
      navigator.canShare({ files: [paymentFile] })
    ) {
      try {
        await navigator.share({
          title: `RAIS Payment Receipt #${pNumber}`,
          text: message,
          files: [paymentFile]
        });
        return;
      } catch (shareErr) {
        if (shareErr.name === 'AbortError') return;
      }
    }

    if (paymentFile) {
      try {
        await downloadPaymentImage({
          payment,
          customer: { ...(customer || {}), business_name: bName, contact_person: cPerson, phone: custPhone },
          products,
          restockSuggestion: finalSuggestion,
          includeRestockSuggestion: showRestock
        });
      } catch (dlErr) {
        console.warn('Payment image auto-download failed:', dlErr);
      }
    }
    openWhatsApp(custPhone, message);
  } catch (err) {
    console.error('Payment share pipeline error:', err);
    openWhatsApp(custPhone, message);
  }
};

/**
 * Dedicated helper to share high-resolution payment settlement image card
 * via native OS share sheet (WhatsApp, Drive, Email, etc.)
 */
export const sharePaymentImageFile = async (params) => {
  return sharePaymentOnWhatsApp({ ...params, mode: 'file' });
};

export const shareCustomerStatementOnWhatsApp = ({
  customer
}) => {
  const bName = customer?.business_name || customer?.name || 'Valued Customer';
  const cPerson = customer?.contact_person;
  const custName = formatDisplayTitleCase(formatCustomerDisplayName(bName, cPerson));
  const custPhone = customer?.phone || '';
  const bal = parseFloat(customer?.outstanding_balance || 0);
  const balFormatted = bal.toLocaleString('en-IN', { minimumFractionDigits: 2 });

  let statusLine = '';
  if (bal > 0) {
    statusLine = `⚠️ *Remaining Ledger Due:* *₹${balFormatted}*`;
  } else {
    statusLine = `✅ *Current Ledger Status:* *All Dues Cleared (₹0.00)*`;
  }

  const cleanStmtUrl = getCleanBillUrl(customer?.id || '', 'statement');

  const upiBlock = bal > 0.01
    ? `📲 *Pay via UPI:* \`9347453135@ybl\` (RAIS AGENCIES)\n`
    : '';

  const message =
`📊 *CUSTOMER ACCOUNT STATEMENT — RAIS AGENCIES*
🏪 *Customer:* *${custName}*
━━━━━━━━━━━━━━━━━━━━
${statusLine}
━━━━━━━━━━━━━━━━━━━━
${upiBlock}${getCompactQuickLinks(cleanStmtUrl, 'Download Statement')}`;

  openWhatsApp(custPhone, message);
};

