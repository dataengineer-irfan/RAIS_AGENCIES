import React, { useState, useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
  X, Upload, FileText, Zap, Plus, Trash2, AlertTriangle, CheckCircle2,
  Camera, Loader2, Search, Sparkles, ChevronDown, Package, TrendingUp, PackagePlus
} from 'lucide-react';
import api, { catalogueApi, clearApiCache } from '../services/api';
import { emitDataUpdated } from '../utils/eventBus';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock';

const inferPackFactor = (prod, rawDesc, targetUnit) => {
  const hay = `${prod?.packaging_unit || ''} ${prod?.name || ''} ${rawDesc || ''}`;
  const u = String(targetUnit || '').toUpperCase();
  if (u === 'KG' || u === 'HALF_KG' || u === '0.5 KG') {
    if (/(?:^|\s)(?:1\/2|half)\s*(?:kg|kgs|kilo)\b/i.test(hay)) return '0.5';
    const kgMatch = hay.match(/(\d+(?:\.\d+)?)\s*(?:kg|kgs|kilogram|kilo)\b/i);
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

const KG_WEIGHT_PRESETS = [
  { label: '250g', val: '0.25' },
  { label: '½ kg', val: '0.5' },
  { label: '1 kg', val: '1' },
  { label: '1.5 kg', val: '1.5' },
  { label: '2 kg', val: '2' },
  { label: '2.5 kg', val: '2.5' },
  { label: '5 kg', val: '5' },
];

const PACK_UNIT_PRESETS = ['1 PACKET', '250G PACKET', '500G PACKET', '1 KG PACKET', '2.5 KG PACKET', '100 NOS'];

const suggestSkuCode = (name) => {
  const words = String(name || 'ITEM')
    .toUpperCase()
    .replace(/[^A-Z0-9\s]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const p1 = (words[0] || 'ITM').slice(0, 3);
  const p2 = (words[1] || 'GEN').slice(0, 3);
  const num = String(Math.floor(100 + Math.random() * 899));
  return `RAIS-${p1}${p2 ? '-' + p2 : ''}-${num}`;
};

const scoreProductMatch = (query, product) => {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return 0;
  const pName = String(product?.name || '').toLowerCase();
  const pSku = String(product?.sku || '').toLowerCase();
  const haystack = `${pName} ${pSku}`;
  if (pName === q || pSku === q) return 1000;
  if (pName.startsWith(q) || pSku.startsWith(q)) return 500;
  if (haystack.includes(q)) return 300;
  const tokens = q.split(/[\s/\-_(),.]+/).filter((t) => t.length >= 2);
  if (tokens.length === 0) return 0;
  let hits = 0;
  for (const tk of tokens) {
    if (haystack.includes(tk)) hits += 1;
  }
  if (hits === 0) return 0;
  return Math.round((hits / tokens.length) * 200) + hits * 10;
};

const SkuSearchPicker = ({ value, products, rawDescription, onSelect, onRequestCreateSku }) => {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [menuPos, setMenuPos] = useState(null);
  const triggerRef = useRef(null);
  const menuRef = useRef(null);

  const selectedProduct = useMemo(
    () => products.find((p) => String(p.id) === String(value)) || null,
    [products, value]
  );

  const updateMenuPosition = () => {
    if (!triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom;
    const menuMaxH = 310;
    const openUp = spaceBelow < 240 && rect.top > spaceBelow;
    const width = Math.min(window.innerWidth - 24, Math.max(rect.width, 360));
    const left = Math.max(12, Math.min(rect.left, window.innerWidth - width - 12));
    setMenuPos({
      left,
      width,
      top: openUp ? undefined : rect.bottom + 4,
      bottom: openUp ? window.innerHeight - rect.top + 4 : undefined,
      maxHeight: Math.min(menuMaxH, Math.max(180, (openUp ? rect.top : spaceBelow) - 16)),
    });
  };

  useEffect(() => {
    if (!open) return;
    updateMenuPosition();
    const handleOutside = (e) => {
      if (
        triggerRef.current &&
        !triggerRef.current.contains(e.target) &&
        menuRef.current &&
        !menuRef.current.contains(e.target)
      ) {
        setOpen(false);
      }
    };
    const handleKey = (e) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const handleScrollOrResize = () => updateMenuPosition();

    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    window.addEventListener('scroll', handleScrollOrResize, true);
    window.addEventListener('resize', handleScrollOrResize);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
      window.removeEventListener('scroll', handleScrollOrResize, true);
      window.removeEventListener('resize', handleScrollOrResize);
    };
  }, [open]);

  const filteredProducts = useMemo(() => {
    const q = search.trim();
    if (!q) {
      const hint = String(rawDescription || '').trim();
      if (hint.length >= 2) {
        return [...products]
          .map((p) => ({ p, s: scoreProductMatch(hint, p) }))
          .sort((a, b) => b.s - a.s)
          .slice(0, 30)
          .map((x) => x.p);
      }
      return products.slice(0, 30);
    }
    return products
      .map((p) => ({ p, s: scoreProductMatch(q, p) }))
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s)
      .slice(0, 30)
      .map((x) => x.p);
  }, [products, search, rawDescription]);

  const autoSuggestion = useMemo(() => {
    if (selectedProduct) return null;
    const desc = String(rawDescription || '').trim();
    if (desc.length < 3) return null;
    let best = null;
    let bestScore = 0;
    for (const p of products) {
      const s = scoreProductMatch(desc, p);
      if (s > bestScore) {
        bestScore = s;
        best = p;
      }
    }
    return bestScore >= 110 ? best : null;
  }, [selectedProduct, rawDescription, products]);

  return (
    <div ref={triggerRef} className="relative">
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => {
            setSearch('');
            setOpen((o) => !o);
          }}
          className={`w-full h-9 flex items-center justify-between gap-2 px-3 rounded-lg border text-left text-xs transition ${
            selectedProduct
              ? 'bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-400/80 dark:border-emerald-700 font-semibold text-slate-900 dark:text-slate-100'
              : 'bg-amber-50/60 dark:bg-amber-950/20 border-amber-300 dark:border-amber-700 text-slate-600 dark:text-slate-300'
          }`}
        >
          <span className="flex items-center gap-2 min-w-0">
            <Search className="w-3.5 h-3.5 shrink-0 text-slate-400" />
            <span className="truncate">
              {selectedProduct
                ? `${selectedProduct.name} (Stock: ${selectedProduct.current_stock ?? 0})`
                : 'Search & Map RAIS SKU...'}
            </span>
          </span>
          <ChevronDown className="w-3.5 h-3.5 shrink-0 text-slate-400" />
        </button>
        {selectedProduct ? (
          <button
            type="button"
            onClick={() => onSelect('')}
            title="Clear SKU mapping (-- Raw Item --)"
            className="h-9 w-9 flex items-center justify-center rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-rose-100 dark:hover:bg-rose-950 text-slate-400 hover:text-rose-600 border border-slate-200 dark:border-slate-700 shrink-0 transition"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        ) : (
          <button
            type="button"
            onClick={() => onRequestCreateSku(rawDescription || '')}
            title="Create a brand new SKU in RAIS catalogue"
            className="h-9 px-2.5 inline-flex items-center gap-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 hover:bg-emerald-100 dark:hover:bg-emerald-900 text-emerald-700 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-700 text-[11px] font-bold whitespace-nowrap shrink-0 transition"
          >
            <PackagePlus className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">New SKU</span>
          </button>
        )}
      </div>

      {autoSuggestion && !open && (
        <button
          type="button"
          onClick={() => onSelect(autoSuggestion.id)}
          className="mt-1.5 inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-100 dark:bg-emerald-950/60 hover:bg-emerald-200 dark:hover:bg-emerald-900 text-[10.5px] font-bold text-emerald-800 dark:text-emerald-300 transition"
        >
          <Sparkles className="w-3 h-3 shrink-0" />
          <span>Link: {autoSuggestion.name} (Stock {autoSuggestion.current_stock ?? 0})</span>
        </button>
      )}

      {open && menuPos && createPortal(
        <div
          ref={menuRef}
          style={{
            position: 'fixed',
            left: `${menuPos.left}px`,
            width: `${menuPos.width}px`,
            top: menuPos.top !== undefined ? `${menuPos.top}px` : undefined,
            bottom: menuPos.bottom !== undefined ? `${menuPos.bottom}px` : undefined,
            zIndex: 90,
          }}
          className="rounded-xl bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 shadow-2xl overflow-hidden flex flex-col"
        >
          <div className="p-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/70">
            <input
              type="text"
              autoFocus
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Type product name or SKU (e.g. fries, pizza, butter)..."
              className="w-full h-8 px-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
          </div>

          <div
            style={{ maxHeight: `${Math.max(140, menuPos.maxHeight - 86)}px` }}
            className="overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800"
          >
            <button
              type="button"
              onClick={() => {
                onSelect('');
                setOpen(false);
              }}
              className="w-full px-3 py-2 text-left text-xs text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              -- Raw Item (Do not sync stock) --
            </button>

            {filteredProducts.length === 0 ? (
              <div className="px-3 py-4 text-xs text-slate-500 text-center">
                No matching SKUs found for "{search}"
              </div>
            ) : (
              filteredProducts.map((p) => {
                const isSel = String(p.id) === String(value);
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      onSelect(p.id);
                      setOpen(false);
                    }}
                    className={`w-full px-3 py-2 text-left text-xs flex items-center justify-between gap-2 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 ${
                      isSel ? 'bg-emerald-50 dark:bg-emerald-950/50 font-bold' : ''
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">{p.name}</div>
                      <div className="text-[10px] text-slate-500">
                        {p.sku} • {p.packaging_unit || 'PACKET'}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-[11px] font-bold text-sky-600 dark:text-sky-400">
                        Stock: {p.current_stock ?? 0}
                      </div>
                      {p.purchase_cost != null && (
                        <div className="text-[10px] text-slate-500">Cost ₹{Number(p.purchase_cost).toFixed(0)}</div>
                      )}
                    </div>
                  </button>
                );
              })
            )}
          </div>

          {/* Always-visible Create New SKU Footer inside Portal Menu */}
          <div className="p-2 border-t border-slate-200 dark:border-slate-800 bg-emerald-50/70 dark:bg-emerald-950/30">
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onRequestCreateSku(search.trim() || rawDescription || '');
              }}
              className="w-full py-2 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold flex items-center justify-center gap-1.5 shadow-xs transition"
            >
              <PackagePlus className="w-3.5 h-3.5" />
              <span>
                {search.trim() ? `+ Create New SKU "${search.trim()}"` : '+ Create New RAIS SKU'}
              </span>
            </button>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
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
  exclude_freight: false,
  override_reason: '',
  initial_stock_qty: 0,
  initial_product_id: '',
});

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
  const [localProducts, setLocalProducts] = useState(products);
  const [categories, setCategories] = useState([]);
  const [quickSkuModal, setQuickSkuModal] = useState(null); // { rowIndex, name, sku, category_id, brand, packaging_unit, purchase_cost, base_price, tax_rate }
  const [quickSkuSaving, setQuickSkuSaving] = useState(false);
  const [quickSkuError, setQuickSkuError] = useState('');

  const [entryMode, setEntryMode] = useState('STRUCTURED');
  const [showUploader, setShowUploader] = useState(false);
  const [vendorId, setVendorId] = useState(initialVendorId || '');
  const [supplierInvoiceNo, setSupplierInvoiceNo] = useState('');
  const [invoiceDate, setInvoiceDate] = useState(new Date().toISOString().slice(0, 10));
  const [receiptDate, setReceiptDate] = useState('');
  const [dueTouched, setDueTouched] = useState(false);

  const computeDefaultDueDate = (invDate, paymentTerms) => {
    if (!invDate || !paymentTerms) return '';
    const m = String(paymentTerms).match(/(\d+)\s*(?:day|days|d\b)/i);
    if (!m) return '';
    const days = parseInt(m[1], 10);
    if (!Number.isFinite(days) || days <= 0) return '';
    const d = new Date(`${invDate}T00:00:00Z`);
    if (Number.isNaN(d.getTime())) return '';
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
  };
  const [freightCharges, setFreightCharges] = useState('0');
  const [roundOff, setRoundOff] = useState('0');
  const [rateInclGst, setRateInclGst] = useState(false);
  const [spreadFreight, setSpreadFreight] = useState(true);
  const [payStatusMode, setPayStatusMode] = useState('UNPAID');
  const [payMethod, setPayMethod] = useState('CASH');
  const [payAmount, setPayAmount] = useState('');
  const [payRef, setPayRef] = useState('');
  const [notes, setNotes] = useState('');
  const [rows, setRows] = useState([EMPTY_ROW()]);
  const [attachment, setAttachment] = useState(null);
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
    setLocalProducts(products);
  }, [products]);

  useEffect(() => {
    if (isOpen) {
      setDueTouched(false);
      if (purchaseToEdit) {
        setEntryMode(purchaseToEdit.entry_mode || 'STRUCTURED');
        setShowUploader(false);
        setVendorId(purchaseToEdit.vendor_id || initialVendorId || vendors[0]?.id || '');
        setSupplierInvoiceNo(purchaseToEdit.supplier_invoice_no || '');
        const invStr = String(purchaseToEdit.invoice_date || '').slice(0, 10) || new Date().toISOString().slice(0, 10);
        const recStr = String(purchaseToEdit.receipt_date || '').slice(0, 10);
        setInvoiceDate(invStr);
        setReceiptDate(recStr && recStr > invStr ? recStr : '');
        setFreightCharges(String(purchaseToEdit.freight_charges ?? '0'));
        setRoundOff(String(purchaseToEdit.round_off ?? '0'));
        setRateInclGst(false);
        setSpreadFreight(true);
        setPayStatusMode('UNPAID');
        setPayMethod('CASH');
        setPayAmount('');
        setPayRef('');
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
          const rawUnit = String(it.unit || 'PACKET').toUpperCase();
          const isHalf = rawUnit === '0.5 KG' || rawUnit === 'HALF_KG';
          const rawDiv = parseFloat(it.pack_divisor ?? '1') || 1;
          const upVal = parseFloat(it.units_per_pack ?? '1') || 1;
          const qVal = parseFloat(it.qty ?? '1') || 0;
          const calcStockQty = parseFloat(it.stock_qty ?? ((qVal * upVal) / rawDiv).toFixed(2)) || 0;
          return {
            product_id: it.product_id || '',
            raw_description: it.raw_description || '',
            pack_size: it.pack_size || '',
            qty: String(it.qty ?? '1'),
            units_per_pack: String(it.units_per_pack ?? '1'),
            pack_divisor: isHalf ? String(parseFloat((rawDiv / 2).toFixed(3))) : String(rawDiv),
            unit: isHalf ? 'HALF_KG' : rawUnit,
            unit_price: String(it.unit_price ?? '0'),
            discount: String(it.discount ?? '0'),
            tax_rate: String(it.tax_rate ?? '0'),
            exclude_freight: Boolean(it.exclude_freight),
            override_reason: it.override_reason || '',
            initial_stock_qty: calcStockQty,
            initial_product_id: it.product_id || '',
          };
        });
        setRows(mappedRows.length > 0 ? mappedRows : [EMPTY_ROW()]);
      } else {
        setEntryMode('STRUCTURED');
        setShowUploader(false);
        const initVId = initialVendorId || vendors[0]?.id || '';
        const todayStr = new Date().toISOString().slice(0, 10);
        const initVendor = vendors.find((v) => v.id === initVId);
        setVendorId(initVId);
        setSupplierInvoiceNo('');
        setInvoiceDate(todayStr);
        setReceiptDate(computeDefaultDueDate(todayStr, initVendor?.payment_terms));
        setFreightCharges('0');
        setRoundOff('0');
        setRateInclGst(false);
        setSpreadFreight(true);
        setPayStatusMode('UNPAID');
        setPayMethod('CASH');
        setPayAmount('');
        setPayRef('');
        setNotes('');
        setRows([EMPTY_ROW()]);
        setAttachment(null);
        setKeepExistingAttachment(false);
        setSyncStock(true);
        setUpdateCost(true);
        setRememberAliases(true);
      }
      setQuickSkuModal(null);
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

  const openQuickCreateSku = async (rowIndex, seedText = '') => {
    setQuickSkuError('');
    const r = rows[rowIndex] || {};
    const nameGuess = (seedText || r.raw_description || '').trim();
    const rateNum = Math.max(0, parseFloat(r.unit_price || 0) || 0);
    const uiUnit = String(r.unit || 'PACKET').toUpperCase();
    const div = Math.max(0.01, parseFloat(r.pack_divisor || 1) || 1);
    const estCost = uiUnit === 'HALF_KG' ? rateNum * 2 : uiUnit === 'KG' ? rateNum * div : rateNum;
    const vendorObj = vendors.find((v) => String(v.id) === String(vendorId));

    // Derive categories from already loaded products immediately (zero DB egress), or fetch once if empty
    let catList = categories;
    if (catList.length === 0) {
      const seen = new Map();
      localProducts.forEach((p) => {
        if (p.category_id && !seen.has(p.category_id)) {
          seen.set(p.category_id, { id: p.category_id, name: p.category_name || 'Frozen / Packaging' });
        }
      });
      catList = Array.from(seen.values());
      if (catList.length === 0) {
        try {
          const fetched = await catalogueApi.listCategories(true);
          if (Array.isArray(fetched)) catList = fetched;
        } catch (_) {}
      }
      setCategories(catList);
    }

    const guessedUnit = uiUnit === 'HALF_KG'
      ? '500G PACKET'
      : uiUnit === 'KG'
        ? (div === 2.5 ? '2.5 KG PACKET' : div === 0.5 ? '500G PACKET' : `${div} KG PACKET`)
        : uiUnit === 'NOS'
          ? `${div > 1 ? div : 100} NOS`
          : '1 PACKET';

    setQuickSkuModal({
      rowIndex,
      name: nameGuess,
      sku: suggestSkuCode(nameGuess),
      category_id: catList[0]?.id || '',
      brand: (nameGuess.split(/\s+/)[0] || vendorObj?.business_name?.split(/\s+/)[0] || 'RAIS').toUpperCase(),
      packaging_unit: guessedUnit,
      purchase_cost: estCost > 0 ? String(Number(estCost.toFixed(2))) : '0',
      base_price: estCost > 0 ? String(Math.ceil(estCost * 1.15)) : '',
      tax_rate: String(r.tax_rate || '0'),
    });
  };

  const handleSaveQuickSku = async (e) => {
    e.preventDefault();
    if (!quickSkuModal) return;
    const nm = quickSkuModal.name.trim();
    if (!nm) return setQuickSkuError('Product name is required.');
    if (!quickSkuModal.category_id) return setQuickSkuError('Select a product category.');
    if (!quickSkuModal.sku.trim()) return setQuickSkuError('SKU code is required.');
    const sellPriceVal = parseFloat(quickSkuModal.base_price);
    if (isNaN(sellPriceVal) || sellPriceVal <= 0) {
      return setQuickSkuError('Enter a valid selling price greater than 0.');
    }

    setQuickSkuSaving(true);
    setQuickSkuError('');
    try {
      const created = await catalogueApi.createProduct({
        category_id: quickSkuModal.category_id,
        sku: quickSkuModal.sku.trim().toUpperCase(),
        name: nm,
        brand: quickSkuModal.brand.trim() || 'RAIS',
        packaging_unit: quickSkuModal.packaging_unit.trim() || '1 PACKET',
        unit_quantity: 1,
        base_price: sellPriceVal,
        purchase_cost: parseFloat(quickSkuModal.purchase_cost || 0) || 0,
        tax_rate: parseFloat(quickSkuModal.tax_rate || 0) || 0,
        current_stock: 0, // Start at 0 so approving this Purchase Bill sets exact shelf stock
        min_stock_alert: 5,
        is_active: true,
      });

      setLocalProducts((prev) => [created, ...prev]);
      updateRow(quickSkuModal.rowIndex, 'product_id', created.id);
      if (!rows[quickSkuModal.rowIndex]?.raw_description?.trim()) {
        updateRow(quickSkuModal.rowIndex, 'raw_description', created.name);
      }
      clearApiCache();
      emitDataUpdated('product-created', { product: created });
      setQuickSkuModal(null);
    } catch (err) {
      setQuickSkuError(err?.response?.data?.detail || 'Could not create SKU. Check if SKU code already exists.');
    } finally {
      setQuickSkuSaving(false);
    }
  };

  const handleFileUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    setParseBanner('');
    setParsing(true);

    try {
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
      if (parsed.round_off !== undefined && parsed.round_off !== null) {
        setRoundOff(String(parsed.round_off));
      }
      if (parsed.freight_charges !== undefined && parsed.freight_charges !== null && Number(parsed.freight_charges) > 0) {
        setFreightCharges(String(parsed.freight_charges));
      }
      if (typeof parsed.rate_includes_gst === 'boolean') {
        setRateInclGst(parsed.rate_includes_gst);
      }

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
          const matchedProd = pId ? localProducts.find((p) => String(p.id) === String(pId)) : null;
          const rawBillUnit = String(it.unit || 'PACKET').toUpperCase();
          const isHalf = rawBillUnit === '0.5 KG' || rawBillUnit === 'HALF_KG';
          const uiUnit = isHalf ? 'HALF_KG' : rawBillUnit;
          if (pId) fetchProductIntel(pId);
          const inferredFactor = (uiUnit === 'KG' || uiUnit === 'HALF_KG' || uiUnit === 'NOS')
            ? inferPackFactor(matchedProd, it.supplier_item || it.product_name, uiUnit)
            : '1';
          const backendDiv = Number(it.pack_divisor || 1);
          const finalDiv = backendDiv !== 1 ? String(backendDiv) : inferredFactor;
          return {
            product_id: pId,
            raw_description: it.supplier_item || it.product_name || 'Item',
            pack_size: it.unit_description || '',
            qty: String(it.billed_qty ?? it.invoiced_qty ?? it.packets ?? it.quantity ?? 1),
            units_per_pack: String(it.units_per_pack || 1),
            pack_divisor: finalDiv,
            unit: uiUnit,
            unit_price: String(it.billed_rate ?? it.unit_price ?? it.purchase_cost ?? it.cost_per_packet ?? it.rate ?? 0),
            discount: '0',
            tax_rate: String(it.tax_rate ?? '0'),
            override_reason: '',
            initial_stock_qty: 0,
            initial_product_id: '',
          };
        });
        setRows(mapped);
        const totalHint = parsed.grand_total ? ` • Bill Total: ₹${Number(parsed.grand_total).toLocaleString('en-IN', { minimumFractionDigits: 2 })}` : '';
        setParseBanner(`Extracted ${mapped.length} line item(s) (${parsed.matched_count || 0} matched to SKUs)${totalHint}. Verify before saving.`);
      } else {
        setParseBanner(parsed.parser_warning || `Attached "${file.name}". No table rows auto-detected — enter items manually below.`);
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
        if (field === 'product_id') {
          if (val) {
            const prod = localProducts.find((p) => String(p.id) === String(val));
            if (prod && !next.raw_description) next.raw_description = prod.name;
            const curUnit = String(next.unit || 'PACKET').toUpperCase();
            if (curUnit === 'KG' || curUnit === 'HALF_KG' || curUnit === 'NOS') {
              next.pack_divisor = inferPackFactor(prod, next.raw_description, curUnit);
            } else if (prod?.unit && !row.unit) {
              next.unit = prod.unit;
            }
            fetchProductIntel(val);
          }
        } else if (field === 'unit') {
          const u = String(val || 'PACKET').toUpperCase();
          next.unit = u;
          const prod = next.product_id ? localProducts.find((p) => String(p.id) === String(next.product_id)) : null;
          if (u === 'KG' || u === 'HALF_KG' || u === 'NOS') {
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
      if (rateInclGst && taxPct > 0) {
        const factor = 1 + taxPct / 100;
        const inclGross = q * rate;
        const inclNet = Math.max(0, inclGross - disc);
        const netExcl = inclNet / factor;
        const baseExcl = inclGross / factor;
        const tax = inclNet - netExcl;
        subtotal += baseExcl;
        discountTotal += Math.max(0, baseExcl - netExcl);
        taxTotal += tax;
        return inclNet;
      }
      const base = q * rate;
      const net = Math.max(0, base - disc);
      const tax = (net * taxPct) / 100;
      subtotal += base;
      discountTotal += disc;
      taxTotal += tax;
      return net + tax;
    });
    const freight = Math.max(0, parseFloat(freightCharges || 0));
    const roundVal = parseFloat(roundOff || 0) || 0;
    const rawBeforeRound = Math.max(0, subtotal - discountTotal + taxTotal + freight);
    const grandTotal = Math.max(0, rawBeforeRound + roundVal);
    const mappedLineSum = rows.reduce(
      (acc, r, i) => (r.product_id && !r.exclude_freight ? acc + (lineTotals[i] || 0) : acc),
      0
    );
    const freightPerRow = rows.map((r, i) => {
      if (!spreadFreight || freight <= 0 || !r.product_id || r.exclude_freight) return 0;
      if (mappedLineSum > 0) return freight * ((lineTotals[i] || 0) / mappedLineSum);
      const mappedCount = rows.filter((x) => Boolean(x.product_id) && !x.exclude_freight).length;
      return mappedCount > 0 ? freight / mappedCount : 0;
    });
    return { subtotal, discountTotal, taxTotal, freight, roundVal, rawBeforeRound, grandTotal, lineTotals, freightPerRow };
  }, [rows, freightCharges, roundOff, rateInclGst, spreadFreight]);

  const existingPaidAmt = useMemo(() => parseFloat(purchaseToEdit?.paid_amount || 0), [purchaseToEdit]);
  const wasAlreadySynced = Boolean(isEditMode && purchaseToEdit?.status === 'APPROVED' && purchaseToEdit?.stock_synced);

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
        const uiUnit = String(r.unit || 'PACKET').toUpperCase();
        const isHalfKg = uiUnit === 'HALF_KG';
        const isDivMode = uiUnit === 'KG' || uiUnit === 'NOS' || isHalfKg;
        const isCaseMode = uiUnit === 'CASE' || uiUnit === 'BOX';
        const rawDiv = Math.max(0.01, parseFloat(r.pack_divisor || 1) || 1);
        const backendDiv = isHalfKg ? parseFloat((rawDiv * 2).toFixed(4)) : rawDiv;
        return {
          product_id: r.product_id || null,
          raw_description: r.raw_description.trim(),
          pack_size: r.pack_size || null,
          qty: parseFloat(r.qty),
          units_per_pack: isCaseMode ? Math.max(0.01, parseFloat(r.units_per_pack || 1) || 1) : 1,
          pack_divisor: isDivMode ? backendDiv : 1,
          unit: isHalfKg ? '0.5 KG' : uiUnit,
          unit_price: parseFloat(r.unit_price || 0),
          discount: parseFloat(r.discount || 0),
          tax_rate: parseFloat(r.tax_rate || 0),
          rate_includes_gst: rateInclGst,
          exclude_freight: Boolean(r.exclude_freight),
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
          round_off: parseFloat(roundOff || 0) || 0,
          spread_freight: spreadFreight,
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
          round_off: parseFloat(roundOff || 0) || 0,
          spread_freight: spreadFreight,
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

      if (payStatusMode !== 'UNPAID' && res?.data?.id) {
        const settleAmt = payStatusMode === 'FULL'
          ? Math.max(0, parseFloat(res.data.grand_total || computed.grandTotal) - existingPaidAmt)
          : Math.max(0, parseFloat(payAmount || 0));
        if (settleAmt > 0.01) {
          const vpRes = await api.post('/vendor-accounting/payments', {
            vendor_id: vendorId,
            purchase_id: res.data.id,
            payment_date: invoiceDate,
            amount: Number(settleAmt.toFixed(2)),
            payment_mode: payMethod,
            reference_number: payRef.trim() || null,
            notes: `Settled on bill entry (${res.data.purchase_number})`,
          });
          if (isAdmin && vpRes.data?.id) {
            await api.post(`/vendor-accounting/payments/${vpRes.data.id}/approve`);
          }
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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 backdrop-blur-sm p-2 sm:p-4 overflow-y-auto">
      <div className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl w-full max-w-5xl max-h-[94vh] flex flex-col overflow-hidden text-slate-900 dark:text-slate-100">
        {/* Elevated Header */}
        <div className="px-4 sm:px-6 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between bg-white dark:bg-slate-900">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-emerald-500 to-teal-600 flex items-center justify-center text-white shadow-sm shrink-0">
              <FileText className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-base sm:text-lg font-extrabold tracking-tight truncate">
                  {isEditMode ? `Edit Purchase Bill ${purchaseToEdit.purchase_number}` : 'New Purchase Bill Entry'}
                </h2>
                {isEditMode && purchaseToEdit?.status && (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                    {purchaseToEdit.status}{wasAlreadySynced ? ' • Stock Synced' : ''}
                  </span>
                )}
              </div>
              <p className="text-[11.5px] text-slate-500 dark:text-slate-400 truncate">
                Fast SKU search & inline SKU creation, ½ kg / kg / case conversion, freight landed-cost & margin preview
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Mode Switcher */}
        {!isEditMode && (
          <div className="px-4 sm:px-6 py-2 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 bg-white dark:bg-slate-900">
            <div className="flex flex-wrap gap-2">
              {[
                { id: 'STRUCTURED', label: 'Manual / Tax Bill', icon: FileText },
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
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    {m.label}
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              onClick={() => setShowUploader((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold border transition ${
                showUploader || attachment
                  ? 'bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 border-sky-300 dark:border-sky-700'
                  : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-300 dark:border-slate-700 hover:bg-slate-50'
              }`}
            >
              <Upload className="w-3.5 h-3.5" />
              <span>{attachment ? `Attached: ${attachment.name}` : 'Attach / Scan Bill (Optional)'}</span>
            </button>
          </div>
        )}

        {/* Body */}
        <div className="p-4 sm:p-5 overflow-y-auto space-y-4 flex-1">
          {error && (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs font-semibold flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              {error}
            </div>
          )}

          {/* Collapsible Upload Dropzone */}
          {(showUploader || attachment) && (
            <div className="p-3 rounded-xl border border-dashed border-emerald-300 dark:border-emerald-700/70 bg-emerald-50/50 dark:bg-emerald-950/20 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="p-1.5 rounded-lg bg-emerald-100 dark:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300">
                  {parsing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Camera className="w-4 h-4" />}
                </div>
                <div className="text-xs font-bold">
                  {attachment ? `Attached: ${attachment.name}` : 'Snap or upload PDF/JPG bill to auto-fill items'}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <label className="cursor-pointer inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold">
                  <Upload className="w-3.5 h-3.5" />
                  <span>{parsing ? 'Parsing...' : attachment ? 'Replace Bill' : 'Choose / Camera'}</span>
                  <input
                    type="file"
                    accept=".pdf,.jpg,.jpeg,.png,.webp,.csv,image/*"
                    onChange={handleFileUpload}
                    className="hidden"
                  />
                </label>
                {showUploader && (
                  <button
                    type="button"
                    onClick={() => setShowUploader(false)}
                    className="px-2.5 py-1.5 rounded-lg text-xs font-semibold text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-800"
                  >
                    Hide
                  </button>
                )}
              </div>
            </div>
          )}

          {parseBanner && (
            <div className="p-2.5 rounded-xl bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800 text-sky-800 dark:text-sky-200 text-xs font-medium">
              {parseBanner}
            </div>
          )}

          {/* Invoice Details Surface Card */}
          <div className="p-3.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm">
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-5 gap-3">
              <div>
                <label className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 mb-1">Vendor / Supplier *</label>
                <select
                  value={vendorId}
                  onChange={(e) => {
                    const nextVId = e.target.value;
                    setVendorId(nextVId);
                    if (!isEditMode && !dueTouched) {
                      const vObj = vendors.find((v) => v.id === nextVId);
                      setReceiptDate(computeDefaultDueDate(invoiceDate, vObj?.payment_terms));
                    }
                  }}
                  className="w-full h-9 px-3 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-xs sm:text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                >
                  <option value="">Select vendor...</option>
                  {vendors.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.business_name} {v.party_type === 'BOTH' ? '(Dual-Role)' : ''}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 mb-1">
                  {entryMode === 'QUICK' ? 'Slip / Ref No. (Optional)' : 'Supplier Invoice No.'}
                </label>
                <input
                  value={supplierInvoiceNo}
                  onChange={(e) => setSupplierInvoiceNo(e.target.value)}
                  placeholder="e.g. JUB-2026-884"
                  className="w-full h-9 px-3 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 mb-1">Bill Date *</label>
                <input
                  type="date"
                  value={invoiceDate}
                  onChange={(e) => {
                    const nextDate = e.target.value;
                    setInvoiceDate(nextDate);
                    if (!isEditMode && !dueTouched) {
                      const vObj = vendors.find((v) => v.id === vendorId);
                      setReceiptDate(computeDefaultDueDate(nextDate, vObj?.payment_terms));
                    }
                  }}
                  className="w-full h-9 px-3 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 mb-1">Due Date (Opt)</label>
                <input
                  type="date"
                  value={receiptDate}
                  onChange={(e) => {
                    setDueTouched(true);
                    setReceiptDate(e.target.value);
                  }}
                  className="w-full h-9 px-3 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 mb-1">Freight / Delivery (₹)</label>
                <input
                  type="number"
                  step="1"
                  min="0"
                  value={freightCharges}
                  onChange={(e) => setFreightCharges(e.target.value)}
                  className="w-full h-9 px-3 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-xs sm:text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                />
              </div>
            </div>
          </div>

          {/* Line Items Section */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
              <div className="flex flex-wrap items-center gap-3">
                <span className="text-xs font-extrabold uppercase tracking-wider text-slate-600 dark:text-slate-400">
                  Line Items ({rows.length})
                </span>
                <label
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-bold cursor-pointer transition ${
                    rateInclGst
                      ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                      : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700 hover:border-emerald-400'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={rateInclGst}
                    onChange={(e) => setRateInclGst(e.target.checked)}
                    className="rounded accent-white"
                  />
                  <span>Rates Include GST</span>
                </label>
              </div>
              <button
                type="button"
                onClick={() => setRows((p) => [...p, EMPTY_ROW()])}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 hover:bg-emerald-50 dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-700 text-xs font-bold shadow-xs transition"
              >
                <Plus className="w-3.5 h-3.5 text-emerald-600" /> Add Row
              </button>
            </div>

            {rows.map((r, idx) => {
              const intel = r.product_id ? priceCache[r.product_id] : null;
              const matchedProd = r.product_id ? localProducts.find((p) => String(p.id) === String(r.product_id)) : null;
              const billUnit = String(r.unit || 'PACKET').toUpperCase();
              const isHalfKg = billUnit === 'HALF_KG';
              const isDivisorMode = billUnit === 'KG' || billUnit === 'NOS' || isHalfKg;
              const isCaseMode = billUnit === 'CASE' || billUnit === 'BOX';
              const up = isCaseMode ? Math.max(0.01, parseFloat(r.units_per_pack || 1) || 1) : 1;
              const rawDiv = isDivisorMode ? Math.max(0.01, parseFloat(r.pack_divisor || 1) || 1) : 1;
              const qtyNum = Math.max(0, parseFloat(r.qty || 0));
              const addStockUnits = parseFloat(
                (isHalfKg ? ((qtyNum * 0.5) / rawDiv) : isDivisorMode ? (qtyNum / rawDiv) : (qtyNum * up)).toFixed(2)
              );
              const enteredRate = parseFloat(r.unit_price || 0);
              const freightShare = computed.freightPerRow[idx] || 0;
              const effUnitCost = addStockUnits > 0
                ? ((computed.lineTotals[idx] + freightShare) / addStockUnits)
                : (isHalfKg ? ((enteredRate * rawDiv) / 0.5) : isDivisorMode ? enteredRate * rawDiv : enteredRate / up);
              const prevRate = intel?.latest_rate;
              const isHike = Boolean(prevRate && effUnitCost > prevRate);
              const hikePct = isHike ? (((effUnitCost - prevRate) / prevRate) * 100).toFixed(1) : null;
              const currStock = matchedProd ? parseFloat(matchedProd.current_stock ?? 0) : null;
              const sellPrice = matchedProd ? parseFloat(matchedProd.base_price ?? 0) : null;
              const estMarginPct = sellPrice > 0 && effUnitCost > 0 ? (((sellPrice - effUnitCost) / sellPrice) * 100).toFixed(1) : null;

              const sameInitialSku = wasAlreadySynced && matchedProd && String(r.initial_product_id) === String(matchedProd.id);
              const netStockDiff = sameInitialSku ? parseFloat((addStockUnits - (r.initial_stock_qty || 0)).toFixed(2)) : addStockUnits;
              const projectedStock = currStock !== null ? parseFloat((currStock + netStockDiff).toFixed(2)) : null;

              return (
                <div
                  key={idx}
                  className={`rounded-2xl bg-white dark:bg-slate-900 border shadow-sm transition-all ${
                    !matchedProd && r.raw_description.trim()
                      ? 'border-amber-300 dark:border-amber-700/80 ring-1 ring-amber-200/70 dark:ring-amber-900/40'
                      : 'border-slate-200 dark:border-slate-800 hover:border-emerald-300 dark:hover:border-emerald-800'
                  }`}
                >
                  {/* Card Top Bar (uses rounded-t-2xl so dropdowns never clip) */}
                  <div className="px-3.5 py-2 rounded-t-2xl bg-slate-50/90 dark:bg-slate-950/50 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-slate-200 dark:bg-slate-800 text-[10.5px] font-black text-slate-700 dark:text-slate-300 shrink-0">
                        {idx + 1}
                      </span>
                      {matchedProd ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100/80 dark:bg-emerald-950/60 text-[10px] font-bold text-emerald-700 dark:text-emerald-300 shrink-0">
                          <Package className="w-3 h-3" /> SKU Linked
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100/80 dark:bg-amber-950/50 text-[10px] font-bold text-amber-800 dark:text-amber-300 shrink-0">
                          Unmapped (No Stock Sync)
                        </span>
                      )}
                      {matchedProd && (
                        <span className="text-xs font-bold text-slate-700 dark:text-slate-200 truncate hidden sm:inline">
                          {matchedProd.name}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2.5 shrink-0">
                      <div className="flex items-baseline gap-1.5 px-2.5 py-0.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200/80 dark:border-emerald-800/60">
                        <span className="text-[10px] font-bold uppercase text-emerald-700/80 dark:text-emerald-400">Total</span>
                        <span className="text-sm font-black text-emerald-700 dark:text-emerald-300 tabular-nums">
                          ₹{computed.lineTotals[idx].toFixed(2)}
                        </span>
                      </div>
                      {rows.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setRows((p) => p.filter((_, i) => i !== idx))}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950 transition"
                          title="Remove item"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Card Body: Uniform Aligned Grids */}
                  <div className="p-3.5 space-y-3">
                    {/* Tier 1: Identity */}
                    <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-start">
                      <div className="md:col-span-6">
                        <label className="block text-[10.5px] font-bold text-slate-500 dark:text-slate-400 mb-1">
                          Map RAIS SKU (For Stock & Cost)
                        </label>
                        <SkuSearchPicker
                          value={r.product_id}
                          products={localProducts}
                          rawDescription={r.raw_description}
                          onSelect={(pid) => updateRow(idx, 'product_id', pid)}
                          onRequestCreateSku={(seed) => openQuickCreateSku(idx, seed)}
                        />
                      </div>
                      <div className="md:col-span-6">
                        <label className="block text-[10.5px] font-bold text-slate-500 dark:text-slate-400 mb-1">
                          Bill Item Name *
                        </label>
                        <input
                          value={r.raw_description}
                          onChange={(e) => updateRow(idx, 'raw_description', e.target.value)}
                          placeholder="e.g. Delmonte Pizza Pasta Sauce 1kg"
                          className="w-full h-9 px-3 rounded-lg bg-slate-50 dark:bg-slate-800/80 border border-slate-300 dark:border-slate-700 text-xs font-medium focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                        />
                      </div>
                    </div>

                    {/* Tier 2: Quantities, Unit & Rupee-Stepped Price (All crisp h-9 = 36px height) */}
                    <div className="grid grid-cols-2 sm:grid-cols-12 gap-2.5 items-end">
                      <div className="col-span-1 sm:col-span-2">
                        <label className="block text-[10.5px] font-bold text-slate-500 dark:text-slate-400 mb-1">Qty *</label>
                        <div className="flex items-center gap-1">
                          <input
                            type="number"
                            step={billUnit === 'KG' ? '0.5' : '1'}
                            min="0"
                            value={r.qty}
                            onChange={(e) => updateRow(idx, 'qty', e.target.value)}
                            className="w-full h-9 px-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/80 border border-slate-300 dark:border-slate-700 text-xs font-bold tabular-nums focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                          />
                          {billUnit === 'KG' && (
                            <button
                              type="button"
                              onClick={() => updateRow(idx, 'qty', '0.5')}
                              title="Set half kilo (0.5 kg)"
                              className="h-9 px-2 rounded-lg bg-sky-100 dark:bg-sky-900/50 hover:bg-sky-200 text-[10.5px] font-bold text-sky-800 dark:text-sky-200 whitespace-nowrap shrink-0"
                            >
                              ½ kg
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="col-span-1 sm:col-span-2">
                        <label className="block text-[10.5px] font-bold text-slate-500 dark:text-slate-400 mb-1">Bill Unit</label>
                        <select
                          value={billUnit}
                          onChange={(e) => updateRow(idx, 'unit', e.target.value)}
                          className="w-full h-9 px-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/80 border border-slate-300 dark:border-slate-700 text-xs font-bold focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                        >
                          <option value="PACKET">PACKET</option>
                          <option value="KG">KG (Kilo)</option>
                          <option value="HALF_KG">½ KG (500g)</option>
                          <option value="CASE">CASE / BOX</option>
                          <option value="NOS">NOS / PCS</option>
                        </select>
                      </div>

                      {(isDivisorMode || isCaseMode) && (
                        <div className="col-span-2 sm:col-span-2">
                          <label
                            className="block text-[10.5px] font-bold text-slate-500 dark:text-slate-400 mb-1"
                            title={
                              isDivisorMode && billUnit !== 'NOS'
                                ? 'Packet weight in KG (e.g. 0.5 for 500g, 2.5 for 2.5kg)'
                                : billUnit === 'NOS'
                                  ? 'Pieces per packet'
                                  : 'Packets per Case/Box'
                            }
                          >
                            {billUnit === 'NOS' ? 'Pcs / Pkt' : isCaseMode ? 'Pkts / Case' : 'Kg / Pkt'}
                          </label>
                          {isDivisorMode ? (
                            <input
                              type="number"
                              step="0.25"
                              min="0.01"
                              value={r.pack_divisor}
                              onChange={(e) => updateRow(idx, 'pack_divisor', e.target.value)}
                              className="w-full h-9 px-2.5 rounded-lg bg-sky-50/70 dark:bg-sky-950/30 border border-sky-400 dark:border-sky-600 text-xs font-bold tabular-nums focus:outline-none focus:ring-2 focus:ring-sky-500/40"
                            />
                          ) : (
                            <input
                              type="number"
                              step="1"
                              min="1"
                              value={r.units_per_pack}
                              onChange={(e) => updateRow(idx, 'units_per_pack', e.target.value)}
                              className="w-full h-9 px-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/80 border border-slate-300 dark:border-slate-700 text-xs font-bold tabular-nums focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                            />
                          )}
                        </div>
                      )}

                      <div className={`col-span-1 ${(isDivisorMode || isCaseMode) ? 'sm:col-span-2' : 'sm:col-span-3'}`}>
                        <label className="block text-[10.5px] font-bold text-slate-500 dark:text-slate-400 mb-1 truncate">
                          Rate {rateInclGst ? 'Incl.' : 'Excl.'} GST (₹) *
                        </label>
                        <input
                          type="number"
                          step="1"
                          min="0"
                          value={r.unit_price}
                          onChange={(e) => updateRow(idx, 'unit_price', e.target.value)}
                          placeholder="0"
                          className="w-full h-9 px-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/80 border border-slate-300 dark:border-slate-700 text-xs font-extrabold tabular-nums focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                        />
                      </div>

                      <div className="col-span-1 sm:col-span-2">
                        <label className="block text-[10.5px] font-bold text-slate-500 dark:text-slate-400 mb-1">Disc (₹)</label>
                        <input
                          type="number"
                          step="1"
                          min="0"
                          value={r.discount}
                          onChange={(e) => updateRow(idx, 'discount', e.target.value)}
                          placeholder="0"
                          className="w-full h-9 px-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/80 border border-slate-300 dark:border-slate-700 text-xs tabular-nums focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                        />
                      </div>

                      <div className={`col-span-1 ${(isDivisorMode || isCaseMode) ? 'sm:col-span-2' : 'sm:col-span-3'}`}>
                        <label className="block text-[10.5px] font-bold text-slate-500 dark:text-slate-400 mb-1">GST %</label>
                        <input
                          type="number"
                          step="1"
                          min="0"
                          value={r.tax_rate}
                          onChange={(e) => updateRow(idx, 'tax_rate', e.target.value)}
                          placeholder="0"
                          className="w-full h-9 px-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/80 border border-slate-300 dark:border-slate-700 text-xs tabular-nums focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                        />
                      </div>
                    </div>

                    {/* Quick Kg/Pkt Weight Preset Chips */}
                    {(billUnit === 'KG' || isHalfKg) && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[10.5px] font-bold text-slate-500">Packet Weight:</span>
                        {KG_WEIGHT_PRESETS.map((wp) => {
                          const active = String(parseFloat(r.pack_divisor || 0)) === String(parseFloat(wp.val));
                          return (
                            <button
                              key={wp.val}
                              type="button"
                              onClick={() => updateRow(idx, 'pack_divisor', wp.val)}
                              className={`px-2.5 py-0.5 rounded-md text-[10.5px] font-bold transition border ${
                                active
                                  ? 'bg-sky-600 text-white border-sky-600 shadow-xs'
                                  : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700 hover:border-sky-500'
                              }`}
                            >
                              {wp.label}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Card Footer Preview Strip */}
                  {matchedProd ? (
                    <div
                      className={`px-3.5 py-2 ${intel?.latest_rate != null ? '' : 'rounded-b-2xl'} bg-slate-50/80 dark:bg-slate-950/60 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[11px]`}
                    >
                      <div className="flex items-center gap-2 font-semibold text-sky-700 dark:text-sky-300">
                        {sameInitialSku && Math.abs(netStockDiff) < 0.01 ? (
                          <span>
                            Depot Stock: <strong>{currStock}</strong>{' '}
                            <span className="text-slate-500 dark:text-slate-400 font-medium">
                              (No change — already synced +{r.initial_stock_qty} {matchedProd.packaging_unit || 'pkts'})
                            </span>
                          </span>
                        ) : (
                          <span>
                            Stock Preview: {currStock} ➜ <strong>{projectedStock}</strong> (
                            {sameInitialSku ? `${netStockDiff >= 0 ? '+' : ''}${netStockDiff} net` : `+${addStockUnits}`} {matchedProd.packaging_unit || 'pkts'})
                          </span>
                        )}
                        {isHalfKg && (
                          <span className="text-[10px] font-bold text-slate-500">
                            • {qtyNum} × ½ kg = {(qtyNum * 0.5).toFixed(2).replace(/\.00$/, '')} kg ÷ {rawDiv} = {addStockUnits} pkts
                          </span>
                        )}
                        {!isHalfKg && isDivisorMode && rawDiv > 0 && (
                          <span className="text-[10px] font-bold text-slate-500">
                            • {qtyNum} {billUnit.toLowerCase()} ÷ {rawDiv} = {addStockUnits} pkts
                          </span>
                        )}
                        {isCaseMode && up > 1 && (
                          <span className="text-[10px] font-bold text-slate-500">
                            • {qtyNum} cases × {up} = {addStockUnits} pkts
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 font-semibold">
                        {spreadFreight && computed.freight > 0 && (
                          <button
                            type="button"
                            onClick={() => updateRow(idx, 'exclude_freight', !r.exclude_freight)}
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold border transition ${
                              r.exclude_freight
                                ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border-amber-300 dark:border-amber-700'
                                : 'bg-sky-100 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-800'
                            }`}
                            title={
                              r.exclude_freight
                                ? 'Freight skipped on this item (spread across remaining items). Click to include.'
                                : 'Included in freight split. Click to skip freight on this item.'
                            }
                          >
                            {r.exclude_freight ? 'No Frt' : '+Frt'}
                          </button>
                        )}
                        <span className="text-slate-600 dark:text-slate-300">
                          Landed/Unit: <strong className="text-slate-900 dark:text-white">₹{effUnitCost.toFixed(2)}</strong>
                          {freightShare > 0.01 && (
                            <span className="ml-1 text-[10px] text-sky-600 dark:text-sky-400">
                              (incl. ₹{freightShare.toFixed(0)} frt)
                            </span>
                          )}
                        </span>
                        {sellPrice > 0 && (
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-bold ${
                              parseFloat(estMarginPct || 0) >= 10
                                ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                                : 'bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300'
                            }`}
                          >
                            <TrendingUp className="w-3 h-3" />
                            Sell ₹{sellPrice.toFixed(0)} ({estMarginPct}%)
                          </span>
                        )}
                      </div>
                    </div>
                  ) : r.raw_description.trim() ? (
                    <div className="px-3.5 py-1.5 rounded-b-2xl bg-amber-50 dark:bg-amber-950/30 border-t border-amber-200/80 dark:border-amber-800/50 text-[11px] text-amber-800 dark:text-amber-300 font-semibold flex flex-wrap items-center justify-between gap-2">
                      <span>Not linked to a RAIS SKU — depot stock and buying cost won’t update for this row.</span>
                      <button
                        type="button"
                        onClick={() => openQuickCreateSku(idx, r.raw_description)}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[10.5px] font-bold"
                      >
                        <PackagePlus className="w-3 h-3" /> Create New SKU Now
                      </button>
                    </div>
                  ) : null}

                  {intel?.latest_rate != null && (
                    <div
                      className={`px-3.5 py-1.5 rounded-b-2xl border-t text-[11px] flex flex-wrap items-center justify-between gap-2 ${
                        isHike
                          ? 'bg-amber-50 dark:bg-amber-950/50 border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300'
                          : 'bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-100 dark:border-emerald-900/40 text-emerald-800 dark:text-emerald-300'
                      }`}
                    >
                      <span>
                        {isHike
                          ? `Price Hike: Last ₹${prevRate} → ₹${effUnitCost.toFixed(2)} (+${hikePct}%)`
                          : `Historical Rate: Last ₹${prevRate} • Min ₹${intel.lowest_rate} • Max ₹${intel.highest_rate}`}
                      </span>
                      {isHike && (
                        <input
                          value={r.override_reason}
                          onChange={(e) => updateRow(idx, 'override_reason', e.target.value)}
                          placeholder="Reason for higher rate..."
                          className="h-7 px-2 rounded bg-white dark:bg-slate-900 border border-amber-400 text-[11px] min-w-[180px]"
                        />
                      )}
                    </div>
                  )}
                </div>
              );
            })}

            {/* Bottom Add Row button */}
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setRows((p) => [...p, EMPTY_ROW()])}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white dark:bg-slate-900 hover:bg-emerald-50 dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-700 text-xs font-bold shadow-xs transition"
              >
                <Plus className="w-3.5 h-3.5 text-emerald-600" /> Add Another Item
              </button>
            </div>
          </div>

          {/* Inventory & Cost Sync Controls */}
          {isAdmin && (
            <div className="p-3.5 rounded-2xl bg-emerald-50/80 dark:bg-emerald-950/25 border border-emerald-200 dark:border-emerald-800/60 flex flex-wrap gap-x-5 gap-y-2 text-xs">
              <label className="inline-flex items-center gap-2 font-bold text-emerald-800 dark:text-emerald-300 cursor-pointer">
                <input type="checkbox" checked={syncStock} onChange={(e) => setSyncStock(e.target.checked)} className="rounded accent-emerald-600" />
                <span>Add Qty to Depot Inventory Stock</span>
              </label>
              <label className="inline-flex items-center gap-2 font-semibold text-slate-700 dark:text-slate-300 cursor-pointer">
                <input type="checkbox" checked={updateCost} onChange={(e) => setUpdateCost(e.target.checked)} className="rounded accent-emerald-600" />
                <span>Update Buying Cost Prices</span>
              </label>
              <label className="inline-flex items-center gap-2 font-semibold text-slate-700 dark:text-slate-300 cursor-pointer">
                <input type="checkbox" checked={spreadFreight} onChange={(e) => setSpreadFreight(e.target.checked)} className="rounded accent-emerald-600" />
                <span>Include Freight in Buying Cost</span>
              </label>
              <label className="inline-flex items-center gap-2 font-semibold text-slate-700 dark:text-slate-300 cursor-pointer">
                <input type="checkbox" checked={rememberAliases} onChange={(e) => setRememberAliases(e.target.checked)} className="rounded accent-emerald-600" />
                <span>Remember Vendor Item Names</span>
              </label>
            </div>
          )}

          {/* Notes, Settlement Now & Summary */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            <div className="space-y-3">
              {(!isEditMode || existingPaidAmt < computed.grandTotal - 0.01) && (
                <div className="p-3.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-extrabold text-slate-700 dark:text-slate-200">Payment on Delivery</span>
                    <div className="flex gap-1.5">
                      {[
                        { id: 'UNPAID', label: 'Credit / Unpaid' },
                        { id: 'FULL', label: 'Paid Full' },
                        { id: 'PARTIAL', label: 'Partial' },
                      ].map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => {
                            setPayStatusMode(opt.id);
                            if (opt.id === 'PARTIAL' && !payAmount) {
                              setPayAmount(String(Math.round(Math.max(0, computed.grandTotal - existingPaidAmt))));
                            }
                          }}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition ${
                            payStatusMode === opt.id
                              ? 'bg-emerald-600 text-white shadow-xs'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  {payStatusMode !== 'UNPAID' && (
                    <div className="grid grid-cols-3 gap-2">
                      <select
                        value={payMethod}
                        onChange={(e) => setPayMethod(e.target.value)}
                        className="h-9 px-2.5 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-xs font-bold"
                      >
                        <option value="CASH">CASH</option>
                        <option value="UPI">UPI</option>
                        <option value="BANK">BANK</option>
                      </select>
                      <input
                        type="number"
                        step="1"
                        min="0"
                        disabled={payStatusMode === 'FULL'}
                        value={payStatusMode === 'FULL' ? Math.max(0, computed.grandTotal - existingPaidAmt).toFixed(2) : payAmount}
                        onChange={(e) => setPayAmount(e.target.value)}
                        placeholder="Amount ₹"
                        className="h-9 px-2.5 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-xs font-bold tabular-nums disabled:opacity-70"
                      />
                      <input
                        value={payRef}
                        onChange={(e) => setPayRef(e.target.value)}
                        placeholder="UTR / Ref (opt)"
                        className="h-9 px-2.5 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-xs"
                      />
                    </div>
                  )}
                </div>
              )}

              <div className="p-3.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm">
                <label className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 mb-1.5">Remarks / Delivery Notes</label>
                <textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="e.g. Cold-chain carton received in good condition..."
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                />
              </div>
            </div>

            <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm space-y-2 text-xs self-start">
              <div className="flex justify-between text-slate-600 dark:text-slate-400">
                <span>Subtotal:</span>
                <span className="font-semibold text-slate-900 dark:text-slate-100 tabular-nums">₹{computed.subtotal.toFixed(2)}</span>
              </div>
              {computed.discountTotal > 0 && (
                <div className="flex justify-between text-emerald-700 dark:text-emerald-400">
                  <span>Discount:</span>
                  <span className="font-semibold tabular-nums">-₹{computed.discountTotal.toFixed(2)}</span>
                </div>
              )}
              <div className="flex justify-between text-slate-600 dark:text-slate-400">
                <span>GST / Tax:</span>
                <span className="font-semibold text-slate-900 dark:text-slate-100 tabular-nums">₹{computed.taxTotal.toFixed(2)}</span>
              </div>
              <div className="flex justify-between text-slate-600 dark:text-slate-400">
                <span>Freight:</span>
                <span className="font-semibold text-slate-900 dark:text-slate-100 tabular-nums">₹{computed.freight.toFixed(2)}</span>
              </div>
              <div className="flex items-center justify-between gap-2 pt-0.5 text-slate-600 dark:text-slate-400">
                <span className="flex items-center gap-1.5">
                  <span>Round Off (±):</span>
                  <button
                    type="button"
                    onClick={() => {
                      const diff = Math.round(computed.rawBeforeRound) - computed.rawBeforeRound;
                      setRoundOff(diff.toFixed(2));
                    }}
                    className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-[10px] font-bold hover:border-emerald-500 transition"
                    title="Auto-round Grand Total to nearest whole Rupee"
                  >
                    Auto ₹1
                  </button>
                </span>
                <input
                  type="number"
                  step="0.01"
                  value={roundOff}
                  onChange={(e) => setRoundOff(e.target.value)}
                  className="w-24 h-7 px-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-right text-xs font-bold tabular-nums"
                />
              </div>
              <div className="flex justify-between items-center text-base font-black text-emerald-700 dark:text-emerald-400 pt-2 border-t border-slate-200 dark:border-slate-800">
                <span>GRAND TOTAL</span>
                <span className="tabular-nums">₹{computed.grandTotal.toFixed(2)}</span>
              </div>
            </div>
          </div>
        </div>

        {/* Sticky Footer */}
        <div className="px-4 sm:px-6 py-3 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs font-bold text-slate-600 dark:text-slate-300">
            <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200">
              {rows.filter((r) => r.raw_description.trim()).length} item(s)
            </span>
            <span className="text-slate-400">•</span>
            <span>Grand Total:</span>
            <span className="text-base font-black text-emerald-600 dark:text-emerald-400 tabular-nums">
              ₹{computed.grandTotal.toFixed(2)}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl text-xs font-bold bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 transition"
            >
              Cancel
            </button>
            {isEditMode ? (
              <button
                type="button"
                disabled={saving}
                onClick={() => handleSave('edit')}
                className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm disabled:opacity-50 transition"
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
                  className="px-4 py-2 rounded-xl text-xs font-bold bg-slate-800 dark:bg-slate-700 text-white hover:bg-slate-700 disabled:opacity-50 transition"
                >
                  Save Draft
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => handleSave('submit')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-sky-600 hover:bg-sky-700 text-white shadow-sm disabled:opacity-50 transition"
                >
                  {saving ? 'Saving...' : 'Save & Submit'}
                </button>
                {isAdmin && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => handleSave('approve')}
                    className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm disabled:opacity-50 transition"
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

      {/* Inline Quick Create New RAIS SKU Modal (preserves entire purchase bill state) */}
      {quickSkuModal && createPortal(
        <div className="fixed inset-0 z-[95] flex items-center justify-center bg-slate-950/70 backdrop-blur-xs p-3">
          <form
            onSubmit={handleSaveQuickSku}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-2xl w-full max-w-lg overflow-hidden text-slate-900 dark:text-slate-100"
          >
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between bg-emerald-50/70 dark:bg-emerald-950/30">
              <div className="flex items-center gap-2">
                <PackagePlus className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
                <div>
                  <h3 className="text-sm font-black">Create & Link New RAIS SKU</h3>
                  <p className="text-[11px] text-slate-500">Adds product to catalogue (starts at 0 stock; this bill will add qty)</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setQuickSkuModal(null)}
                className="p-1.5 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3 text-xs">
              {quickSkuError && (
                <div className="p-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 font-semibold">
                  {quickSkuError}
                </div>
              )}

              <div>
                <label className="block text-[11px] font-bold text-slate-500 mb-1">Product / SKU Name *</label>
                <input
                  required
                  autoFocus
                  value={quickSkuModal.name}
                  onChange={(e) => setQuickSkuModal((q) => ({ ...q, name: e.target.value }))}
                  placeholder="e.g. McCain Smiles 1.5 KG"
                  className="w-full h-9 px-3 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 font-semibold"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 mb-1">SKU Code *</label>
                  <input
                    required
                    value={quickSkuModal.sku}
                    onChange={(e) => setQuickSkuModal((q) => ({ ...q, sku: e.target.value }))}
                    className="w-full h-9 px-3 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 font-bold uppercase"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 mb-1">Category *</label>
                  <select
                    required
                    value={quickSkuModal.category_id}
                    onChange={(e) => setQuickSkuModal((q) => ({ ...q, category_id: e.target.value }))}
                    className="w-full h-9 px-2.5 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 font-semibold"
                  >
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>{c.name}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 mb-1">Brand *</label>
                  <input
                    required
                    value={quickSkuModal.brand}
                    onChange={(e) => setQuickSkuModal((q) => ({ ...q, brand: e.target.value }))}
                    className="w-full h-9 px-3 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 font-semibold"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 mb-1">Pack Size / Unit *</label>
                  <input
                    required
                    value={quickSkuModal.packaging_unit}
                    onChange={(e) => setQuickSkuModal((q) => ({ ...q, packaging_unit: e.target.value }))}
                    className="w-full h-9 px-3 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 font-semibold"
                  />
                </div>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {PACK_UNIT_PRESETS.map((pu) => (
                  <button
                    key={pu}
                    type="button"
                    onClick={() => setQuickSkuModal((q) => ({ ...q, packaging_unit: pu }))}
                    className={`px-2 py-0.5 rounded text-[10px] font-bold border ${
                      quickSkuModal.packaging_unit === pu
                        ? 'bg-emerald-600 text-white border-emerald-600'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-300 dark:border-slate-700'
                    }`}
                  >
                    {pu}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 mb-1">Buying Cost (₹)</label>
                  <input
                    type="number"
                    step="1"
                    min="0"
                    value={quickSkuModal.purchase_cost}
                    onChange={(e) => setQuickSkuModal((q) => ({ ...q, purchase_cost: e.target.value }))}
                    className="w-full h-9 px-3 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 font-bold"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 mb-1">Selling Rate (₹) *</label>
                  <input
                    type="number"
                    step="1"
                    min="1"
                    required
                    value={quickSkuModal.base_price}
                    onChange={(e) => setQuickSkuModal((q) => ({ ...q, base_price: e.target.value }))}
                    placeholder="e.g. 285"
                    className="w-full h-9 px-3 rounded-lg bg-white dark:bg-slate-900 border-2 border-emerald-400 font-black"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 mb-1">GST %</label>
                  <input
                    type="number"
                    step="1"
                    min="0"
                    value={quickSkuModal.tax_rate}
                    onChange={(e) => setQuickSkuModal((q) => ({ ...q, tax_rate: e.target.value }))}
                    className="w-full h-9 px-3 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700"
                  />
                </div>
              </div>
            </div>

            <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setQuickSkuModal(null)}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-200"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={quickSkuSaving}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-extrabold bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-50"
              >
                <PackagePlus className="w-4 h-4" />
                {quickSkuSaving ? 'Creating...' : 'Create & Link SKU'}
              </button>
            </div>
          </form>
        </div>,
        document.body
      )}
    </div>
  );
};
