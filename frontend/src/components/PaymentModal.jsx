import React, { useState, useEffect, useRef } from 'react';
import { X, CreditCard, CheckCircle2, Tag, RotateCcw } from 'lucide-react';
import { customerApi, billingApi, paymentApi, getApiErrorMessage } from '../services/api';
import { SearchableCustomerSelect } from './SearchableCustomerSelect';
import { emitDataUpdated } from '../utils/eventBus';
import { playSoundboxChime } from '../utils/soundbox';
import { isCreditCashAccount, isWalkInCashCustomer } from '../utils/creditAccountHelpers';

export const PaymentModal = ({ 
  isOpen, 
  onClose, 
  preselectedCustomer, 
  preselectedInvoice,
  initialCustomer,
  initialInvoice,
  onPaymentRecorded,
  onPaymentSuccess
}) => {
  const activeCustomer = preselectedCustomer || initialCustomer;
  const activeInvoice = preselectedInvoice || initialInvoice;

  // Stable client-side idempotency key for network retry protection
  const submissionKeyRef = useRef(null);

  const getOrGenerateSubmissionKey = () => {
    if (!submissionKeyRef.current) {
      submissionKeyRef.current = `PAY-CLIENT-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;
    }
    return submissionKeyRef.current;
  };

  const [customers, setCustomers] = useState([]);
  const [openInvoices, setOpenInvoices] = useState([]);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const [customerId, setCustomerId] = useState('');
  const [amount, setAmount] = useState('');
  const [discountAmount, setDiscountAmount] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('UPI');
  const [splitCash, setSplitCash] = useState('');
  const [splitUpi, setSplitUpi] = useState('');
  const [referenceNumber, setReferenceNumber] = useState('');
  const [notes, setNotes] = useState('');
  const [partyOwnerName, setPartyOwnerName] = useState('');
  const [selectedInvoiceId, setSelectedInvoiceId] = useState('');
  const [isAmountManuallyEdited, setIsAmountManuallyEdited] = useState(false);

  useEffect(() => {
    if (isOpen) {
      loadInitialData();
    }
  }, [isOpen, activeCustomer, activeInvoice]);

  const loadInitialData = async () => {
    submissionKeyRef.current = null;
    setLoading(true);
    setError('');
    setSuccessMsg('');
    setDiscountAmount('');
    setSplitCash('');
    setSplitUpi('');
    setPartyOwnerName('');
    try {
      const custList = await customerApi.list({ limit: 500 });
      const safeCustomersRaw = Array.isArray(custList) ? custList : (custList?.items || []);
      const safeCustomers = safeCustomersRaw.filter(c => (c.party_type || 'CUSTOMER') !== 'SUPPLIER');
      setCustomers(safeCustomers);
      // Strictly prioritize activeInvoice's customer or preselected customer. Never auto-select safeCustomers[0]!
      const targetCustId = activeInvoice?.customer_id || activeCustomer?.id || '';
      setCustomerId(targetCustId);

      if (targetCustId) {
        await loadCustomerInvoices(targetCustId, safeCustomers);
      } else {
        setOpenInvoices([]);
        setSelectedInvoiceId('');
        setAmount('');
      }

      if (activeInvoice) {
        setSelectedInvoiceId(activeInvoice?.id || '');
        setAmount(String(activeInvoice?.outstanding_amount ?? '0'));
        setPartyOwnerName((activeInvoice?.walkin_name || activeInvoice?.notes || '').trim());
        setIsAmountManuallyEdited(false);
      }
    } catch (err) {
      setError('Failed to load customers.');
    } finally {
      setLoading(false);
    }
  };

  const loadCustomerInvoices = async (cId, currentCustomers = customers) => {
    try {
      const invs = await billingApi.listInvoices({ customer_id: cId });
      const rawInvs = Array.isArray(invs) ? invs : (invs?.items || []);
      const open = rawInvs.filter(i => ['ISSUED', 'PARTIALLY_PAID', 'OVERDUE'].includes(i?.status) && parseFloat(i?.outstanding_amount || 0) > 0);
      setOpenInvoices(open);
      
      if (open.length > 0 && !preselectedInvoice) {
        const cust = (currentCustomers || []).find(c => String(c?.id) === String(cId));
        if (isCreditCashAccount(cust) && open.length > 1) {
          setSelectedInvoiceId('');
          setAmount('');
          setIsAmountManuallyEdited(false);
        } else {
          setSelectedInvoiceId(open[0]?.id || '');
          setAmount(String(open[0]?.outstanding_amount ?? '0'));
          setPartyOwnerName((open[0]?.walkin_name || open[0]?.notes || '').trim());
          setIsAmountManuallyEdited(false);
        }
      } else if (open.length === 0) {
        setSelectedInvoiceId('');
        const cust = (currentCustomers || []).find(c => String(c?.id) === String(cId));
        if (cust && !isCreditCashAccount(cust) && parseFloat(cust?.outstanding_balance || 0) > 0) {
          setAmount(String(cust.outstanding_balance));
          setIsAmountManuallyEdited(false);
        }
      }
    } catch (err) {
      console.error(err);
    }
  };

  const handleCustomerChange = async (cId) => {
    setCustomerId(cId);
    setSelectedInvoiceId('');
    setDiscountAmount('');
    setSplitCash('');
    setSplitUpi('');
    setPartyOwnerName('');
    setIsAmountManuallyEdited(false);
    if (cId) {
      await loadCustomerInvoices(cId);
    } else {
      setOpenInvoices([]);
      setAmount('');
    }
  };

  const handleDiscountChange = (rawVal) => {
    setDiscountAmount(rawVal);
    const nextDisc = parseFloat(rawVal) || 0;
    if (!isAmountManuallyEdited && activeDue > 0) {
      const adjusted = Math.max(0, activeDue - nextDisc);
      setAmount(adjusted > 0 ? adjusted.toFixed(2) : '');
    }
  };

  // Determine active outstanding due balance for this transaction
  const currentCustomer = (customers || []).find(c => String(c?.id) === String(customerId));
  const isSharedCreditCustomer = isCreditCashAccount(currentCustomer);
  const isWalkInBucketCustomer = isSharedCreditCustomer || isWalkInCashCustomer(currentCustomer);
  const custOutstanding = isSharedCreditCustomer ? 0 : parseFloat(currentCustomer?.outstanding_balance || 0);
  const selectedInvoice = (openInvoices || []).find(i => i?.id === selectedInvoiceId);
  const invOutstanding = selectedInvoice ? parseFloat(selectedInvoice.outstanding_amount || 0) : 0;
  const activeDue = selectedInvoice ? invOutstanding : custOutstanding;

  const amtNum = parseFloat(amount) || 0;
  const discNum = parseFloat(discountAmount) || 0;
  const totalSettled = amtNum + discNum;
  const remainingDue = Math.max(0, activeDue - totalSettled);
  const excessToAdvance = Math.max(0, totalSettled - activeDue);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitting) return;
    setError('');
    setSuccessMsg('');
    if (!customerId) {
      setError('Please select a customer to record payment.');
      return;
    }
    if (isSharedCreditCustomer && (openInvoices || []).length > 0 && !selectedInvoiceId) {
      setError('Please select the specific party invoice on CASH Account - Credit so payments never mix across parties.');
      return;
    }
    if (isSharedCreditCustomer && selectedInvoice && totalSettled > invOutstanding + 0.009) {
      const suggested = Math.max(0, invOutstanding - discNum).toFixed(2);
      setError(
        `Total settled (₹${totalSettled.toFixed(2)}) exceeds ${selectedInvoice.invoice_number} due (₹${invOutstanding.toFixed(2)}). ` +
        `On CASH Account - Credit, adjust Amount Received to ₹${suggested} so excess doesn't spill to another party.`
      );
      return;
    }
    if (!amtNum || amtNum <= 0) {
      setError('Please enter a valid payment amount greater than zero.');
      return;
    }

    setSubmitting(true);
    try {
      const baseKey = getOrGenerateSubmissionKey();
      const matchedInvoice = (openInvoices || []).find(i => i?.id === selectedInvoiceId);
      const maxInvAlloc = (selectedInvoiceId && matchedInvoice)
        ? parseFloat(matchedInvoice.outstanding_amount || 0)
        : (selectedInvoiceId ? amtNum : 0);

      const trimmedParty = partyOwnerName.trim();
      const trimmedNotes = notes.trim();
      const combinedNotes = trimmedParty && trimmedNotes && !trimmedNotes.toLowerCase().includes(trimmedParty.toLowerCase())
        ? `${trimmedParty} — ${trimmedNotes}`
        : (trimmedNotes || trimmedParty);

      let result;
      let successLabel;
      if (paymentMethod === 'SPLIT') {
        const cashNum = parseFloat(splitCash) || 0;
        const upiNum = parseFloat(splitUpi) || 0;
        if (cashNum <= 0 || upiNum <= 0) {
          setSubmitting(false);
          setError('Enter both Cash and UPI amounts greater than zero for a Split payment.');
          return;
        }
        const cashAlloc = selectedInvoiceId ? Math.min(cashNum, maxInvAlloc) : 0;
        const remAlloc = Math.max(0, maxInvAlloc - cashAlloc);
        const upiAlloc = selectedInvoiceId ? Math.min(upiNum, remAlloc) : 0;

        const cashRes = await paymentApi.record({
          customer_id: customerId,
          amount: cashNum,
          discount_amount: discNum > 0 ? discNum : 0,
          payment_method: 'CASH',
          reference_number: referenceNumber.trim() || undefined,
          notes: combinedNotes ? `${combinedNotes} (Split Cash)` : 'Split Cash',
          allocations: selectedInvoiceId && cashAlloc > 0 ? [{ invoice_id: selectedInvoiceId, amount: cashAlloc }] : [],
          idempotency_key: `${baseKey}-cash`,
        });
        const upiRes = await paymentApi.record({
          customer_id: customerId,
          amount: upiNum,
          discount_amount: 0,
          payment_method: 'UPI',
          reference_number: referenceNumber.trim() || undefined,
          notes: combinedNotes ? `${combinedNotes} (Split UPI)` : 'Split UPI',
          allocations: selectedInvoiceId && upiAlloc > 0 ? [{ invoice_id: selectedInvoiceId, amount: upiAlloc }] : [],
          idempotency_key: `${baseKey}-upi`,
        });
        result = upiRes || cashRes;
        const discText = discNum > 0 ? ` + ₹${discNum.toFixed(2)} discount` : '';
        successLabel = `Split payment recorded: ₹${cashNum.toFixed(2)} Cash + ₹${upiNum.toFixed(2)} UPI${discText}!`;
      } else {
        const allocatedAmount = selectedInvoiceId ? Math.min(amtNum, maxInvAlloc) : 0;
        const allocations = selectedInvoiceId && allocatedAmount > 0
          ? [{ invoice_id: selectedInvoiceId, amount: allocatedAmount }]
          : [];
        result = await paymentApi.record({
          customer_id: customerId,
          amount: amtNum,
          discount_amount: discNum > 0 ? discNum : 0,
          payment_method: paymentMethod,
          reference_number: referenceNumber.trim() || undefined,
          notes: combinedNotes || undefined,
          allocations: allocations,
          idempotency_key: baseKey,
        });
        const discText = discNum > 0 ? ` (with ₹${discNum.toFixed(2)} cash discount)` : '';
        successLabel = `Payment ${result?.payment_number || 'REC'} of ₹${amtNum.toFixed(2)}${discText} recorded successfully!`;
      }

      submissionKeyRef.current = null; // Successfully processed, clear submission key
      setError('');
      setSuccessMsg(successLabel);

      // Safely perform post-save side effects
      try {
        emitDataUpdated('payment-recorded', { payment: result });
        // Trigger counter soundbox announcement (Paytm/PhonePe dual-tone + voice chime)
        playSoundboxChime(amtNum, {
          method: paymentMethod,
          customerName: currentCustomer?.business_name || ''
        });
        if (onPaymentRecorded) {
          onPaymentRecorded(result);
        }
        if (onPaymentSuccess) {
          onPaymentSuccess(result);
        }
      } catch (sideEffectErr) {
        console.warn('Post-payment notification warning:', sideEffectErr);
      }

      setTimeout(() => {
        onClose();
      }, 1200);
    } catch (err) {
      const msg = getApiErrorMessage(err, 'Failed to record payment.');
      setError(msg);
    } finally {
      setSubmitting(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/80 backdrop-blur-sm overflow-y-auto">
      <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-lg shadow-2xl overflow-hidden my-auto max-h-[94vh] flex flex-col animate-in fade-in zoom-in duration-200">
        
        {/* Header */}
        <div className="p-4 sm:p-5 border-b border-slate-800 flex items-center justify-between bg-slate-950/50 shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-emerald-500/20 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
              <CreditCard className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-white">Record Payment</h2>
              <p className="text-xs text-slate-400">Cash, UPI, or Bank settlement</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Form */}
        <form onSubmit={handleSubmit} className="p-4 sm:p-6 space-y-4 overflow-y-auto flex-1">
          {error && !successMsg && (
            <div className="p-3 bg-rose-500/10 border border-rose-500/30 rounded-lg text-rose-400 text-xs font-semibold">
              {error}
            </div>
          )}

          {successMsg && (
            <div className="p-3 bg-emerald-500/10 border border-emerald-500/30 rounded-lg text-emerald-400 text-xs font-semibold flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4" />
              <span>{successMsg}</span>
            </div>
          )}

          {/* Customer Selection */}
          <div>
            <label className="block text-xs font-bold uppercase tracking-wider text-slate-400 mb-1.5">
              Customer *
            </label>
            <SearchableCustomerSelect
              customers={customers}
              selectedCustomerId={customerId}
              onSelectCustomer={(id) => handleCustomerChange(id)}
              required
              placeholder="-- Click to Search & Select Customer --"
            />
          </div>

          {/* Open Invoice Allocation Selection */}
          <div>
            <label className="block text-xs font-bold uppercase tracking-wider text-slate-400 mb-1.5">
              {isSharedCreditCustomer && (openInvoices || []).length > 0
                ? 'Allocate to Open Party Invoice (Required) *'
                : 'Allocate to Open Invoice (Optional)'}
            </label>
            <select
              value={selectedInvoiceId}
              onChange={(e) => {
                setSelectedInvoiceId(e.target.value);
                setDiscountAmount('');
                setIsAmountManuallyEdited(false);
                const inv = (openInvoices || []).find(i => i?.id === e.target.value);
                if (inv) {
                  setAmount(String(inv?.outstanding_amount ?? '0'));
                  setPartyOwnerName((inv?.walkin_name || inv?.notes || '').trim());
                } else if (!isSharedCreditCustomer && custOutstanding > 0) {
                  setAmount(String(custOutstanding));
                  setPartyOwnerName('');
                } else if (isSharedCreditCustomer) {
                  setAmount('');
                  setPartyOwnerName('');
                }
              }}
              className="w-full bg-slate-900 border border-slate-700/80 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-amber-500 font-medium"
            >
              {isSharedCreditCustomer && (openInvoices || []).length > 0 ? (
                <option value="" className="bg-slate-900 text-amber-300">-- Select Party Invoice to Settle * --</option>
              ) : (
                <option value="" className="bg-slate-900 text-slate-400">-- No Direct Allocation (Add to Unallocated Pool) --</option>
              )}
              {(openInvoices || []).map((inv) => {
                const partyTag = [inv?.walkin_name, inv?.notes].filter(Boolean).join(' • ');
                return (
                  <option key={inv?.id} value={inv?.id} className="bg-slate-900 text-white py-1">
                    {inv?.invoice_number || 'INV'}{partyTag ? ` — ${partyTag}` : ''} ({inv?.invoice_date || '-'}) — Due: ₹{parseFloat(inv?.outstanding_amount || 0).toFixed(2)}
                  </option>
                );
              })}
            </select>
            {isWalkInBucketCustomer && (
              <div className="mt-2.5">
                <label className="block text-[11px] font-bold uppercase tracking-wider text-amber-400 mb-1">
                  Owner / Shop Name (Printed on Receipt)
                </label>
                <input
                  type="text"
                  value={partyOwnerName}
                  onChange={(e) => setPartyOwnerName(e.target.value)}
                  placeholder="e.g. Royal Bakery / Moti Studio / Owner Name"
                  className="w-full bg-slate-900 border border-amber-500/40 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-amber-400 placeholder:text-slate-500"
                />
              </div>
            )}
            {isSharedCreditCustomer && (openInvoices || []).length > 0 && (
              <p className="mt-1 text-[11px] text-amber-300/90 font-medium">
                Shared walk-in credit account: select the exact party bill so another party&apos;s balance (e.g. Moti Studio vs Royal Bakery) is never mixed.
              </p>
            )}
          </div>

          {/* Amount and Discount Row */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-400">
                  Amount Received (₹) *
                </label>
                {activeDue > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setAmount(activeDue.toFixed(2));
                      setDiscountAmount('');
                      setIsAmountManuallyEdited(false);
                    }}
                    className="text-[10px] text-amber-400 hover:text-amber-300 font-bold underline"
                  >
                    Full Due (₹{activeDue.toFixed(2)})
                  </button>
                )}
              </div>
              <input
                type="number"
                step="0.01"
                min="0.01"
                value={amount}
                onChange={(e) => {
                  setIsAmountManuallyEdited(true);
                  setAmount(e.target.value);
                }}
                placeholder="0.00"
                required
                className="w-full bg-slate-900 border border-slate-700/80 rounded-lg px-3 py-2 text-xs text-white font-mono focus:outline-none focus:border-amber-500"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1">
                  <Tag className="w-3 h-3 text-slate-500" />
                  <span>Discount / Round-off (₹)</span>
                  <span className="text-[10px] font-normal text-slate-500 lowercase">(optional)</span>
                </label>
                {discNum > 0 && (
                  <button
                    type="button"
                    onClick={() => handleDiscountChange('')}
                    className="text-[10px] text-slate-400 hover:text-white underline flex items-center gap-0.5"
                  >
                    <RotateCcw className="w-2.5 h-2.5" /> Clear
                  </button>
                )}
              </div>
              <input
                type="number"
                step="0.01"
                min="0"
                value={discountAmount}
                onChange={(e) => handleDiscountChange(e.target.value)}
                placeholder="0.00 (Optional)"
                className="w-full bg-slate-900 border border-slate-700/80 focus:border-amber-500 rounded-lg px-3 py-2 text-xs text-amber-300 font-mono focus:outline-none placeholder:text-slate-600"
              />
            </div>
          </div>

          {/* Payment Method and Reference Number */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-400 mb-1.5">
                Payment Method *
              </label>
              <select
                value={paymentMethod}
                onChange={(e) => {
                  const val = e.target.value;
                  setPaymentMethod(val);
                  if (val === 'SPLIT' && !splitCash && !splitUpi && amtNum > 0) {
                    setSplitCash('');
                    setSplitUpi(amtNum.toFixed(2));
                  }
                }}
                className="w-full bg-slate-900 border border-slate-700/80 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-amber-500 font-medium"
              >
                <option value="UPI" className="bg-slate-900 text-white">UPI / PhonePe / GPay</option>
                <option value="CASH" className="bg-slate-900 text-white">Cash</option>
                <option value="SPLIT" className="bg-slate-900 text-white">⚡ Split (Cash + UPI)</option>
                <option value="NEFT_RTGS" className="bg-slate-900 text-white">Bank Transfer (NEFT/RTGS)</option>
                <option value="CHEQUE" className="bg-slate-900 text-white">Cheque</option>
                <option value="CARD" className="bg-slate-900 text-white">Card</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-400 mb-1.5">
                Reference / Transaction ID
              </label>
              <input
                type="text"
                value={referenceNumber}
                onChange={(e) => setReferenceNumber(e.target.value)}
                placeholder="e.g. UTR12345678 or Cash Receipt No"
                className="w-full bg-slate-900 border border-slate-700/80 rounded-lg px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-amber-500"
              />
            </div>
          </div>

          {/* Split Cash + UPI Inputs */}
          {paymentMethod === 'SPLIT' && (
            <div className="grid grid-cols-2 gap-3 p-3 rounded-xl bg-amber-500/10 border border-amber-500/30">
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-amber-300 mb-1">
                  Cash (₹) *
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={splitCash}
                  onChange={(e) => {
                    const v = e.target.value;
                    setSplitCash(v);
                    const total = (parseFloat(v) || 0) + (parseFloat(splitUpi) || 0);
                    setAmount(total > 0 ? total.toFixed(2) : '');
                    setIsAmountManuallyEdited(true);
                  }}
                  placeholder="e.g. 700"
                  className="w-full bg-slate-900 border border-slate-700/80 rounded-lg px-3 py-2 text-xs font-mono font-bold text-white focus:outline-none focus:border-amber-500"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-amber-300 mb-1">
                  UPI (₹) *
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={splitUpi}
                  onChange={(e) => {
                    const v = e.target.value;
                    setSplitUpi(v);
                    const total = (parseFloat(splitCash) || 0) + (parseFloat(v) || 0);
                    setAmount(total > 0 ? total.toFixed(2) : '');
                    setIsAmountManuallyEdited(true);
                  }}
                  placeholder="e.g. 200"
                  className="w-full bg-slate-900 border border-slate-700/80 rounded-lg px-3 py-2 text-xs font-mono font-bold text-white focus:outline-none focus:border-amber-500"
                />
              </div>
            </div>
          )}

          {/* Settlement Breakdown Card */}
          {activeDue > 0 && (amtNum > 0 || discNum > 0) && (
            <div className="p-3 bg-slate-950/80 border border-slate-800 rounded-xl space-y-2 text-xs">
              <div className="flex justify-between items-center text-slate-400 text-[11px]">
                <span>Account Due Before Payment:</span>
                <span className="font-mono font-bold text-slate-200">₹{activeDue.toFixed(2)}</span>
              </div>
              <div className="flex justify-between items-center text-slate-300">
                <span>Amount Received ({paymentMethod}):</span>
                <span className="font-mono font-bold text-emerald-400">₹{amtNum.toFixed(2)}</span>
              </div>
              {discNum > 0 && (
                <div className="flex justify-between items-center text-amber-300">
                  <span className="flex items-center gap-1">
                    <Tag className="w-3 h-3 text-amber-400" />
                    Settlement Cash Discount / Round-off:
                  </span>
                  <span className="font-mono font-bold text-amber-400">-₹{discNum.toFixed(2)}</span>
                </div>
              )}
              <div className="pt-1.5 border-t border-slate-800 flex justify-between items-center text-xs font-bold">
                <span className="text-slate-200">Total Settled on Account:</span>
                <span className="font-mono text-white text-sm">₹{totalSettled.toFixed(2)}</span>
              </div>
              <div className="pt-1 border-t border-slate-800/60 flex justify-between items-center text-xs">
                <span className="text-slate-400">Remaining Balance:</span>
                {remainingDue <= 0.009 ? (
                  <span className="px-2 py-0.5 bg-emerald-500/20 text-emerald-400 font-bold rounded text-[11px] border border-emerald-500/30 flex items-center gap-1">
                    <CheckCircle2 className="w-3.5 h-3.5" /> Fully Settled (₹0.00)
                  </span>
                ) : (
                  <span className="font-mono font-bold text-amber-400">₹{remainingDue.toFixed(2)} remaining</span>
                )}
              </div>
              {excessToAdvance > 0 && (
                <div className="space-y-1.5 pt-1">
                  <div className="flex justify-between items-center text-amber-400 text-[11px]">
                    <span>Advance Credit (Excess):</span>
                    <span className="font-mono font-bold">+₹{excessToAdvance.toFixed(2)}</span>
                  </div>
                  {discNum > 0 && activeDue > discNum && (
                    <div className="flex items-center justify-between gap-2 p-2 rounded-lg bg-amber-500/10 border border-amber-500/30 text-[11px] text-amber-300">
                      <span>Did customer pay ₹{(activeDue - discNum).toFixed(2)} after ₹{discNum.toFixed(2)} round-off?</span>
                      <button
                        type="button"
                        onClick={() => {
                          setAmount((activeDue - discNum).toFixed(2));
                          setIsAmountManuallyEdited(false);
                        }}
                        className="px-2 py-0.5 bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/50 rounded font-bold text-amber-200 shrink-0"
                      >
                        Fix to ₹{(activeDue - discNum).toFixed(2)}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Notes */}
          <div>
            <label className="block text-xs font-bold uppercase tracking-wider text-slate-400 mb-1.5">
              Notes / Concession Reason
            </label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. ₹20 counter concession agreed with customer"
              className="w-full bg-slate-950 border border-slate-800 rounded-lg p-2.5 text-xs text-slate-200 focus:outline-none focus:border-amber-500 placeholder:text-slate-600"
            />
          </div>

          {/* Action Buttons */}
          <div className="pt-3 border-t border-slate-800 flex justify-end gap-3">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold text-xs rounded-lg uppercase tracking-wider transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-5 py-2 bg-emerald-600 hover:bg-emerald-500 text-white font-black text-xs rounded-lg shadow-lg shadow-emerald-600/20 uppercase tracking-wider transition-colors disabled:opacity-50"
            >
              {submitting ? 'Recording...' : 'Confirm Payment'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
