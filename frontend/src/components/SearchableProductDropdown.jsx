import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, Search, X } from 'lucide-react';
import { formatProductDisplay, sortProductsByCleanName } from '../utils/productHelpers';

const scoreMatch = (query, product) => {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return 0;
  const pName = String(product?.name || '').toLowerCase();
  const pSku = String(product?.sku || '').toLowerCase();
  const pBrand = String(product?.brand || '').toLowerCase();
  const hay = `${pName} ${pSku} ${pBrand}`;
  if (pName === q || pSku === q) return 1000;
  if (pName.startsWith(q) || pSku.startsWith(q)) return 500;
  if (hay.includes(q)) return 300;
  const tokens = q.split(/[\s/\-_(),.]+/).filter((t) => t.length >= 2);
  if (!tokens.length) return 0;
  let hits = 0;
  for (const tk of tokens) {
    if (hay.includes(tk)) hits += 1;
  }
  return hits ? Math.round((hits / tokens.length) * 200) + hits * 10 : 0;
};

export const SearchableProductDropdown = ({
  products = [],
  value = '',
  onChange,
  placeholder = '-- Search & Choose SKU --',
  className = '',
  dataAttr = undefined,
}) => {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [menuPos, setMenuPos] = useState(null);
  const triggerRef = useRef(null);
  const menuRef = useRef(null);
  const inputRef = useRef(null);

  const selected = useMemo(
    () => products.find((p) => String(p.id) === String(value)) || null,
    [products, value]
  );

  const updatePos = () => {
    if (!triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom;
    const menuMaxH = 300;
    const openUp = spaceBelow < 220 && rect.top > spaceBelow;
    const width = Math.min(window.innerWidth - 24, Math.max(rect.width, 340));
    const left = Math.max(12, Math.min(rect.left, window.innerWidth - width - 12));
    setMenuPos({
      left,
      width,
      top: openUp ? Math.max(12, rect.top - menuMaxH - 6) : rect.bottom + 4,
      maxHeight: Math.min(menuMaxH, openUp ? rect.top - 16 : spaceBelow - 16),
    });
  };

  useEffect(() => {
    if (!open) return;
    updatePos();
    setTimeout(() => inputRef.current?.focus(), 20);
    const onOutside = (e) => {
      if (triggerRef.current?.contains(e.target) || menuRef.current?.contains(e.target)) return;
      setOpen(false);
    };
    const onScrollOrResize = () => updatePos();
    document.addEventListener('mousedown', onOutside);
    window.addEventListener('resize', onScrollOrResize);
    window.addEventListener('scroll', onScrollOrResize, true);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      window.removeEventListener('resize', onScrollOrResize);
      window.removeEventListener('scroll', onScrollOrResize, true);
    };
  }, [open]);

  const filtered = useMemo(() => {
    const sorted = sortProductsByCleanName(products);
    if (!search.trim()) return sorted;
    return sorted
      .map((p) => ({ p, s: scoreMatch(search, p) }))
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s)
      .map((x) => x.p);
  }, [products, search]);

  const displayLabel = selected
    ? (() => {
        const { cleanName, brandName } = formatProductDisplay(selected);
        return `${cleanName}${brandName ? ` (${brandName})` : ''}`;
      })()
    : placeholder;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        data-billing-sku={dataAttr}
        onClick={() => {
          setSearch('');
          setOpen((v) => !v);
        }}
        className={`w-full flex items-center justify-between gap-1.5 bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-left font-medium focus:outline-none focus:border-amber-500 ${
          selected ? 'text-white' : 'text-slate-400'
        } ${className}`}
      >
        <span className="truncate">{displayLabel}</span>
        <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
      </button>

      {open &&
        menuPos &&
        createPortal(
          <div
            ref={menuRef}
            style={{
              position: 'fixed',
              left: `${menuPos.left}px`,
              top: `${menuPos.top}px`,
              width: `${menuPos.width}px`,
              zIndex: 9999,
            }}
            className="bg-slate-900 border border-slate-700 rounded-xl shadow-2xl overflow-hidden flex flex-col"
          >
            <div className="p-2 border-b border-slate-800 flex items-center gap-1.5 bg-slate-950">
              <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <input
                ref={inputRef}
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Type item name, brand, or SKU..."
                className="w-full bg-transparent text-xs text-white placeholder-slate-500 focus:outline-none"
              />
              {search && (
                <button type="button" onClick={() => setSearch('')} className="text-slate-400 hover:text-white">
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
            <div className="overflow-y-auto divide-y divide-slate-800/60" style={{ maxHeight: `${Math.max(160, menuPos.maxHeight - 44)}px` }}>
              {filtered.length === 0 ? (
                <div className="p-3 text-center text-xs text-slate-400">No matching SKUs</div>
              ) : (
                filtered.map((p) => {
                  const { cleanName, brandName } = formatProductDisplay(p);
                  const isSel = String(p.id) === String(value);
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        onChange(p.id);
                        setOpen(false);
                      }}
                      className={`w-full px-3 py-2 text-left text-xs flex items-center justify-between gap-2 hover:bg-slate-800 transition ${
                        isSel ? 'bg-amber-500/15 text-amber-300 font-bold' : 'text-slate-200'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="truncate font-semibold">
                          {cleanName}
                          {brandName ? ` (${brandName})` : ''}
                        </div>
                        <div className="text-[10px] text-slate-400 font-mono">
                          {p.sku} • {p.packaging_unit || 'PKT'} • Stock: {parseFloat(p.current_stock ?? 0)}
                        </div>
                      </div>
                      <span className="font-mono font-bold text-emerald-400 shrink-0">
                        ₹{parseFloat(p.base_price || 0).toFixed(0)}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>,
          document.body
        )}
    </>
  );
};
