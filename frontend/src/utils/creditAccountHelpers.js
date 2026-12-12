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

export const isWalkInCashCustomer = (cust) => {
  if (!cust || isCreditCashAccount(cust)) return false;
  return cust.customer_code === 'CUST-0044' || /cash/i.test(cust.business_name || '');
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
