/**
 * Shared helpers for identifying walk-in Cash vs shared Cash-Credit buckets
 * (e.g. CUST-0044 'Cash account' vs CUST-0051 'CASH Account - Credit')
 * and preventing cross-party due mixing on shared walk-in credit accounts.
 */

export const isCreditCashAccount = (custOrInv) => {
  if (!custOrInv) return false;
  const code = (custOrInv.customer_code || '').toUpperCase().trim();
  const bName = (custOrInv.business_name || custOrInv.customer_name || '').toLowerCase();
  const cPerson = (custOrInv.contact_person || custOrInv.customer_contact || '').toLowerCase();
  return code === 'CUST-0051' || (/cash/i.test(bName) && (/credit/i.test(bName) || /credit/i.test(cPerson)));
};

export const isWalkInCashCustomer = (custOrInv) => {
  if (!custOrInv || isCreditCashAccount(custOrInv)) return false;
  const code = (custOrInv.customer_code || '').toUpperCase().trim();
  const bName = custOrInv.business_name || custOrInv.customer_name || '';
  return code === 'CUST-0044' || /cash/i.test(bName);
};

export const isAnyCashOrWalkInAccount = (custOrInv) => {
  return isWalkInCashCustomer(custOrInv) || isCreditCashAccount(custOrInv);
};

export const normalizeWalkinPhone10 = (val = '') => {
  const digits = String(val || '').replace(/\D/g, '');
  return digits.length >= 10 ? digits.slice(-10) : digits;
};

/**
 * Finds an exact repeat buyer in the cached walk-in directory using 10-digit phone or exact name.
 */
export const matchWalkinBuyer = (walkinBuyers = [], phoneVal = '', nameVal = '') => {
  if (!Array.isArray(walkinBuyers) || walkinBuyers.length === 0) return null;
  const digits = normalizeWalkinPhone10(phoneVal);
  if (digits.length === 10) {
    const byPhone = walkinBuyers.find((b) => normalizeWalkinPhone10(b?.phone) === digits);
    if (byPhone) return byPhone;
  }
  const cleanName = String(nameVal || '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (cleanName.length >= 2 && cleanName !== 'walk-in buyer') {
    const byName = walkinBuyers.find(
      (b) => String(b?.name || '').trim().toLowerCase().replace(/\s+/g, ' ') === cleanName
    );
    if (byName) return byName;
  }
  return null;
};

/**
 * Filters cached walk-in / Cash-Credit buyers live by partial phone digits, name, or area.
 */
export const filterWalkinSuggestions = (walkinBuyers = [], phoneVal = '', nameVal = '', limit = 7) => {
  if (!Array.isArray(walkinBuyers) || walkinBuyers.length === 0) return [];
  const pDigits = String(phoneVal || '').replace(/\D/g, '');
  const nQuery = String(nameVal || '').trim().toLowerCase();

  let matches = walkinBuyers;
  if (pDigits || nQuery) {
    matches = walkinBuyers.filter((b) => {
      const bPhone = String(b?.phone || '').replace(/\D/g, '');
      const bName = String(b?.name || '').toLowerCase();
      const bAddr = String(b?.address || '').toLowerCase();
      const phoneHit = pDigits ? bPhone.includes(pDigits) : false;
      const nameHit = nQuery ? (bName.includes(nQuery) || bAddr.includes(nQuery)) : false;
      return (pDigits && nQuery) ? (phoneHit || nameHit) : (pDigits ? phoneHit : nameHit);
    });
  }
  return matches.slice(0, limit);
};

/**
 * Resolves clean buyer name, phone, and 1-line address for receipts and WhatsApp share.
 * For Cash Account (CUST-0044), prioritizes optional walk-in buyer details over RAIS's
 * own counter account phone/address so walk-in bills never print RAIS's own info as the buyer.
 */
export const resolveInvoiceBuyerInfo = (invoice, customer) => {
  const walkinName = (invoice?.walkin_name || '').trim();
  const walkinPhone = (invoice?.walkin_phone || '').trim();
  const walkinAddress = (invoice?.walkin_address || '').trim();
  const isCreditCash = isCreditCashAccount(customer) || isCreditCashAccount(invoice);
  const isWalkInCash = isWalkInCashCustomer(customer) || isWalkInCashCustomer(invoice);

  if (walkinName || walkinPhone || walkinAddress) {
    return {
      isWalkInCash: !isCreditCash,
      isCashBucket: true,
      hasWalkInDetails: true,
      businessName: walkinName || (isCreditCash ? 'Cash Credit Party' : 'Walk-in Cash Customer'),
      contactPerson: '',
      phone: walkinPhone,
      address: walkinAddress,
    };
  }

  if (isWalkInCash) {
    return {
      isWalkInCash: true,
      hasWalkInDetails: false,
      businessName: 'Walk-in Cash Customer',
      contactPerson: '',
      phone: '',
      address: '',
    };
  }

  return {
    isWalkInCash: false,
    hasWalkInDetails: false,
    businessName: customer?.business_name || invoice?.customer_name || 'Valued Customer',
    contactPerson: customer?.contact_person || invoice?.customer_contact || '',
    phone: customer?.phone || invoice?.customer_phone || '',
    address: customer?.address || invoice?.customer_address || '',
  };
};

