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
