import React, { useEffect, useMemo, useState } from 'react';
import { RotateCcw, X, CheckCircle2, AlertTriangle, Package, Share2 } from 'lucide-react';
import { billingApi, catalogueApi, customerApi, customerReturnApi, getApiErrorMessage } from '../services/api';
import { SearchableCustomerSelect } from './SearchableCustomerSelect';
import { SmartProductSearchPicker } from './SmartProductSearchPicker';
import { shareCustomerReturnSlip } from '../utils/returnSlipGenerator';
import { emitDataUpdated } from '../utils/eventBus';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock';

export const CustomerReturnModal = ({
  isOpen,
  onClose,
  onReturnCreated,
  preselectedCustomer = null,
  preselectedInvoice = null,
}) => {
  useBodyScrollLock(isOpen);

  const [customers, setCustomers] = useState([]);
  const [products, setProducts] = useState([]);
  const [customerInvoices, setCustomerInvoices] = useState([]);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const [customerId, setCustomerId] = useState('');
  const [invoiceId, setInvoiceId] = useState('');
  const [productId, setProductId] = useState('');
  const [itemDescription, setItemDescription] = useState('');
  const [qty, setQty] = useState('1');
  const [unitPrice, setUnitPrice] = useState('');
  const [condition, setCondition] = useState('GOOD'); // GOOD | DAMAGED
  const [settlement, setSettlement] = useState('CREDIT_ADJUST'); // CREDIT_ADJUST | REFUND_CASH | REFUND_UPI
  const [notes, setNotes] = useState('');
  const [createdReturn, setCreatedReturn] = useState(null);

  useEffect(() => {
    if (!isOpen) return;
    setError('');
    setCreatedReturn(null);
    setQty('1');
    setCondition('GOOD');
    setSettlement('CREDIT_ADJUST');
    setNotes('');
    setInvoiceId(preselectedInvoice?.id || '');
    setCustomerId(preselectedCustomer?.id || preselectedInvoice?.customer_id || '');
    setProductId('');
    setItemDescription('');
    setUnitPrice('');

    let active = true;
    setLoading(true);
    Promise.all([
      customerApi.list({ limit: 500 }).catch(() => []),
      catalogueApi.listProducts({ limit: 500, active_only: true }).catch(() => []),
    ])
      .then(([custRes, prodRes]) => {
        if (!active) return;
        const cList = Array.isArray(custRes) ? custRes : (custRes?.items || []);
        setCustomers(cList.filter((c) => (c.party_type || 'CUSTOMER') !== 'SUPPLIER'));
        const pList = Array.isArray(prodRes) ? prodRes : (prodRes?.items || prodRes?.products || []);
        setProducts(pList);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [isOpen, preselectedCustomer, preselectedInvoice]);

  useEffect(() => {
    if (!isOpen || !customerId) {
      setCustomerInvoices([]);
      return;
    }
    let active = true;
    billingApi
      .listInvoices({ customer_id: customerId, limit: 30 })
      .then((res) => {
        if (!active) return;
        const list = Array.isArray(res) ? res : (res?.items || []);
        setCustomerInvoices(list.filter((i) => !['CANCELLED', 'VOID', 'DRAFT'].includes(i.status)));
      })
      .catch(() => {
        if (active) setCustomerInvoices([]);
      });
    return () => {
      active = false;
    };
  }, [isOpen, customerId]);

  const selectedInvoice = useMemo(
    () => customerInvoices.find((i) => String(i.id) === String(invoiceId)) || null,
    [customerInvoices, invoiceId]
  );

  const invoiceItems = useMemo(() => selectedInvoice?.items || [], [selectedInvoice]);

  const handleSelectInvoiceItem = (item) => {
    if (!item) return;
    setProductId(item.product_id || '');
    setItemDescription(item.item_description || item.product_name || 'Item');
    setQty('1');
    setUnitPrice(String(item.unit_price ?? '0'));
  };

  const handleSelectProduct = (prodId) => {
    setProductId(prodId);
    const prod = products.find((p) => String(p.id) === String(prodId));
    if (prod) {
      setItemDescription(prod.name || '');
      if (!unitPrice) setUnitPrice(String(prod.base_price ?? '0'));
    }
  };

  const totalRefund = useMemo(() => {
    const q = Math.max(0, parseFloat(qty) || 0);
    const p = Math.max(0, parseFloat(unitPrice) || 0);
    return q * p;
  }, [qty, unitPrice]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitting) return;
    setError('');
    if (!customerId) return setError('Please select a customer.');
    if (!itemDescription.trim()) return setError('Please pick or enter the returned item.');
    const q = parseFloat(qty);
    const p = parseFloat(unitPrice);
    if (!q || q <= 0) return setError('Quantity must be greater than zero.');
    if (Number.isNaN(p) || p < 0) return setError('Enter a valid unit rate.');

    setSubmitting(true);
    try {
      const created = await customerReturnApi.create({
        customer_id: customerId,
        invoice_id: invoiceId || null,
        product_id: productId || null,
        item_description: itemDescription.trim(),
        qty: q,
        unit_price: p,
        condition,
        settlement,
        notes: notes.trim() || null,
      });
      emitDataUpdated('customer-return-created', { return: created });
      if (onReturnCreated) onReturnCreated(created);
      setCreatedReturn(created);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Could not save customer return.'));
    } finally {
      setSubmitting(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
      <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-lg shadow-2xl overflow-hidden text-slate-100 max-h-[92vh] flex flex-col">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-400">
              <RotateCcw className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-black text-white">Customer Return / Credit Note</h2>
              <p className="text-[11px] text-slate-400">Keeps past bills untouched &amp; adjusts stock/ledger today</p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-white p-1">
            <X className="w-5 h-5" />
          </button>
        </div>

        {createdReturn ? (
          <div className="p-5 space-y-4 text-xs">
            <div className="p-4 rounded-xl bg-emerald-950/50 border border-emerald-500/40 text-emerald-200 space-y-1.5">
              <div className="flex items-center gap-2 font-black text-sm text-emerald-300">
                <CheckCircle2 className="w-5 h-5" />
                <span>Credit Note {createdReturn.return_number} Recorded</span>
              </div>
              <p className="text-slate-300">
                <strong>{createdReturn.customer_name}</strong> • {createdReturn.item_description} × {Number(createdReturn.qty)} ={' '}
                <strong className="text-amber-300">₹{Number(createdReturn.total_amount).toFixed(2)}</strong>
              </p>
              <p className="text-[11px] text-slate-400">
                {createdReturn.condition === 'GOOD' ? 'Restocked to Depot' : 'Logged as Damaged (No Restock)'} •{' '}
                {createdReturn.settlement === 'CREDIT_ADJUST' ? 'Adjusted in Customer Due' : 'Cash/UPI Refund Logged'}
              </p>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  const cust = customers.find((c) => String(c.id) === String(createdReturn.customer_id));
                  shareCustomerReturnSlip(createdReturn, cust?.phone || '');
                }}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold flex items-center gap-1.5"
              >
                <Share2 className="w-4 h-4" />
                <span>Share Credit Note on WhatsApp</span>
              </button>
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold"
              >
                Done
              </button>
            </div>
          </div>
        ) : (
        <form onSubmit={handleSubmit} className="p-5 space-y-4 overflow-y-auto flex-1 text-xs">
          {error && (
            <div className="p-3 rounded-xl bg-rose-950/60 border border-rose-500/40 text-rose-300 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* 1. Customer */}
          <div>
            <label className="block font-bold uppercase tracking-wider text-slate-400 mb-1">
              Customer *
            </label>
            <SearchableCustomerSelect
              customers={customers}
              value={customerId}
              onChange={(id) => {
                setCustomerId(id);
                setInvoiceId('');
              }}
              placeholder={loading ? 'Loading customers...' : 'Search customer...'}
            />
          </div>

          {/* 2. Optional Invoice & Quick Item Pick */}
          {customerId && customerInvoices.length > 0 && (
            <div>
              <label className="block font-bold uppercase tracking-wider text-slate-400 mb-1">
                Original Invoice (Optional — links credit to that bill)
              </label>
              <select
                value={invoiceId}
                onChange={(e) => setInvoiceId(e.target.value)}
                className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-amber-500"
              >
                <option value="">-- General Return (Credit Customer Account) --</option>
                {customerInvoices.map((inv) => (
                  <option key={inv.id} value={inv.id}>
                    {inv.invoice_number} ({inv.invoice_date}) • Total ₹{Number(inv.total_amount || 0).toFixed(0)} • Due ₹{Number(inv.outstanding_amount || 0).toFixed(0)}
                  </option>
                ))}
              </select>

              {invoiceItems.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {invoiceItems.map((it) => (
                    <button
                      key={it.id}
                      type="button"
                      onClick={() => handleSelectInvoiceItem(it)}
                      className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold transition ${
                        String(productId) === String(it.product_id) && itemDescription === (it.item_description || it.product_name)
                          ? 'bg-amber-500/20 border-amber-400 text-amber-300'
                          : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-600'
                      }`}
                    >
                      {it.item_description || it.product_name} ({Number(it.quantity)} × ₹{Number(it.unit_price).toFixed(0)})
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* 3. Item & Rate */}
          <div className="space-y-2 p-3 rounded-xl bg-slate-950/70 border border-slate-800">
            <label className="block font-bold uppercase tracking-wider text-slate-400">
              Returned Item *
            </label>
            <SmartProductSearchPicker
              products={products}
              selectedProductId={productId}
              onSelect={handleSelectProduct}
              placeholder="Search SKU or product..."
            />
            <div className="grid grid-cols-3 gap-2 pt-1">
              <div className="col-span-3 sm:col-span-1">
                <label className="block text-[10px] font-bold text-slate-400 mb-1">Qty *</label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={qty}
                  onChange={(e) => setQty(e.target.value)}
                  className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs font-mono font-bold text-white"
                />
              </div>
              <div className="col-span-3 sm:col-span-1">
                <label className="block text-[10px] font-bold text-slate-400 mb-1">Rate (₹) *</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  required
                  value={unitPrice}
                  onChange={(e) => setUnitPrice(e.target.value)}
                  placeholder="0.00"
                  className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs font-mono font-bold text-white"
                />
              </div>
              <div className="col-span-3 sm:col-span-1 flex flex-col justify-end">
                <div className="px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-right">
                  <div className="text-[10px] text-slate-400">Return Value</div>
                  <div className="font-mono font-black text-amber-400 text-sm">₹{totalRefund.toFixed(2)}</div>
                </div>
              </div>
            </div>
          </div>

          {/* 4. Condition & Settlement */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-bold uppercase tracking-wider text-slate-400 mb-1.5">
                Item Condition *
              </label>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => setCondition('GOOD')}
                  className={`py-2 px-2 rounded-lg border text-[11px] font-bold flex items-center justify-center gap-1 ${
                    condition === 'GOOD'
                      ? 'bg-emerald-500/20 border-emerald-500 text-emerald-300'
                      : 'bg-slate-950 border-slate-800 text-slate-400'
                  }`}
                >
                  <Package className="w-3.5 h-3.5" /> Good (Restock)
                </button>
                <button
                  type="button"
                  onClick={() => setCondition('DAMAGED')}
                  className={`py-2 px-2 rounded-lg border text-[11px] font-bold flex items-center justify-center gap-1 ${
                    condition === 'DAMAGED'
                      ? 'bg-rose-500/20 border-rose-500 text-rose-300'
                      : 'bg-slate-950 border-slate-800 text-slate-400'
                  }`}
                >
                  <AlertTriangle className="w-3.5 h-3.5" /> Damaged
                </button>
              </div>
            </div>

            <div>
              <label className="block font-bold uppercase tracking-wider text-slate-400 mb-1.5">
                Settlement *
              </label>
              <select
                value={settlement}
                onChange={(e) => setSettlement(e.target.value)}
                className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-2 text-xs text-white font-semibold focus:outline-none focus:border-amber-500"
              >
                <option value="CREDIT_ADJUST">Adjust Due / Credit Note</option>
                <option value="REFUND_CASH">Refund Cash (Paid Bill)</option>
                <option value="REFUND_UPI">Refund UPI (Paid Bill)</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block font-bold uppercase tracking-wider text-slate-400 mb-1">
              Notes (Optional)
            </label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. Returned after 3 days, adjusted against today's bill"
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-amber-500"
            />
          </div>

          <div className="pt-2 border-t border-slate-800 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black flex items-center gap-1.5 disabled:opacity-50"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>{submitting ? 'Saving...' : 'Save Return / Credit Note'}</span>
            </button>
          </div>
        </form>
        )}
      </div>
    </div>
  );
};