export const findCreditCashAccount = (customers = []) => {
  return (customers || []).find((c) => isCreditCashAccount(c)) || null;
};

/**
 * Resolves the due balance shown on a specific invoice.
 * For shared walk-in credit buckets (CUST-0051), prefers the backend party-isolated
 * invoice.customer_outstanding_balance and never falls back to the customer's aggregate balance.
 */
export const resolveInvoiceOverallDue = (invoice, customer) => {
  if (invoice?.customer_outstanding_balance !== undefined && invoice?.customer_outstanding_balance !== null) {
    return parseFloat(invoice.customer_outstanding_balance);
  }
  if (isCreditCashAccount(customer) || isCreditCashAccount(invoice)) {
    const fallback = invoice?.outstanding_amount !== undefined ? invoice.outstanding_amount : invoice?.total_amount;
    return fallback !== undefined && fallback !== null ? parseFloat(fallback) : null;
  }
  if (customer?.outstanding_balance !== undefined && customer?.outstanding_balance !== null) {
    return parseFloat(customer.outstanding_balance);
  }
  return null;
};

/**
 * Unified invoice settlement & ledger-math resolver used by both PNG card and WhatsApp share.
 * Prevents multi-allocation inflation (e.g. old advance payment + today's payment) and
 * preserves negative customer advance credits instead of turning them into fake prior dues.
 */
export const summarizeInvoiceSettlement = (invoice, customer) => {
  const totalAmount = parseFloat(invoice?.total_amount || 0);
  const discountAmount = parseFloat(invoice?.discount_amount || 0);
  const subtotal = parseFloat(invoice?.subtotal || (totalAmount + discountAmount));
  const outstandingAmount = parseFloat(invoice?.outstanding_amount !== undefined ? invoice.outstanding_amount : totalAmount);
  const terms = invoice?.payment_terms || 'Cash on Delivery';
  const status = (invoice?.status || 'ISSUED').toUpperCase();
  const isPaid = status === 'PAID';

  const overallDue = resolveInvoiceOverallDue(invoice, customer);
  let closingBalance = (invoice?.closing_balance !== undefined && invoice?.closing_balance !== null)
    ? parseFloat(invoice.closing_balance)
    : overallDue;

  let receivedAmount = parseFloat(invoice?.received_amount ?? 0);
  let appliedToPrev = parseFloat(invoice?.applied_to_previous ?? 0);
  let paymentMethod = (invoice?.payment_method || '').toUpperCase();

  if (invoice?.allocations && invoice.allocations.length > 0 && !receivedAmount) {
    let totalAlloc = 0;
    const seenPayIds = new Set();
    let recSum = 0;
    invoice.allocations.forEach(a => {
      const allocAmt = parseFloat(a.allocated_amount || 0);
      totalAlloc += allocAmt;
      if (!paymentMethod && a.payment_method) paymentMethod = a.payment_method.toUpperCase();
      if (!paymentMethod && a.reference_number) {
        paymentMethod = a.reference_number.toUpperCase().includes('UPI') ? 'UPI' : 'CASH';
      }
      if (a.payment?.amount) {
        const pId = a.payment.id || a.payment_id || a.payment_number;
        const pDate = a.payment.payment_date || a.payment_date;
        const invDate = invoice?.invoice_date;
        const isPriorAdvance = Boolean(pDate && invDate && pDate < invDate && parseFloat(a.payment.amount) > allocAmt);
        if (isPriorAdvance) {
          recSum += allocAmt;
        } else if (!pId || !seenPayIds.has(pId)) {
          if (pId) seenPayIds.add(pId);
          recSum += parseFloat(a.payment.amount);
        }
      }
    });
    receivedAmount = recSum > 0 ? recSum : totalAlloc;
  }

  if (isPaid && !receivedAmount) {
    receivedAmount = parseFloat(invoice?.paid_amount || totalAmount);
  }
  if (!paymentMethod) {
    paymentMethod = (terms.toUpperCase().includes('UPI') || (invoice?.notes || '').toUpperCase().includes('UPI')) ? 'UPI' : 'CASH';
  }

  const isSettled = isPaid || receivedAmount > 0;
  const appliedToCurrent = Math.min(totalAmount, receivedAmount > 0 ? receivedAmount : (isPaid ? totalAmount : 0));

  let priorBalance = 0;
  if (isSettled) {
    const finalBal = (closingBalance !== null && closingBalance !== undefined) ? closingBalance : overallDue;
    if (finalBal !== null && finalBal !== undefined) {
      priorBalance = Math.max(0, finalBal + receivedAmount - totalAmount);
    } else if (appliedToPrev > 0) {
      priorBalance = appliedToPrev;
    }
  } else {
    const effectiveDue = (overallDue !== null && overallDue !== undefined) ? overallDue : outstandingAmount;
    priorBalance = Math.max(0, effectiveDue - outstandingAmount);
  }

  const advanceCredit = (closingBalance !== null && closingBalance !== undefined && closingBalance < -0.01)
    ? Math.abs(closingBalance)
    : 0;

  return {
    totalAmount,
    discountAmount,
    subtotal,
    outstandingAmount,
    overallDue,
    closingBalance,
    receivedAmount,
    appliedToPrev,
    paymentMethod,
    isPaid,
    isSettled,
    appliedToCurrent,
    priorBalance,
    advanceCredit
  };
};

