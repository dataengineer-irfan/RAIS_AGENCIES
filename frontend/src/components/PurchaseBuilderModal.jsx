import React, { useState, useEffect, useMemo } from 'react';
import {
  X, Upload, FileText, Zap, Plus, Trash2, AlertTriangle, CheckCircle2,
  Camera, Loader2, Sparkles, IndianRupee
} from 'lucide-react';
import api, { clearApiCache } from '../services/api';
import { emitDataUpdated } from '../utils/eventBus';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock';

const inferPackFactor = (prod, rawDesc, targetUnit) => {
  const hay = `${prod?.packaging_unit || ''} ${prod?.name || ''} ${rawDesc || ''}`;
  const u = String(targetUnit || '').toUpperCase();
  if (u === 'KG') {
    const kgMatch = hay.match(/(\d+(?:\.\d+)?)\s*(?:kg|kgs|kilogram)\b/i);
    if (kgMatch) return kgMatch[1];
    const gMatch = hay.match(/(\d+(?:\.\d+)?)\s*(?:g|gm|gms|gram|grams)\b/i);
    if (gMatch) return String(parseFloat((parseFloat(gMatch[1]) / 1000).toFixed(3)));
    return '1';
  }
  if (u === 'NOS') {
    const nosMatch = hay.match(/(\d+(?:\.\d+)?)\s*(?:nos|pcs|pieces|pc)\b/i);
    if (nosMatch) return nosMatch[1];
    return '1';
  }
  return '1';
};

