import React, { useState, useEffect, useMemo } from 'react';
import {
  X, Upload, FileText, Zap, Plus, Trash2, AlertTriangle, CheckCircle2,
  Camera, Loader2, Sparkles, IndianRupee
} from 'lucide-react';
import api from '../services/api';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock';

const EMPTY_ROW = () => ({
  product_id: '',
  raw_description: '',
  pack_size: '',
  qty: '1',
  unit: 'PACKET',
  unit_price: '',
  discount: '0',
  tax_rate: '0',
  override_reason: '',
});

/**
 * Compresses an uploaded image file to <= ~350 KB JPEG data URL on a canvas
 * so bill photos never bloat free-tier PostgreSQL storage.
 */
const compressImageToDataUrl = (file, maxWidth = 1100, quality = 0.72) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (ev) => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, maxWidth / Math.max(img.width, 1));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.onerror = reject;
      img.src = ev.target.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });

const readFileAsDataUrl = (file) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });

export const PurchaseBuilderModal = ({
  isOpen,
  onClose,
  vendors = [],
  products = [],
  initialVendorId = '',
  onSaved,
}) => {
  useBodyScrollLock(isOpen);

  const [entryMode, setEntryMode] = useState('DOCUMENT');
  const [vendorId, setVendorId] = useState(initialVendorId || '');
  const [supplierInvoiceNo, setSupplierInvoiceNo] = useState('');
  const [invoiceDate, setInvoiceDate] = useState(new Date().toISOString().slice(0, 10));
  const [receiptDate, setReceiptDate] = useState(new Date().toISOString().slice(0, 10));
  const [freightCharges, setFreightCharges] = useState('0');
  const [notes, setNotes] = useState('');
  const [rows, setRows] = useState([EMPTY_ROW()]);
  const [attachment, setAttachment] = useState(null); // { name, mime, dataUrl }
  const [parsing, setParsing] = useState(false);
  const [parseBanner, setParseBanner] = useState('');
  const [priceCache, setPriceCache] = useState({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (isOpen) {
      setVendorId(initialVendorId || vendors[0]?.id || '');
      setSupplierInvoiceNo('');
      setInvoiceDate(new Date().toISOString().slice(0, 10));
      setReceiptDate(new Date().toISOString().slice(0, 10));
      setFreightCharges('0');
      setNotes('');
      setRows([EMPTY_ROW()]);
      setAttachment(null);
      setParseBanner('');
      setError('');
    }
  }, [isOpen, initialVendorId]);

  const fetchProductIntel = async (productId) => {
    if (!productId || priceCache[productId]) return;
    try {
      const res = await api.get(`/price-intelligence/product/${productId}`);
      setPriceCache((prev) => ({ ...prev, [productId]: res.data }));
    } catch (_) {
      // ignore non-fatal intel lookup
    }
  };

  const handleFileUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    setParseBanner('');
    setParsing(true);

    try {
      // 1. Prepare lightweight attachment (< 480 KB base64)
      let dataUrl = null;
      let mime = file.type || 'application/octet-stream';
      if (mime.startsWith('image/')) {
        dataUrl = await compressImageToDataUrl(file);
        mime = 'image/jpeg';
      } else if (file.size <= 420 * 1024) {
        dataUrl = await readFileAsDataUrl(file);
      }

      if (dataUrl && dataUrl.length <= 680000) {
        setAttachment({ name: file.name, mime, dataUrl });
      } else {
        setAttachment(null);
        setParseBanner('Bill parsed, but file was too large to store (>450 KB). Save an image under 450 KB or compressed photo.');
      }

      // 2. Call existing free local invoice parser
      const fd = new FormData();
      fd.append('file', file);
      const res = await api.post('/inventory/parse-supplier-invoice', fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      const parsed = res.data || {};
      if (parsed.invoice_number) setSupplierInvoiceNo(parsed.invoice_number);
      if (parsed.invoice_date) setInvoiceDate(parsed.invoice_date);

      if (parsed.supplier_name && vendors.length > 0) {
        const sLower = parsed.supplier_name.toLowerCase();
        const matchV = vendors.find((v) =>
          v.business_name.toLowerCase().includes(sLower) || sLower.includes(v.business_name.toLowerCase())
        );
        if (matchV) setVendorId(matchV.id);
      }

      if (Array.isArray(parsed.items) && parsed.items.length > 0) {
        const mapped = parsed.items.map((it) => {
          const pId = it.product_id || it.matched_product_id || '';
          if (pId) fetchProductIntel(pId);
          return {
            product_id: pId,
            raw_description: it.supplier_item || it.product_name || 'Item',
            pack_size: it.unit_description || '',
            qty: String(it.packets || it.invoiced_qty || it.quantity || 1),
            unit: 'PACKET',
            unit_price: String(it.cost_per_packet || it.unit_price || it.rate || 0),
            discount: '0',
            tax_rate: '0',
            override_reason: '',
          };
        });
        setRows(mapped);
        setParseBanner(`Extracted ${mapped.length} line item(s) from "${file.name}". Verify quantities & rates before saving.`);
      } else {
        setParseBanner(`Attached "${file.name}". No table rows auto-detected — enter items manually below.`);
      }
    } catch (err) {
      setError(err?.response?.data?.detail || 'Could not parse uploaded bill. Enter items manually below.');
    } finally {
      setParsing(false);
    }
  };

  const updateRow = (idx, field, val) => {
    setRows((prev) =>
      prev.map((row, i) => {
        if (i !== idx) return row;
        const next = { ...row, [field]: val };
        if (field === 'product_id' && val) {
          const prod = products.find((p) => p.id === val);
          if (prod && !next.raw_description) next.raw_description = prod.name;
          if (prod?.unit) next.unit = prod.unit;
          fetchProductIntel(val);
        }
        return next;
      })
    );
  };

  const computed = useMemo(() => {
    let subtotal = 0;
    let discountTotal = 0;
    let taxTotal = 0;
    const lineTotals = rows.map((r) => {
      const q = Math.max(0, parseFloat(r.qty || 0));
      const rate = Math.max(0, parseFloat(r.unit_price || 0));
      const disc = Math.max(0, parseFloat(r.discount || 0));
      const taxPct = Math.max(0, parseFloat(r.tax_rate || 0));
      const base = q * rate;
      const net = Math.max(0, base - disc);
      const tax = (net * taxPct) / 100;
      subtotal += base;
      discountTotal += disc;
      taxTotal += tax;
      return net + tax;
    });
    const freight = Math.max(0, parseFloat(freightCharges || 0));
    const grandTotal = Math.max(0, subtotal - discountTotal + taxTotal + freight);
    return { subtotal, discountTotal, taxTotal, freight, grandTotal, lineTotals };
  }, [rows, freightCharges]);

  const handleSave = async (submitImmediately) => {
    setError('');
    if (!vendorId) return setError('Please select a vendor / supplier.');
    const validRows = rows.filter((r) => r.raw_description.trim() && parseFloat(r.qty) > 0);
    if (validRows.length === 0) return setError('Add at least one valid item with description and quantity.');

    setSaving(true);
    try {
      const payload = {
        vendor_id: vendorId,
        supplier_invoice_no: supplierInvoiceNo.trim() || null,
        invoice_date: invoiceDate,
        receipt_date: receiptDate || null,
        entry_mode: entryMode,
        freight_charges: parseFloat(freightCharges || 0),
        notes: notes.trim() || null,
        attachment_name: attachment?.name || null,
        attachment_mime: attachment?.mime || null,
        attachment_data: attachment?.dataUrl || null,
        items: validRows.map((r) => ({
          product_id: r.product_id || null,
          raw_description: r.raw_description.trim(),
          pack_size: r.pack_size || null,
          qty: parseFloat(r.qty),
          unit: r.unit || 'PACKET',
          unit_price: parseFloat(r.unit_price || 0),
          discount: parseFloat(r.discount || 0),
          tax_rate: parseFloat(r.tax_rate || 0),
          override_reason: r.override_reason?.trim() || null,
        })),
      };
      const res = await api.post('/purchases', payload);
      if (submitImmediately && res.data?.id) {
        await api.post(`/purchases/${res.data.id}/submit`);
      }
      if (onSaved) onSaved(res.data);
      onClose();
    } catch (err) {
      setError(err?.response?.data?.detail || 'Failed to save purchase bill.');
    } finally {
      setSaving(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-sm p-2 sm:p-4 overflow-y-auto">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-2xl w-full max-w-4xl max-h-[94vh] flex flex-col overflow-hidden text-slate-900 dark:text-slate-100">
        {/* Header */}
        <div className="px-4 sm:px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between bg-slate-50 dark:bg-slate-950/60">
          <div>
            <h2 className="text-lg font-extrabold flex items-center gap-2">
              <FileText className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
              New Purchase Bill Entry
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Vyapar-style procurement • Stock remains isolated until separately approved
            </p>
          </div>
          <button onClick={onClose} className="p-2 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-800">
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Mode Switcher */}
        <div className="px-4 sm:px-6 py-2.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap gap-2 bg-white dark:bg-slate-900">
          {[
            { id: 'DOCUMENT', label: 'Upload Bill (PDF / Photo)', icon: Upload },
            { id: 'STRUCTURED', label: 'Structured Tax Bill', icon: FileText },
            { id: 'QUICK', label: 'Quick / Rough Entry', icon: Zap },
          ].map((m) => {
            const Icon = m.icon;
            const active = entryMode === m.id;
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => setEntryMode(m.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition ${
                  active
                    ? 'bg-emerald-600 text-white shadow-sm'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {m.label}
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="p-4 sm:p-6 overflow-y-auto space-y-4 flex-1">
          {error && (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs font-semibold flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              {error}
            </div>
          )}

          {/* Upload Bill Dropzone */}
          <div className="p-3.5 rounded-xl border-2 border-dashed border-emerald-300 dark:border-emerald-700/70 bg-emerald-50/50 dark:bg-emerald-950/20 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="p-2.5 rounded-xl bg-emerald-100 dark:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300">
                {parsing ? <Loader2 className="w-5 h-5 animate-spin" /> : <Camera className="w-5 h-5" />}
              </div>
              <div>
                <div className="text-xs font-bold">
                  {attachment ? `Attached: ${attachment.name}` : 'Upload / Snap Supplier Bill (PDF, JPG, PNG, CSV)'}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  Auto-extracts bill items & matches your RAIS SKU catalogue (100% free local parser)
                </div>
              </div>
            </div>
            <label className="cursor-pointer inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-sm">
              <Upload className="w-3.5 h-3.5" />
              {parsing ? 'Parsing...' : attachment ? 'Change Bill' : 'Choose / Camera'}
              <input
                type="file"
                accept=".pdf,.png,.jpg,.jpeg,.csv,.txt"
                capture="environment"
                onChange={handleFileUpload}
                className="hidden"
                disabled={parsing}
              />
            </label>
          </div>

          {parseBanner && (
            <div className="p-2.5 rounded-lg bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800 text-sky-800 dark:text-sky-200 text-xs flex items-center gap-2">
              <Sparkles className="w-4 h-4 shrink-0" />
              {parseBanner}
            </div>
          )}

          {attachment?.mime?.startsWith('image/') && (
            <div className="p-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 flex items-center gap-3">
              <img src={attachment.dataUrl} alt="Supplier bill preview" className="h-20 w-20 object-cover rounded-lg border border-slate-300 dark:border-slate-700" />
              <div className="text-xs text-slate-600 dark:text-slate-300">
                <div className="font-bold">Compressed Bill Photo Ready</div>
                <div className="text-[11px] text-slate-500">Will be attached securely to this purchase voucher.</div>
              </div>
            </div>
          )}

          {/* Header Fields */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">Vendor / Supplier *</label>
              <select
                value={vendorId}
                onChange={(e) => setVendorId(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-sm font-medium"
              >
                <option value="">Select vendor...</option>
                {vendors.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.business_name} ({v.party_type})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                {entryMode === 'QUICK' ? 'Slip / Ref No. (Optional)' : 'Supplier Invoice No.'}
              </label>
              <input
                value={supplierInvoiceNo}
                onChange={(e) => setSupplierInvoiceNo(e.target.value)}
                placeholder="e.g. JUB-2026-884"
                className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-sm"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">Bill Date *</label>
              <input
                type="date"
                value={invoiceDate}
                onChange={(e) => setInvoiceDate(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-sm"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">Freight / Delivery (₹)</label>
              <input
                type="number"
                step="0.01"
                value={freightCharges}
                onChange={(e) => setFreightCharges(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-sm"
              />
            </div>
          </div>

          {/* Multi-Row Items */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-extrabold uppercase tracking-wider text-slate-600 dark:text-slate-400">
                Line Items ({rows.length})
              </span>
              <button
                type="button"
                onClick={() => setRows((p) => [...p, EMPTY_ROW()])}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-bold"
              >
                <Plus className="w-3.5 h-3.5" /> Add Row
              </button>
            </div>

            {rows.map((r, idx) => {
              const intel = r.product_id ? priceCache[r.product_id] : null;
              const enteredRate = parseFloat(r.unit_price || 0);
              const prevRate = intel?.latest_rate;
              const isHike = Boolean(prevRate && enteredRate > prevRate);
              const hikePct = isHike ? (((enteredRate - prevRate) / prevRate) * 100).toFixed(1) : null;

              return (
                <div key={idx} className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-2">
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
                    <div className="sm:col-span-3">
                      <label className="block text-[10px] font-bold text-slate-500 mb-0.5">Map RAIS SKU (Optional)</label>
                      <select
                        value={r.product_id}
                        onChange={(e) => updateRow(idx, 'product_id', e.target.value)}
                        className="w-full px-2 py-1.5 rounded bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-xs"
                      >
                        <option value="">-- Raw Item --</option>
                        {products.map((p) => (
                          <option key={p.id} value={p.id}>{p.name}</option>
                        ))}
                      </select>
                    </div>
                    <div className="sm:col-span-3">
                      <label className="block text-[10px] font-bold text-slate-500 mb-0.5">Bill Item Name *</label>
                      <input
                        value={r.raw_description}
                        onChange={(e) => updateRow(idx, 'raw_description', e.target.value)}
                        placeholder="e.g. Mozzarella 2kg"
                        className="w-full px-2 py-1.5 rounded bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-xs"
                      />
                    </div>
                    <div className="sm:col-span-1">
                      <label className="block text-[10px] font-bold text-slate-500 mb-0.5">Qty *</label>
                      <input
                        type="number"
                        step="0.01"
                        value={r.qty}
                        onChange={(e) => updateRow(idx, 'qty', e.target.value)}
                        className="w-full px-2 py-1.5 rounded bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-xs"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-[10px] font-bold text-slate-500 mb-0.5">Rate (₹) *</label>
                      <input
                        type="number"
                        step="0.01"
                        value={r.unit_price}
                        onChange={(e) => updateRow(idx, 'unit_price', e.target.value)}
                        placeholder="0.00"
                        className="w-full px-2 py-1.5 rounded bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-xs font-bold"
                      />
                    </div>
                    {entryMode !== 'QUICK' && (
                      <div className="sm:col-span-1">
                        <label className="block text-[10px] font-bold text-slate-500 mb-0.5">GST %</label>
                        <input
                          type="number"
                          step="0.5"
                          value={r.tax_rate}
                          onChange={(e) => updateRow(idx, 'tax_rate', e.target.value)}
                          className="w-full px-2 py-1.5 rounded bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-xs"
                        />
                      </div>
                    )}
                    <div className={`${entryMode === 'QUICK' ? 'sm:col-span-2' : 'sm:col-span-1'} text-right`}>
                      <div className="text-[10px] font-bold text-slate-500">Line Total</div>
                      <div className="text-xs font-extrabold text-emerald-600 dark:text-emerald-400">
                        ₹{computed.lineTotals[idx].toFixed(2)}
                      </div>
                    </div>
                    <div className="sm:col-span-1 flex justify-end">
                      {rows.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setRows((p) => p.filter((_, i) => i !== idx))}
                          className="p-1.5 rounded text-rose-500 hover:bg-rose-100 dark:hover:bg-rose-950"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>

                  {intel?.latest_rate != null && (
                    <div className={`text-[11px] px-2.5 py-1 rounded-lg flex flex-wrap items-center justify-between gap-2 ${
                      isHike
                        ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                        : 'bg-emerald-100 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300'
                    }`}>
                      <span>
                        {isHike
                          ? `⚠️ Price Hike: Last ₹${prevRate} → ₹${enteredRate} (+${hikePct}%)`
                          : `✓ Historical Rate: Last ₹${prevRate} • Min ₹${intel.lowest_rate} • Max ₹${intel.highest_rate}`}
                      </span>
                      {isHike && (
                        <input
                          value={r.override_reason}
                          onChange={(e) => updateRow(idx, 'override_reason', e.target.value)}
                          placeholder="Reason for higher rate..."
                          className="px-2 py-0.5 rounded bg-white dark:bg-slate-900 border border-amber-400 text-[11px] min-w-[180px]"
                        />
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Notes & Summary */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
            <div>
              <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">Remarks / Delivery Notes</label>
              <textarea
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="e.g. Cold-chain carton received in good condition..."
                className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-xs"
              />
            </div>
            <div className="p-3 rounded-xl bg-slate-100 dark:bg-slate-800/80 space-y-1 text-xs">
              <div className="flex justify-between"><span>Subtotal:</span><span>₹{computed.subtotal.toFixed(2)}</span></div>
              <div className="flex justify-between"><span>GST / Tax:</span><span>₹{computed.taxTotal.toFixed(2)}</span></div>
              <div className="flex justify-between"><span>Freight:</span><span>₹{computed.freight.toFixed(2)}</span></div>
              <div className="flex justify-between text-sm font-black text-emerald-700 dark:text-emerald-400 pt-1 border-t border-slate-300 dark:border-slate-700">
                <span>GRAND TOTAL:</span>
                <span>₹{computed.grandTotal.toFixed(2)}</span>
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-4 sm:px-6 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl text-xs font-bold bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => handleSave(false)}
            className="px-4 py-2 rounded-xl text-xs font-bold bg-slate-800 dark:bg-slate-700 text-white hover:bg-slate-700 disabled:opacity-50"
          >
            Save Draft
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => handleSave(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm disabled:opacity-50"
          >
            <CheckCircle2 className="w-4 h-4" />
            {saving ? 'Saving...' : 'Save & Submit for Approval'}
          </button>
        </div>
      </div>
    </div>
  );
};
