import React, { useState, useEffect } from 'react';
import { Building2, Plus, CheckCircle, XCircle, AlertTriangle, Send } from 'lucide-react';
import api from '../services/api';

export const VendorsPage = ({ user }) => {
  const [tab, setTab] = useState('vendors');
  const [vendors, setVendors] = useState([]);
  const [purchases, setPurchases] = useState([]);
  const [anomalies, setAnomalies] = useState([]);
  const [loading, setLoading] = useState(false);
  const [showAddVendor, setShowAddVendor] = useState(false);
  const [showAddPurchase, setShowAddPurchase] = useState(false);
  const [vendorForm, setVendorForm] = useState({
    business_name: '',
    contact_person: '',
    phone: '',
    party_type: 'SUPPLIER',
    payment_terms: '',
    opening_payable_balance: '0',
  });
  const [purchaseForm, setPurchaseForm] = useState({
    vendor_id: '',
    invoice_date: new Date().toISOString().slice(0, 10),
    entry_mode: 'STRUCTURED',
    supplier_invoice_no: '',
    raw_description: '',
    qty: '1',
    unit_price: '0',
  });

  const isAdmin = (user?.role || '').toUpperCase() === 'ADMIN';

  const loadData = async () => {
    setLoading(true);
    try {
      if (tab === 'vendors') {
        const res = await api.get('/vendors?party_type=SUPPLIER&limit=50');
        setVendors(res.data || []);
      } else if (tab === 'purchases') {
        const [pRes, vRes] = await Promise.all([
          api.get('/purchases?limit=50'),
          api.get('/vendors?party_type=SUPPLIER&limit=50'),
        ]);
        setPurchases(pRes.data || []);
        setVendors(vRes.data || []);
      } else if (tab === 'anomalies') {
        const res = await api.get('/price-intelligence/anomalies?limit=50');
        setAnomalies(res.data || []);
      }
    } catch (err) {
      console.error('VendorsPage load error:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [tab]);

  const handleCreateVendor = async (e) => {
    e.preventDefault();
    await api.post('/vendors', vendorForm);
    setShowAddVendor(false);
    setVendorForm({ business_name: '', contact_person: '', phone: '', party_type: 'SUPPLIER', payment_terms: '', opening_payable_balance: '0' });
    loadData();
  };

  const handleCreatePurchase = async (e) => {
    e.preventDefault();
    await api.post('/purchases', {
      vendor_id: purchaseForm.vendor_id,
      invoice_date: purchaseForm.invoice_date,
      entry_mode: purchaseForm.entry_mode,
      supplier_invoice_no: purchaseForm.supplier_invoice_no || null,
      items: [{
        raw_description: purchaseForm.raw_description,
        qty: parseFloat(purchaseForm.qty || 1),
        unit_price: parseFloat(purchaseForm.unit_price || 0),
      }],
    });
    setShowAddPurchase(false);
    loadData();
  };

  const handlePurchaseAction = async (id, action) => {
    if (action === 'reject') {
      const reason = window.prompt('Rejection reason:') || 'Needs correction';
      await api.post(`/purchases/${id}/reject`, { reason });
    } else {
      await api.post(`/purchases/${id}/${action}`);
    }
    loadData();
  };

  return (
    <div className="p-4 md:p-6 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Building2 className="w-6 h-6 text-emerald-500" />
          <h1 className="text-xl font-bold">Vendors & Procurement</h1>
        </div>
        <div className="flex gap-2">
          {['vendors', 'purchases', 'anomalies'].map((t) => (
            <button
              key={t}
              onClick={() => setTab(t)}
              className={`px-3 py-1.5 rounded-lg text-sm font-semibold capitalize ${
                tab === t ? 'bg-emerald-600 text-white' : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
              }`}
            >
              {t === 'anomalies' ? 'Price Alerts' : t}
            </button>
          ))}
        </div>
      </div>

      {tab === 'vendors' && (
        <div className="space-y-3">
          <button
            onClick={() => setShowAddVendor(!showAddVendor)}
            className="inline-flex items-center gap-1.5 px-3 py-2 bg-emerald-600 text-white rounded-lg text-sm font-semibold"
          >
            <Plus className="w-4 h-4" /> Add Vendor / Dual-Role Party
          </button>

          {showAddVendor && (
            <form onSubmit={handleCreateVendor} className="grid grid-cols-1 md:grid-cols-3 gap-3 p-4 bg-slate-900 border border-slate-700 rounded-xl">
              <input required placeholder="Business Name (e.g. City Agencies)" value={vendorForm.business_name} onChange={(e) => setVendorForm({ ...vendorForm, business_name: e.target.value })} className="px-3 py-2 rounded bg-slate-800 border border-slate-700 text-sm" />
              <input required placeholder="Contact Person" value={vendorForm.contact_person} onChange={(e) => setVendorForm({ ...vendorForm, contact_person: e.target.value })} className="px-3 py-2 rounded bg-slate-800 border border-slate-700 text-sm" />
              <input required placeholder="Phone" value={vendorForm.phone} onChange={(e) => setVendorForm({ ...vendorForm, phone: e.target.value })} className="px-3 py-2 rounded bg-slate-800 border border-slate-700 text-sm" />
              <select value={vendorForm.party_type} onChange={(e) => setVendorForm({ ...vendorForm, party_type: e.target.value })} className="px-3 py-2 rounded bg-slate-800 border border-slate-700 text-sm">
                <option value="SUPPLIER">Supplier Only</option>
                <option value="BOTH">Both (Supplier & Customer)</option>
              </select>
              <input placeholder="Payment Terms (e.g. Net 7 Days)" value={vendorForm.payment_terms} onChange={(e) => setVendorForm({ ...vendorForm, payment_terms: e.target.value })} className="px-3 py-2 rounded bg-slate-800 border border-slate-700 text-sm" />
              <button type="submit" className="px-4 py-2 bg-emerald-600 text-white rounded text-sm font-semibold">Save Vendor</button>
            </form>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {vendors.map((v) => (
              <div key={v.id} className="p-4 bg-slate-900 border border-slate-800 rounded-xl space-y-1">
                <div className="flex justify-between items-start">
                  <div className="font-bold text-white">{v.business_name}</div>
                  <span className="text-[11px] px-2 py-0.5 rounded bg-emerald-900/60 text-emerald-300 font-semibold">{v.party_type}</span>
                </div>
                <div className="text-xs text-slate-400">{v.contact_person} • {v.phone}</div>
                <div className="text-xs text-slate-500">Code: {v.customer_code} {v.payment_terms ? `• ${v.payment_terms}` : ''}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'purchases' && (
        <div className="space-y-3">
          <button
            onClick={() => setShowAddPurchase(!showAddPurchase)}
            className="inline-flex items-center gap-1.5 px-3 py-2 bg-emerald-600 text-white rounded-lg text-sm font-semibold"
          >
            <Plus className="w-4 h-4" /> New Purchase Entry
          </button>

          {showAddPurchase && (
            <form onSubmit={handleCreatePurchase} className="grid grid-cols-1 md:grid-cols-3 gap-3 p-4 bg-slate-900 border border-slate-700 rounded-xl">
              <select required value={purchaseForm.vendor_id} onChange={(e) => setPurchaseForm({ ...purchaseForm, vendor_id: e.target.value })} className="px-3 py-2 rounded bg-slate-800 border border-slate-700 text-sm">
                <option value="">Select Vendor...</option>
                {vendors.map((v) => <option key={v.id} value={v.id}>{v.business_name}</option>)}
              </select>
              <select value={purchaseForm.entry_mode} onChange={(e) => setPurchaseForm({ ...purchaseForm, entry_mode: e.target.value })} className="px-3 py-2 rounded bg-slate-800 border border-slate-700 text-sm">
                <option value="STRUCTURED">Structured Bill</option>
                <option value="QUICK">Quick / Rough Entry</option>
              </select>
              <input type="date" required value={purchaseForm.invoice_date} onChange={(e) => setPurchaseForm({ ...purchaseForm, invoice_date: e.target.value })} className="px-3 py-2 rounded bg-slate-800 border border-slate-700 text-sm" />
              <input required placeholder="Item Description" value={purchaseForm.raw_description} onChange={(e) => setPurchaseForm({ ...purchaseForm, raw_description: e.target.value })} className="px-3 py-2 rounded bg-slate-800 border border-slate-700 text-sm" />
              <input required type="number" step="0.01" placeholder="Qty" value={purchaseForm.qty} onChange={(e) => setPurchaseForm({ ...purchaseForm, qty: e.target.value })} className="px-3 py-2 rounded bg-slate-800 border border-slate-700 text-sm" />
              <input required type="number" step="0.01" placeholder="Unit Price (₹)" value={purchaseForm.unit_price} onChange={(e) => setPurchaseForm({ ...purchaseForm, unit_price: e.target.value })} className="px-3 py-2 rounded bg-slate-800 border border-slate-700 text-sm" />
              <button type="submit" className="px-4 py-2 bg-emerald-600 text-white rounded text-sm font-semibold">Save Draft Purchase</button>
            </form>
          )}

          <div className="space-y-2">
            {purchases.map((p) => (
              <div key={p.id} className="p-4 bg-slate-900 border border-slate-800 rounded-xl flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="font-bold text-white">{p.purchase_number} • ₹{p.grand_total}</div>
                  <div className="text-xs text-slate-400">{p.invoice_date} • {p.entry_mode} • Status: <span className="font-semibold text-amber-300">{p.status}</span></div>
                </div>
                <div className="flex gap-2">
                  {(p.status === 'DRAFT' || p.status === 'REJECTED') && (
                    <button onClick={() => handlePurchaseAction(p.id, 'submit')} className="inline-flex items-center gap-1 px-2.5 py-1 bg-blue-600 text-white rounded text-xs font-semibold">
                      <Send className="w-3.5 h-3.5" /> Submit
                    </button>
                  )}
                  {isAdmin && p.status === 'SUBMITTED' && (
                    <>
                      <button onClick={() => handlePurchaseAction(p.id, 'approve')} className="inline-flex items-center gap-1 px-2.5 py-1 bg-emerald-600 text-white rounded text-xs font-semibold">
                        <CheckCircle className="w-3.5 h-3.5" /> Approve
                      </button>
                      <button onClick={() => handlePurchaseAction(p.id, 'reject')} className="inline-flex items-center gap-1 px-2.5 py-1 bg-rose-600 text-white rounded text-xs font-semibold">
                        <XCircle className="w-3.5 h-3.5" /> Reject
                      </button>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'anomalies' && (
        <div className="space-y-2">
          {anomalies.length === 0 && !loading && (
            <div className="p-6 text-center text-slate-400 bg-slate-900 rounded-xl border border-slate-800">No price anomalies detected yet.</div>
          )}
          {anomalies.map((a) => (
            <div key={a.id} className="p-4 bg-amber-950/30 border border-amber-700/50 rounded-xl flex items-center justify-between">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-5 h-5 text-amber-400" />
                <div>
                  <div className="font-semibold text-white">{a.raw_description} — ₹{a.unit_price}</div>
                  <div className="text-xs text-slate-400">{a.purchase_number} • {a.status} {a.override_reason ? `• Reason: ${a.override_reason}` : ''}</div>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