const EMPTY_ROW = () => ({
  product_id: '',
  raw_description: '',
  pack_size: '',
  qty: '1',
  units_per_pack: '1',
  pack_divisor: '1',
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
  purchaseToEdit = null,
  isAdmin = false,
  onSaved,
}) => {
  useBodyScrollLock(isOpen);

  const isEditMode = Boolean(purchaseToEdit?.id);
  const [entryMode, setEntryMode] = useState('DOCUMENT');
  const [vendorId, setVendorId] = useState(initialVendorId || '');
  const [supplierInvoiceNo, setSupplierInvoiceNo] = useState('');
  const [invoiceDate, setInvoiceDate] = useState(new Date().toISOString().slice(0, 10));
  const [receiptDate, setReceiptDate] = useState(new Date().toISOString().slice(0, 10));
  const [freightCharges, setFreightCharges] = useState('0');
  const [notes, setNotes] = useState('');
  const [rows, setRows] = useState([EMPTY_ROW()]);
  const [attachment, setAttachment] = useState(null); // { name, mime, dataUrl }
  const [keepExistingAttachment, setKeepExistingAttachment] = useState(true);
  const [syncStock, setSyncStock] = useState(true);
  const [updateCost, setUpdateCost] = useState(true);
  const [rememberAliases, setRememberAliases] = useState(true);
  const [parsing, setParsing] = useState(false);
  const [parseBanner, setParseBanner] = useState('');
  const [priceCache, setPriceCache] = useState({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (isOpen) {
      if (purchaseToEdit) {
        setEntryMode(purchaseToEdit.entry_mode || 'STRUCTURED');
        setVendorId(purchaseToEdit.vendor_id || initialVendorId || vendors[0]?.id || '');
        setSupplierInvoiceNo(purchaseToEdit.supplier_invoice_no || '');
        setInvoiceDate(String(purchaseToEdit.invoice_date || '').slice(0, 10) || new Date().toISOString().slice(0, 10));
        setReceiptDate(String(purchaseToEdit.receipt_date || '').slice(0, 10) || new Date().toISOString().slice(0, 10));
        setFreightCharges(String(purchaseToEdit.freight_charges ?? '0'));
        setNotes(purchaseToEdit.notes || '');
        setSyncStock(purchaseToEdit.status === 'APPROVED' ? Boolean(purchaseToEdit.stock_synced) : true);
        setUpdateCost(true);
        setRememberAliases(true);
        setKeepExistingAttachment(Boolean(purchaseToEdit.has_attachment));
        setAttachment(
          purchaseToEdit.has_attachment
            ? { name: purchaseToEdit.attachment_name || 'Attached Bill', mime: '', dataUrl: null, existing: true }
            : null
        );
        const mappedRows = (purchaseToEdit.items || []).map((it) => {
          if (it.product_id) fetchProductIntel(it.product_id);
          return {
            product_id: it.product_id || '',
            raw_description: it.raw_description || '',
            pack_size: it.pack_size || '',
            qty: String(it.qty ?? '1'),
            units_per_pack: String(it.units_per_pack ?? '1'),
            pack_divisor: String(it.pack_divisor ?? '1'),
            unit: it.unit || 'PACKET',
            unit_price: String(it.unit_price ?? '0'),
            discount: String(it.discount ?? '0'),
            tax_rate: String(it.tax_rate ?? '0'),
            override_reason: it.override_reason || '',
          };
        });
        setRows(mappedRows.length > 0 ? mappedRows : [EMPTY_ROW()]);
      } else {
        setEntryMode('DOCUMENT');
        setVendorId(initialVendorId || vendors[0]?.id || '');
        setSupplierInvoiceNo('');
        setInvoiceDate(new Date().toISOString().slice(0, 10));
        setReceiptDate(new Date().toISOString().slice(0, 10));
        setFreightCharges('0');
        setNotes('');
        setRows([EMPTY_ROW()]);
        setAttachment(null);
        setKeepExistingAttachment(false);
        setSyncStock(true);
        setUpdateCost(true);
        setRememberAliases(true);
      }
      setParseBanner('');
      setError('');
    }
  }, [isOpen, initialVendorId, purchaseToEdit]);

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
        setKeepExistingAttachment(false);
      } else {
        setAttachment(null);
        setKeepExistingAttachment(false);
        setParseBanner('Bill parsed, but file was too large to store (>450 KB). Save an image under 450 KB or compressed photo.');
      }

      // 2. Call existing free local invoice parser (passing vendor_id for ProductAlias matching)
      const fd = new FormData();
      fd.append('file', file);
      const parserUrl = vendorId
        ? `/inventory/parse-supplier-invoice?vendor_id=${encodeURIComponent(vendorId)}`
        : '/inventory/parse-supplier-invoice';
      const res = await api.post(parserUrl, fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      const parsed = res.data || {};
      if (parsed.invoice_number) setSupplierInvoiceNo(parsed.invoice_number);
      if (parsed.invoice_date) setInvoiceDate(parsed.invoice_date);

      if (parsed.supplier_name && vendors.length > 0 && !vendorId) {
        const sLower = parsed.supplier_name.toLowerCase();
        const matchV = vendors.find((v) =>
          v.business_name.toLowerCase().includes(sLower) || sLower.includes(v.business_name.toLowerCase())
        );
        if (matchV) setVendorId(matchV.id);
      }

      if (Array.isArray(parsed.items) && parsed.items.length > 0) {
        const mapped = parsed.items.map((it) => {
          const pId = it.product_id || it.matched_product_id || '';
          const matchedProd = pId ? products.find((p) => String(p.id) === String(pId)) : null;
          const billUnit = String(it.unit || 'PACKET').toUpperCase();
          if (pId) fetchProductIntel(pId);
          return {
            product_id: pId,
            raw_description: it.supplier_item || it.product_name || 'Item',
            pack_size: it.unit_description || '',
            qty: String(it.packets || it.invoiced_qty || it.quantity || 1),
            units_per_pack: String(it.units_per_pack || 1),
            pack_divisor: String(
              it.pack_divisor ||
              (billUnit === 'KG' || billUnit === 'NOS'
                ? inferPackFactor(matchedProd, it.supplier_item || it.product_name, billUnit)
                : 1)
            ),
            unit: billUnit,
            unit_price: String(it.purchase_cost || it.cost_per_packet || it.unit_price || it.rate || 0),
            discount: '0',
            tax_rate: String(it.tax_rate ?? '0'),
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
          const prod = products.find((p) => String(p.id) === String(val));
          if (prod && !next.raw_description) next.raw_description = prod.name;
          const curUnit = String(next.unit || 'PACKET').toUpperCase();
          if (curUnit === 'KG' || curUnit === 'NOS') {
            next.pack_divisor = inferPackFactor(prod, next.raw_description, curUnit);
          } else if (prod?.unit && !row.unit) {
            next.unit = prod.unit;
          }
          fetchProductIntel(val);
        } else if (field === 'unit') {
          const u = String(val || 'PACKET').toUpperCase();
          next.unit = u;
          const prod = next.product_id ? products.find((p) => String(p.id) === String(next.product_id)) : null;
          if (u === 'KG' || u === 'NOS') {
            next.pack_divisor = inferPackFactor(prod, next.raw_description, u);
            next.units_per_pack = '1';
          } else if (u === 'CASE' || u === 'BOX') {
            next.pack_divisor = '1';
          } else {
            next.pack_divisor = '1';
            next.units_per_pack = '1';
          }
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

  const handleSave = async (mode = 'draft') => {
    setError('');
    if (!vendorId) return setError('Please select a vendor / supplier.');
    const validRows = rows.filter((r) => r.raw_description.trim() && parseFloat(r.qty) > 0);
    if (validRows.length === 0) return setError('Add at least one valid item with description and quantity.');

    setSaving(true);
    try {
      const approveNow = mode === 'approve' && isAdmin;
      const submitNow = mode === 'submit';
      const baseItems = validRows.map((r) => {
        const billUnit = String(r.unit || 'PACKET').toUpperCase();
        return {
          product_id: r.product_id || null,
          raw_description: r.raw_description.trim(),
          pack_size: r.pack_size || null,
          qty: parseFloat(r.qty),
          units_per_pack: (billUnit === 'CASE' || billUnit === 'BOX') ? Math.max(0.01, parseFloat(r.units_per_pack || 1) || 1) : 1,
          pack_divisor: (billUnit === 'KG' || billUnit === 'NOS') ? Math.max(0.01, parseFloat(r.pack_divisor || 1) || 1) : 1,
          unit: billUnit,
          unit_price: parseFloat(r.unit_price || 0),
          discount: parseFloat(r.discount || 0),
          tax_rate: parseFloat(r.tax_rate || 0),
          override_reason: r.override_reason?.trim() || null,
        };
      });

      let res;
      if (isEditMode) {
        res = await api.put(`/purchases/${purchaseToEdit.id}`, {
          vendor_id: vendorId,
          supplier_invoice_no: supplierInvoiceNo.trim() || null,
          invoice_date: invoiceDate,
          receipt_date: receiptDate || null,
          entry_mode: entryMode,
          freight_charges: parseFloat(freightCharges || 0),
          notes: notes.trim() || null,
          attachment_name: attachment?.existing ? purchaseToEdit.attachment_name : (attachment?.name || null),
          attachment_mime: attachment?.existing ? purchaseToEdit.attachment_mime : (attachment?.mime || null),
          attachment_data: attachment?.existing ? null : (attachment?.dataUrl || null),
          keep_existing_attachment: keepExistingAttachment,
          sync_stock: purchaseToEdit.status === 'APPROVED' ? syncStock : undefined,
          update_cost: updateCost,
          remember_aliases: rememberAliases,
          items: baseItems,
        });
      } else {
        res = await api.post('/purchases', {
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
          auto_approve: approveNow,
          sync_stock: approveNow ? syncStock : false,
          update_cost: updateCost,
          remember_aliases: rememberAliases,
          items: baseItems,
        });
        if (submitNow && res.data?.id) {
          await api.post(`/purchases/${res.data.id}/submit`);
        }
      }

      clearApiCache();
      emitDataUpdated('purchase-saved', { purchase: res.data });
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
              {isEditMode ? `Edit Purchase Bill ${purchaseToEdit.purchase_number}` : 'New Purchase Bill Entry'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Preview stock impact, case-to-packet conversion, cost & margin before saving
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
              const matchedProd = r.product_id ? products.find((p) => String(p.id) === String(r.product_id)) : null;
              const billUnit = String(r.unit || 'PACKET').toUpperCase();
              const isDivisorMode = billUnit === 'KG' || billUnit === 'NOS';
              const isCaseMode = billUnit === 'CASE' || billUnit === 'BOX';
              const up = isCaseMode ? Math.max(0.01, parseFloat(r.units_per_pack || 1) || 1) : 1;
              const div = isDivisorMode ? Math.max(0.01, parseFloat(r.pack_divisor || 1) || 1) : 1;
              const qtyNum = Math.max(0, parseFloat(r.qty || 0));
              const addStockUnits = parseFloat((isDivisorMode ? (qtyNum / div) : (qtyNum * up)).toFixed(2));
              const enteredRate = parseFloat(r.unit_price || 0);
              const effUnitCost = addStockUnits > 0 ? (computed.lineTotals[idx] / addStockUnits) : (isDivisorMode ? enteredRate * div : enteredRate / up);
              const prevRate = intel?.latest_rate;
              const isHike = Boolean(prevRate && effUnitCost > prevRate);
              const hikePct = isHike ? (((effUnitCost - prevRate) / prevRate) * 100).toFixed(1) : null;
              const currStock = matchedProd ? parseFloat(matchedProd.current_stock ?? 0) : null;
              const sellPrice = matchedProd ? parseFloat(matchedProd.base_price ?? 0) : null;
              const estMarginPct = sellPrice > 0 && effUnitCost > 0 ? (((sellPrice - effUnitCost) / sellPrice) * 100).toFixed(1) : null;

              return (
                <div key={idx} className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-2">
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
                    <div className="sm:col-span-3">
                      <label className="block text-[10px] font-bold text-slate-500 mb-0.5">Map RAIS SKU (For Stock & Cost)</label>
                      <select
                        value={r.product_id}
                        onChange={(e) => updateRow(idx, 'product_id', e.target.value)}
                        className="w-full px-2 py-1.5 rounded bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-xs"
                      >
                        <option value="">-- Raw Item --</option>
                        {products.map((p) => (
                          <option key={p.id} value={p.id}>{p.name} (Stock: {p.current_stock ?? 0})</option>
                        ))}
                      </select>
                    </div>
                    <div className="sm:col-span-2">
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
                    <div className="sm:col-span-1">
                      <label className="block text-[10px] font-bold text-slate-500 mb-0.5" title="Unit billed on supplier invoice">Bill Unit</label>
                      <select
                        value={billUnit}
                        onChange={(e) => updateRow(idx, 'unit', e.target.value)}
                        className="w-full px-1.5 py-1.5 rounded bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-xs font-semibold"
                      >
                        <option value="PACKET">PACKET</option>
                        <option value="KG">KG</option>
                        <option value="CASE">CASE</option>
                        <option value="NOS">NOS</option>
                      </select>
                    </div>
                    <div className="sm:col-span-1">
                      <label
                        className="block text-[10px] font-bold text-slate-500 mb-0.5 truncate"
                        title={
                          billUnit === 'KG'
                            ? 'Weight per packet in KG (e.g. 2.5 for 2.5kg packet)'
                            : billUnit === 'NOS'
                              ? 'Pieces per packet (e.g. 100 nos)'
                              : isCaseMode
                                ? 'Packets per Case/Box'
                                : '1:1 Packet'
                        }
                      >
                        {billUnit === 'KG' ? 'Kg / Pkt' : billUnit === 'NOS' ? 'Pcs / Pkt' : isCaseMode ? 'Pkts / Case' : 'Pack 1:1'}
                      </label>
                      {isDivisorMode ? (
                        <input
                          type="number"
                          step="0.01"
                          min="0.01"
                          value={r.pack_divisor}
                          onChange={(e) => updateRow(idx, 'pack_divisor', e.target.value)}
                          className="w-full px-2 py-1.5 rounded bg-white dark:bg-slate-900 border border-sky-400 dark:border-sky-600 text-xs font-semibold"
                        />
                      ) : isCaseMode ? (
                        <input
                          type="number"
                          step="1"
                          min="1"
                          value={r.units_per_pack}
                          onChange={(e) => updateRow(idx, 'units_per_pack', e.target.value)}
                          className="w-full px-2 py-1.5 rounded bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-xs font-semibold"
                        />
                      ) : (
                        <input
                          type="text"
                          disabled
                          value="1 : 1"
                          className="w-full px-2 py-1.5 rounded bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-400 text-center"
                        />
                      )}
                    </div>
                    <div className="sm:col-span-1">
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
                    <div className="sm:col-span-1">
                      <label className="block text-[10px] font-bold text-slate-500 mb-0.5">GST %</label>
                      <input
                        type="number"
                        step="0.5"
                        min="0"
                        value={r.tax_rate}
                        onChange={(e) => updateRow(idx, 'tax_rate', e.target.value)}
                        placeholder="0"
                        className="w-full px-2 py-1.5 rounded bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-xs"
                      />
                    </div>
                    <div className="sm:col-span-1 text-right">
                      <div className="text-[10px] font-bold text-slate-500">Total</div>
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

                  {/* Pre-Save Stock & Margin Live Preview Strip */}
                  {matchedProd && (
                    <div className="text-[11px] px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-700/70 flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-sky-700 dark:text-sky-300">
                        Stock Preview: {currStock} ➜ <strong>{(currStock + addStockUnits).toFixed(2).replace(/\.00$/, '')}</strong> (+{addStockUnits} {matchedProd.packaging_unit || 'pkts'})
                        {isDivisorMode && div > 0 && (
                          <span className="ml-1.5 text-[10px] font-bold text-slate-500 dark:text-slate-400">
                            • {qtyNum} {billUnit.toLowerCase()} ÷ {div} = {addStockUnits} pkts
                          </span>
                        )}
                        {isCaseMode && up > 1 && (
                          <span className="ml-1.5 text-[10px] font-bold text-slate-500 dark:text-slate-400">
                            • {qtyNum} cases × {up} = {addStockUnits} pkts
                          </span>
                        )}
                      </span>
                      <span className="font-semibold text-slate-600 dark:text-slate-300">
                        Landed/Unit: <strong>₹{effUnitCost.toFixed(2)}</strong>
                        {sellPrice > 0 && (
                          <span className={`ml-2 font-bold ${parseFloat(estMarginPct || 0) >= 10 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                            • Sell ₹{sellPrice.toFixed(0)} (Margin {estMarginPct}%)
                          </span>
                        )}
                      </span>
                    </div>
                  )}

                  {intel?.latest_rate != null && (
                    <div className={`text-[11px] px-2.5 py-1 rounded-lg flex flex-wrap items-center justify-between gap-2 ${
                      isHike
                        ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                        : 'bg-emerald-100 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300'
                    }`}>
                      <span>
                        {isHike
                          ? `⚠️ Price Hike: Last ₹${prevRate} → ₹${effUnitCost.toFixed(2)} (+${hikePct}%)`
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

          {/* Inventory & Cost Sync Controls */}
          {isAdmin && (
            <div className="p-3 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/25 border border-emerald-200 dark:border-emerald-800/60 flex flex-wrap gap-4 text-xs">
              <label className="inline-flex items-center gap-2 font-bold text-emerald-800 dark:text-emerald-300 cursor-pointer">
                <input type="checkbox" checked={syncStock} onChange={(e) => setSyncStock(e.target.checked)} className="rounded accent-emerald-600" />
                <span>Add Qty to Depot Inventory Stock (Real Stock Sync)</span>
              </label>
              <label className="inline-flex items-center gap-2 font-semibold text-slate-700 dark:text-slate-300 cursor-pointer">
                <input type="checkbox" checked={updateCost} onChange={(e) => setUpdateCost(e.target.checked)} className="rounded accent-emerald-600" />
                <span>Update Catalogue Cost (purchase_cost)</span>
              </label>
              <label className="inline-flex items-center gap-2 font-semibold text-slate-700 dark:text-slate-300 cursor-pointer">
                <input type="checkbox" checked={rememberAliases} onChange={(e) => setRememberAliases(e.target.checked)} className="rounded accent-emerald-600" />
                <span>Remember Vendor Item Names</span>
              </label>
            </div>
          )}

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
          {isEditMode ? (
            <button
              type="button"
              disabled={saving}
              onClick={() => handleSave('edit')}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm disabled:opacity-50"
            >
              <CheckCircle2 className="w-4 h-4" />
              {saving ? 'Updating...' : 'Save Changes & Sync'}
            </button>
          ) : (
            <>
              <button
                type="button"
                disabled={saving}
                onClick={() => handleSave('draft')}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-slate-800 dark:bg-slate-700 text-white hover:bg-slate-700 disabled:opacity-50"
              >
                Save Draft
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => handleSave('submit')}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-sky-600 hover:bg-sky-700 text-white shadow-sm disabled:opacity-50"
              >
                {saving ? 'Saving...' : 'Save & Submit'}
              </button>
              {isAdmin && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => handleSave('approve')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm disabled:opacity-50"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  {saving ? 'Processing...' : (syncStock ? 'Approve & Add to Stock' : 'Save & Approve')}
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