/**
 * Resolves the remaining balance shown on a specific payment receipt.
 * Never falls back to mixed aggregate balance on shared walk-in credit buckets.
 */
export const resolvePaymentOverallDue = (payment, customer) => {
  if (payment?.customer_outstanding_balance !== undefined && payment?.customer_outstanding_balance !== null) {
    return parseFloat(payment.customer_outstanding_balance);
  }
  if (isCreditCashAccount(customer) || isCreditCashAccount(payment)) {
    return null;
  }
  if (customer?.outstanding_balance !== undefined && customer?.outstanding_balance !== null) {
    return parseFloat(customer.outstanding_balance);
  }
  return null;
};

export const cleanPaymentNoteText = (rawNote) => {
  if (!rawNote) return '';
  let text = String(rawNote).replace(/__ALLOW_RAPID_DUPLICATE__/g, ' ').trim();
  if (text.includes('Settlement Cash Discount of ₹')) {
    text = text.split('Settlement Cash Discount of ₹')[0].replace(/[\s.|•-]+$/g, '').trim();
  }
  if (/^(cash account - direct settlement|auto-settled)$/i.test(text)) return '';
  return text;
};

/**
 * Resolves owner / shop display name, phone, and address for payment receipts & WhatsApp shares.
 * Ensures Walk-in Cash (CUST-0044) & CASH Account - Credit (CUST-0051) payments display
 * the actual party/owner/shop name rather than hiding behind 'Cash account'.
 */
export const resolvePaymentBuyerInfo = (payment, customer) => {
  const acctBusiness = (payment?.customer_name || customer?.business_name || '').trim();
  const isCashBucket =
    isWalkInCashCustomer(customer) ||
    isWalkInCashCustomer(payment) ||
    isCreditCashAccount(customer) ||
    isCreditCashAccount(payment);

  const allocParty = (payment?.allocations || [])
    .map((a) => (a?.party_name || a?.walkin_name || '').trim())
    .find(Boolean) || '';
  const cleanNote = cleanPaymentNoteText(payment?.notes);
  const walkinOrParty = (payment?.walkin_name || payment?.party_name || allocParty || cleanNote || '').trim();

  if (isCashBucket && walkinOrParty) {
    return {
      isCashBucket: true,
      hasWalkInOrParty: true,
      businessName: walkinOrParty,
      contactPerson: '',
      accountLabel: acctBusiness || 'Cash / Credit Account',
      phone: (payment?.walkin_phone || '').trim(),
      address: (payment?.walkin_address || '').trim(),
      extraNotes: (cleanNote && cleanNote.toLowerCase() !== walkinOrParty.toLowerCase()) ? cleanNote : '',
    };
  }

  if (isCashBucket) {
    return {
      isCashBucket: true,
      hasWalkInOrParty: false,
      businessName: acctBusiness || 'Walk-in Cash Customer',
      contactPerson: '',
      accountLabel: acctBusiness || '',
      phone: '',
      address: '',
      extraNotes: '',
    };
  }

  const baseName = customer?.business_name || payment?.customer_name || 'Valued Customer';
  return {
    isCashBucket: false,
    hasWalkInOrParty: false,
    businessName: baseName,
    contactPerson: customer?.contact_person || payment?.customer_contact || '',
    accountLabel: '',
    phone: customer?.phone || payment?.customer_phone || '',
    address: customer?.address || payment?.customer_address || '',
    extraNotes: (cleanNote && !baseName.toLowerCase().includes(cleanNote.toLowerCase())) ? cleanNote : '',
  };
};
