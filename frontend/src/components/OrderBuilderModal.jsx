import React, { useState, useEffect, useMemo } from 'react';
import {
  ShoppingBag, Plus, Trash2, X, AlertTriangle, CheckCircle, CheckCircle2,
  MessageSquare, Minus, Sparkles, RefreshCw, Zap, Eye, ArrowLeft, History,
  Clock, Scale
} from 'lucide-react';
import { customerApi, catalogueApi, orderApi, getApiErrorMessage } from '../services/api';
import { SmartProductSearchPicker } from './SmartProductSearchPicker';
import { SearchableCustomerSelect } from './SearchableCustomerSelect';
import { SearchableProductDropdown } from './SearchableProductDropdown';
import { QuickStockInwardModal } from './QuickStockInwardModal';
import { shareOrderOnWhatsApp } from '../utils/whatsappShare';
import { getLocalDateString } from '../utils/dateUtils';
import { emitDataUpdated } from '../utils/eventBus';

const makeBlankItem = () => ({
  product_id: '',
  quantity: 1,
  unit_price: 0,
  tax_rate: 0,
  packaging_unit: '',
  current_stock: 0,
});

export const OrderBuilderModal = ({
  isOpen,
  onClose,
  onOrderCreated,
  preselectedCustomerId,
  initialCustomerId,
  orderToEdit = null,
}) => {
  const isEditMode = Boolean(orderToEdit?.id);
  const effectiveCustomerId = preselectedCustomerId || initialCustomerId;

  const [customers, setCustomers] = useState([]);
  const [products, setProducts] = useState([]);
  const [categories, setCategories] = useState([]);
  const [customerId, setCustomerId] = useState('');
  const [orderDate, setOrderDate] = useState(getLocalDateString());
  const [expectedDeliveryDate, setExpectedDeliveryDate] = useState('');
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [notes, setNotes] = useState('');
  const [items, setItems] = useState([makeBlankItem()]);
  const [loading, setLoading] = useState(false);
  const [initialLoading, setInitialLoading] = useState(false);
  const [error, setError] = useState('');
  const [createdOrder, setCreatedOrder] = useState(null);
  const [showPreview, setShowPreview] = useState(false);
  const [quickStockTarget, setQuickStockTarget] = useState(null);
  const [customerPricingHistory, setCustomerPricingHistory] = useState({});
  const [pricingHistoryLoading, setPricingHistoryLoading] = useState(false);

  // Reserved quantities on the order being edited (so stock check doesn't false-alarm)
  const reservedQtyByPid = useMemo(() => {
    const map = {};
    if (isEditMode && Array.isArray(orderToEdit?.items)) {
      orderToEdit.items.forEach((it) => {
        if (it?.product_id) {
          map[it.product_id] = (map[it.product_id] || 0) + (parseFloat(it.quantity) || 0);
        }
      });
    }
    return map;
  }, [isEditMode, orderToEdit]);

  const selectedCustomerObj = useMemo(
    () => (customers || []).find((c) => c.id === customerId) || null,
    [customers, customerId]
  );

  const handleOpenQuickStockModal = (item, idx) => {
    const prod = products.find((p) => String(p.id) === String(item?.product_id));
    if (!prod) return;
    const curStock = parseFloat(prod.current_stock ?? item.current_stock ?? 0);
    const reserved = reservedQtyByPid[prod.id] || 0;
    const neededQty = parseFloat(item.quantity || 1);
    setQuickStockTarget({
      product: prod,
      neededQty,
      shortfall: Math.max(1, neededQty - Math.max(0, curStock + reserved)),
      currentStock: curStock,
      itemIndex: idx,
    });
  };

  const handleStockUpdated = (updatedProduct, newStock) => {
    if (!updatedProduct) return;
    setProducts((prev) =>
      prev.map((p) => (p.id === updatedProduct.id ? { ...p, current_stock: newStock } : p))
    );
    setItems((prev) =>
      prev.map((it) =>
        String(it.product_id) === String(updatedProduct.id)
          ? { ...it, current_stock: newStock }
          : it
      )
    );
  };

  useEffect(() => {
    if (isOpen) {
      loadInitialData();
    }
  }, [isOpen, effectiveCustomerId, orderToEdit?.id]);

  // Fetch customer's last billed invoice rates whenever customer changes
  useEffect(() => {
    if (!isOpen || !customerId) {
      setCustomerPricingHistory({});
      return;
    }
    let active = true;
    setPricingHistoryLoading(true);
    customerApi.getPricingHistory(customerId)
      .then((map) => {
        if (active) setCustomerPricingHistory(map && typeof map === 'object' ? map : {});
      })
      .catch(() => {
        if (active) setCustomerPricingHistory({});
      })
      .finally(() => {
        if (active) setPricingHistoryLoading(false);
      });
    return () => { active = false; };
  }, [isOpen, customerId]);

  const loadInitialData = async () => {
    setCreatedOrder(null);
    setShowPreview(false);
    setError('');
    setInitialLoading(true);
    try {
      const [custs, prods, cats] = await Promise.all([
        customerApi.list({ limit: 500 }),
        catalogueApi.listProducts({ limit: 200 }),
        catalogueApi.listCategories(true).catch(() => []),
      ]);
      const customerListRaw = Array.isArray(custs) ? custs : (custs?.items || []);
      const customerList = customerListRaw.filter((c) => (c.party_type || 'CUSTOMER') !== 'SUPPLIER');
      const productList = Array.isArray(prods) ? prods : (prods?.items || []);
      setCustomers(customerList);
      setProducts(productList);
      setCategories(Array.isArray(cats) ? cats : (cats?.items || []));

      if (isEditMode && orderToEdit) {
        setCustomerId(orderToEdit.customer_id || '');
        setOrderDate(orderToEdit.order_date || getLocalDateString());
        setExpectedDeliveryDate(orderToEdit.expected_delivery_date || '');
        setDeliveryAddress(orderToEdit.delivery_address || '');
        setNotes(orderToEdit.notes || '');
        if (Array.isArray(orderToEdit.items) && orderToEdit.items.length > 0) {
          setItems(orderToEdit.items.map((itm) => {
            const matched = productList.find((p) => p.id === itm.product_id);
            return {
              product_id: itm.product_id,
              quantity: parseFloat(itm.quantity) || 1,
              unit_price: parseFloat(itm.unit_price) || (matched ? parseFloat(matched.base_price || 0) : 0),
              tax_rate: parseFloat(matched?.tax_rate || 0),
              packaging_unit: itm.packaging_unit || matched?.packaging_unit || 'PKT',
              current_stock: parseFloat(matched?.current_stock || 0),
            };
          }));
        } else {
          setItems([makeBlankItem()]);
        }
      } else {
        setCustomerId(effectiveCustomerId || '');
        setOrderDate(getLocalDateString());
        setExpectedDeliveryDate('');
        setDeliveryAddress('');
        setNotes('');
        setItems([makeBlankItem()]);
      }
    } catch (err) {
      console.error(err);
      setError('Failed to load products or customers. Please retry.');
    } finally {
      setInitialLoading(false);
    }
  };

  const resolveSuggestedRate = (prod) => {
    const hist = customerPricingHistory?.[prod.id];
    if (hist && parseFloat(hist.last_price) > 0) return parseFloat(hist.last_price);
    return parseFloat(prod.base_price || 0);
  };

  const handleProductChange = (index, prodId) => {
    const prod = products.find((p) => p.id === prodId);
    if (!prod) {
      const next = [...items];
      next[index] = makeBlankItem();
      setItems(next);
      return;
    }
    const newItems = [...items];
    newItems[index] = {
      product_id: prod.id,
      quantity: newItems[index].quantity || 1,
      unit_price: resolveSuggestedRate(prod),
      tax_rate: parseFloat(prod.tax_rate || 0),
      packaging_unit: prod.packaging_unit || 'PKT',
      current_stock: parseFloat(prod.current_stock || 0),
    };
    setItems(newItems);
  };

  const handleQuickAddProduct = (prod) => {
    if (!prod) return;
    const existingIdx = items.findIndex((i) => i.product_id === prod.id);
    if (existingIdx >= 0) {
      const newItems = [...items];
      newItems[existingIdx].quantity = (parseFloat(newItems[existingIdx].quantity) || 0) + 1;
      setItems(newItems);
    } else {
      const nextRow = {
        product_id: prod.id,
        quantity: 1,
        unit_price: resolveSuggestedRate(prod),
        tax_rate: parseFloat(prod.tax_rate || 0),
        packaging_unit: prod.packaging_unit || 'PKT',
        current_stock: parseFloat(prod.current_stock || 0),
      };
      if (items.length === 1 && !items[0].product_id) {
        setItems([nextRow]);
      } else {
        setItems([...items, nextRow]);
      }
    }
  };

  const handleAdjustQuantity = (index, delta) => {
    const newItems = [...items];
    const currentQty = parseFloat(newItems[index].quantity) || 0;
    newItems[index].quantity = Math.max(1, currentQty + delta);
    setItems(newItems);
  };

  const handleQuantityChange = (index, qty) => {
    const newItems = [...items];
    newItems[index].quantity = qty === '' ? '' : parseFloat(qty) || 0;
    setItems(newItems);
  };

  const handleUnitPriceChange = (index, val) => {
    const newItems = [...items];
    newItems[index].unit_price = val === '' ? '' : parseFloat(val);
    setItems(newItems);
  };

  const handleAddItem = () => {
    setItems([...items, makeBlankItem()]);
  };

  const handleRemoveItem = (index) => {
    if (items.length <= 1) {
      setItems([makeBlankItem()]);
      return;
    }
    setItems(items.filter((_, i) => i !== index));
  };

  const quantitiesByProductId = useMemo(() => {
    const map = {};
    items.forEach((itm) => {
      if (itm.product_id) {
        map[itm.product_id] = (map[itm.product_id] || 0) + (parseFloat(itm.quantity) || 0);
      }
    });
    return map;
  }, [items]);

  // Live totals: Subtotal, Dispatch Weight (KG), and Admin-visible Est. Margin
  const totals = useMemo(() => {
    let subtotal = 0;
    let weightKg = 0;
    let totalCost = 0;
    let hasMissingCost = false;
    let activeCount = 0;
    let belowCostCount = 0;

    items.forEach((itm) => {
      const qty = parseFloat(itm.quantity) || 0;
      const rate = parseFloat(itm.unit_price) || 0;
      subtotal += qty * rate;

      if (!itm.product_id || qty <= 0) return;
      activeCount++;
      const prod = products.find((p) => p.id === itm.product_id);
      const raw = `${prod?.packaging_unit || itm.packaging_unit || ''} ${prod?.name || ''}`.toUpperCase();
      let mult = 1.0;
      if (/TISSUE|BOX|BUCKET|CONTAINER|CUP|NOS\b|ROLL|SERVICE/i.test(raw) && !/KG/i.test(raw)) {
        mult = 0;
      } else {
        const kg = raw.match(/(\d+(?:\.\d+)?)\s*(?:KG|KGS)/);
        if (kg) mult = parseFloat(kg[1]);
        else {
          const gm = raw.match(/(\d+(?:\.\d+)?)\s*(?:GM|GMS|G)\b/);
          if (gm) mult = parseFloat(gm[1]) / 1000.0;
        }
      }
      weightKg += qty * mult;

      const cost = parseFloat(prod?.landed_cost || prod?.purchase_cost || 0);
      if (cost > 0) {
        totalCost += qty * cost;
        if (rate > 0 && rate < cost) belowCostCount++;
      } else {
        hasMissingCost = true;
      }
    });

    const estProfit = subtotal - totalCost;
    const estMarginPct = !hasMissingCost && subtotal > 0 && activeCount > 0
      ? ((estProfit / subtotal) * 100).toFixed(1)
      : '--';

    return {
      subtotal,
      weightKg: weightKg.toFixed(1),
      estProfit,
      estMarginPct,
      hasMissingCost,
      belowCostCount,
      activeCount,
    };
  }, [items, products]);

  const validateBeforeSave = () => {
    if (!customerId) {
      setError('Please select a customer.');
      return false;
    }
    if (items.some((i) => !i.product_id || !(parseFloat(i.quantity) > 0))) {
      setError('All items must have a selected product and quantity > 0.');
      return false;
    }
    if (items.some((i) => !(parseFloat(i.unit_price) > 0))) {
      setError('All items must have a unit rate greater than ₹0.');
      return false;
    }
    setError('');
    return true;
  };

  const handleOpenPreview = () => {
    if (validateBeforeSave()) setShowPreview(true);
  };

  const handleSubmit = async (status = 'CONFIRMED', andShareWhatsApp = false) => {
    if (!validateBeforeSave()) return;
    setLoading(true);
    try {
      const payload = {
        customer_id: customerId,
        status,
        order_date: orderDate,
        expected_delivery_date: expectedDeliveryDate || null,
        delivery_address: deliveryAddress.trim() || null,
        notes: notes.trim() || null,
        items: (items || []).map((i) => ({
          product_id: i.product_id,
          quantity: parseFloat(i.quantity),
          unit_price: parseFloat(i.unit_price),
        })),
      };

      const res = isEditMode
        ? await orderApi.update(orderToEdit.id, payload)
        : await orderApi.create(payload);

      setCreatedOrder(res);
      setShowPreview(false);
      setError('');
      try {
        emitDataUpdated(isEditMode ? 'order-updated' : 'order-created', { order: res });
        if (onOrderCreated) onOrderCreated(res);
        if (andShareWhatsApp) {
          shareOrderOnWhatsApp({
            order: res,
            customer: selectedCustomerObj,
            items,
            products,
          });
        }
      } catch (sideErr) {
        console.warn('Post-order side-effect warning:', sideErr);
      }
    } catch (err) {
      setError(getApiErrorMessage(err, isEditMode ? 'Failed to update order.' : 'Failed to create order.'));
    } finally {
      setLoading(false);
    }
  };

  if (!isOpen) return null;

  const custDue = parseFloat(selectedCustomerObj?.outstanding_balance || 0);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2.5 sm:p-4 bg-slate-950/75 backdrop-blur-sm">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 w-full max-w-4xl max-h-[92vh] flex flex-col rounded-2xl shadow-2xl overflow-hidden">

        {/* Header */}
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between bg-slate-50 dark:bg-slate-950/60 shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
              <ShoppingBag className="w-4.5 h-4.5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <span>{isEditMode ? `Edit Order ${orderToEdit.order_number}` : 'New Order'}</span>
                {showPreview && (
                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-700 dark:text-amber-300 border border-amber-500/30 uppercase font-extrabold">
                    Preview
                  </span>
                )}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {showPreview
                  ? 'Review booking details before saving & reserving stock'
                  : 'Order booking, customer rates & stock check'}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            title="Close"
            aria-label="Close"
            className="text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white p-1.5 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        {initialLoading ? (
          <div className="p-12 flex flex-col items-center justify-center gap-3 text-slate-400">
            <RefreshCw className="w-7 h-7 animate-spin text-amber-500" />
            <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">Loading catalogue products &amp; outlets...</p>
          </div>
        ) : createdOrder ? (
          /* Success Screen (now properly visible after saving!) */
          <div className="p-8 flex flex-col items-center justify-center text-center space-y-4 my-auto">
            <div className="w-16 h-16 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-600 dark:text-emerald-400">
              <CheckCircle2 className="w-8 h-8" />
            </div>
            <h3 className="text-lg font-bold text-slate-900 dark:text-white">
              Order #{createdOrder.order_number} {isEditMode ? 'Updated' : createdOrder.status === 'PENDING' ? 'Saved (Pending)' : 'Confirmed'}!
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Total Value: <b className="text-amber-600 dark:text-amber-400 font-mono">₹{parseFloat(createdOrder.total_amount || totals.subtotal).toFixed(2)}</b>
              {' '}| Booked for <strong>{selectedCustomerObj?.business_name || createdOrder.customer_name || 'Customer'}</strong>
            </p>
            <p className="text-[11px] text-slate-500 font-mono">
              Date: {createdOrder.order_date} • Expected Delivery: {createdOrder.expected_delivery_date || 'Same-Day / Next Morning'}
            </p>

            <div className="flex flex-wrap items-center justify-center gap-2.5 pt-4">
              <button
                type="button"
                onClick={() => shareOrderOnWhatsApp({
                  order: createdOrder,
                  customer: selectedCustomerObj,
                  items,
                  products,
                })}
                className="flex items-center gap-2 px-5 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl font-bold text-xs uppercase tracking-wider shadow-lg shadow-emerald-600/20"
              >
                <MessageSquare className="w-4 h-4" />
                <span>Share on WhatsApp</span>
              </button>
              {!isEditMode && (
                <button
                  type="button"
                  onClick={() => {
                    setCreatedOrder(null);
                    setShowPreview(false);
                    setItems([makeBlankItem()]);
                    setNotes('');
                  }}
                  className="px-4 py-2.5 bg-slate-200 hover:bg-slate-300 text-slate-800 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 rounded-xl font-bold text-xs uppercase tracking-wider"
                >
                  Create Another Order
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                className="px-5 py-2.5 bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-xl font-black text-xs uppercase tracking-wider shadow-md"
              >
                Done
              </button>
            </div>
          </div>
        ) : showPreview ? (
          /* Preview / Review Step before Confirming */
          <div className="p-4 sm:p-6 space-y-4 overflow-y-auto flex-1 text-xs">
            {error && (
              <div className="p-3 bg-rose-500/10 border border-rose-500/30 text-rose-600 dark:text-rose-400 rounded-xl font-semibold">
                {error}
              </div>
            )}

            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <span className="text-[10px] font-bold uppercase text-slate-500 block">Customer</span>
                <span className="font-bold text-sm text-slate-900 dark:text-white">{selectedCustomerObj?.business_name || 'Customer'}</span>
                {selectedCustomerObj?.phone && (
                  <span className="text-[11px] font-mono text-slate-500 block">{selectedCustomerObj.phone}</span>
                )}
              </div>
              <div>
                <span className="text-[10px] font-bold uppercase text-slate-500 block">Order / Delivery Date</span>
                <span className="font-mono font-bold text-slate-800 dark:text-slate-200 block">
                  {orderDate} → {expectedDeliveryDate || 'Same-Day'}
                </span>
                {custDue > 0 && (
                  <span className="text-[10px] font-bold text-rose-600 dark:text-rose-400">
                    Current Ledger Due: ₹{custDue.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                  </span>
                )}
              </div>
              <div>
                <span className="text-[10px] font-bold uppercase text-slate-500 block">Delivery Address</span>
                <span className="text-slate-700 dark:text-slate-300">
                  {deliveryAddress.trim() || selectedCustomerObj?.address_line1 || 'Standard route'}
                </span>
              </div>
            </div>

            <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-100 dark:bg-slate-950 text-slate-600 dark:text-slate-400 uppercase text-[10px] font-bold">
                  <tr>
                    <th className="py-2 px-3">#</th>
                    <th className="py-2 px-3">Item</th>
                    <th className="py-2 px-3 text-center">Qty</th>
                    <th className="py-2 px-3 text-right">Rate (₹)</th>
                    <th className="py-2 px-3 text-right">Total (₹)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {items.map((itm, i) => {
                    const prod = products.find((p) => p.id === itm.product_id);
                    const qty = parseFloat(itm.quantity) || 0;
                    const rate = parseFloat(itm.unit_price) || 0;
                    const cost = parseFloat(prod?.landed_cost || prod?.purchase_cost || 0);
                    const isBelowCost = cost > 0 && rate < cost;
                    return (
                      <tr key={i} className={isBelowCost ? 'bg-rose-500/5' : 'bg-white dark:bg-slate-900'}>
                        <td className="py-2 px-3 font-mono text-slate-500">{i + 1}</td>
                        <td className="py-2 px-3">
                          <div className="font-bold text-slate-900 dark:text-white">{prod?.name || 'Item'}</div>
                          <div className="text-[10px] text-slate-500">
                            {itm.packaging_unit || prod?.packaging_unit || 'PKT'}
                            {isBelowCost && (
                              <span className="ml-2 text-rose-600 dark:text-rose-400 font-bold">
                                ⚠ Below cost (₹{cost.toFixed(2)})
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-2 px-3 text-center font-mono font-bold text-slate-900 dark:text-white">{qty}</td>
                        <td className="py-2 px-3 text-right font-mono text-slate-700 dark:text-slate-300">₹{rate.toFixed(2)}</td>
                        <td className="py-2 px-3 text-right font-mono font-bold text-slate-900 dark:text-amber-400">₹{(qty * rate).toFixed(2)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {notes.trim() && (
              <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 text-amber-900 dark:text-amber-200">
                <strong>Note:</strong> {notes}
              </div>
            )}

            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 font-mono">
              <div className="flex items-center gap-4 text-xs">
                <span className="text-slate-600 dark:text-slate-400 flex items-center gap-1">
                  <Scale className="w-3.5 h-3.5 text-amber-500" />
                  <strong className="text-slate-900 dark:text-white">{totals.weightKg} KG</strong>
                </span>
                <span className="text-slate-600 dark:text-slate-400">
                  Est. Margin:{' '}
                  <strong className={
                    totals.estMarginPct === '--'
                      ? 'text-slate-400'
                      : parseFloat(totals.estMarginPct) < 0
                        ? 'text-rose-500'
                        : parseFloat(totals.estMarginPct) < 10
                          ? 'text-amber-500'
                          : 'text-emerald-600 dark:text-emerald-400'
                  }>
                    {totals.estMarginPct === '--' ? '--' : `${totals.estMarginPct}%`}
                  </strong>
                </span>
              </div>
              <div className="text-right">
                <span className="text-[10px] font-sans uppercase font-bold text-slate-500 block">Total Order Value</span>
                <span className="text-lg font-black text-amber-600 dark:text-amber-400">₹{totals.subtotal.toFixed(2)}</span>
              </div>
            </div>

            {totals.belowCostCount > 0 && (
              <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-700 dark:text-rose-300 flex items-center gap-2 font-semibold">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{totals.belowCostCount} item(s) are priced below landed cost. Double-check before confirming.</span>
              </div>
            )}

            <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setShowPreview(false)}
                className="flex items-center gap-1.5 px-4 py-2.5 bg-slate-200 hover:bg-slate-300 text-slate-800 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 font-bold rounded-lg uppercase tracking-wider text-xs"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back to Edit</span>
              </button>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => handleSubmit('PENDING', false)}
                  className="flex items-center gap-1.5 px-3.5 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 dark:border-slate-700 font-bold rounded-lg uppercase tracking-wider text-xs disabled:opacity-50"
                >
                  <Clock className="w-3.5 h-3.5" />
                  <span>Save Pending</span>
                </button>
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => handleSubmit('CONFIRMED', true)}
                  className="flex items-center gap-1.5 px-4 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white font-bold rounded-lg uppercase tracking-wider text-xs disabled:opacity-50"
                >
                  <MessageSquare className="w-3.5 h-3.5" />
                  <span>{isEditMode ? 'Update & WhatsApp' : 'Confirm & WhatsApp'}</span>
                </button>
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => handleSubmit('CONFIRMED', false)}
                  className="px-5 py-2.5 bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-black rounded-lg uppercase tracking-wider text-xs shadow-md"
                >
                  {loading ? 'Saving...' : isEditMode ? 'Save Changes' : 'Confirm Order'}
                </button>
              </div>
            </div>
          </div>
        ) : (
          /* Edit / Create Form */
          <div className="p-4 sm:p-5 space-y-4 text-xs overflow-y-auto flex-1 custom-scrollbar">
            {error && (
              <div className="p-3 bg-rose-500/10 border border-rose-500/30 text-rose-600 dark:text-rose-400 rounded-xl font-semibold">
                {error}
              </div>
            )}

            {/* Customer & Dates */}
            <div className="space-y-3">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400 text-xs">
                    Customer *
                  </label>
                  {selectedCustomerObj && (
                    <div className="flex items-center gap-2 text-[11px] font-mono">
                      {pricingHistoryLoading && <span className="text-slate-400">Loading past rates…</span>}
                      {custDue > 0 && (
                        <span className="px-2 py-0.5 rounded-full bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/30 font-bold">
                          Due: ₹{custDue.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                        </span>
                      )}
                    </div>
                  )}
                </div>
                <SearchableCustomerSelect
                  customers={customers}
                  selectedCustomerId={customerId}
                  onSelectCustomer={(id) => {
                    setCustomerId(id);
                    const c = customers.find((x) => x.id === id);
                    if (c?.address_line1 && !deliveryAddress) setDeliveryAddress(c.address_line1);
                  }}
                  required
                  placeholder="-- Click to Search & Select Customer --"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <div>
                  <label className="block font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400 mb-1 text-[11px]">
                    Order Date
                  </label>
                  <input
                    type="date"
                    value={orderDate}
                    onChange={(e) => setOrderDate(e.target.value)}
                    className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-lg px-2.5 py-2 text-xs text-slate-900 dark:text-slate-200 focus:outline-none focus:border-amber-500 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400 mb-1 text-[11px]">
                    Delivery Date
                  </label>
                  <input
                    type="date"
                    value={expectedDeliveryDate}
                    onChange={(e) => setExpectedDeliveryDate(e.target.value)}
                    className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-lg px-2.5 py-2 text-xs text-slate-900 dark:text-slate-200 focus:outline-none focus:border-amber-500 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400 mb-1 text-[11px]">
                    Delivery Address (Opt)
                  </label>
                  <input
                    type="text"
                    value={deliveryAddress}
                    onChange={(e) => setDeliveryAddress(e.target.value)}
                    placeholder="Kitchen / shop address"
                    className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-lg px-2.5 py-2 text-xs text-slate-900 dark:text-slate-200 focus:outline-none focus:border-amber-500"
                  />
                </div>
              </div>
            </div>

            {/* Smart Product Search & Instant Picker */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <h3 className="text-xs font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400 flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Add Products</span>
                </h3>
              </div>
              <SmartProductSearchPicker
                products={products}
                categories={categories}
                onSelectProduct={handleQuickAddProduct}
                quantitiesByProductId={quantitiesByProductId}
              />
            </div>

            {/* Product Items */}
            <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
              <div className="flex items-center justify-between">
                <label className="font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                  Booked Line Items ({items?.length || 0})
                </label>
                <button
                  type="button"
                  onClick={handleAddItem}
                  className="flex items-center gap-1 text-xs text-amber-600 dark:text-amber-400 hover:text-amber-500 font-bold"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Blank Row</span>
                </button>
              </div>

              <div className="space-y-2">
                {(items || []).map((item, idx) => {
                  const selProd = products.find((p) => p.id === item.product_id);
                  const totalReqForSku = item.product_id ? (quantitiesByProductId[item.product_id] || 0) : 0;
                  const reserved = item.product_id ? (reservedQtyByPid[item.product_id] || 0) : 0;
                  const availStock = parseFloat(selProd?.current_stock ?? item.current_stock ?? 0) + reserved;
                  const isStockLow = Boolean(item.product_id) && totalReqForSku > availStock;
                  const unitPriceVal = parseFloat(item.unit_price) || 0;
                  const qtyVal = parseFloat(item.quantity) || 0;
                  const landedCost = parseFloat(selProd?.landed_cost || selProd?.purchase_cost || 0);
                  const isBelowCost = Boolean(selProd) && unitPriceVal > 0 && landedCost > 0 && unitPriceVal < landedCost;
                  const lastHist = item.product_id ? customerPricingHistory?.[item.product_id] : null;
                  const lastPrice = lastHist ? parseFloat(lastHist.last_price) : null;
                  const matchesLastPrice = lastPrice !== null && Math.abs(unitPriceVal - lastPrice) < 0.01;

                  return (
                    <div key={idx} className={`p-3 rounded-xl border space-y-2 ${
                      isBelowCost
                        ? 'bg-rose-500/5 border-rose-500/40'
                        : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800'
                    }`}>
                      {/* Desktop grid */}
                      <div className="hidden sm:grid grid-cols-12 gap-2 items-start">
                        <div className="col-span-5">
                          <SearchableProductDropdown
                            products={products}
                            value={item.product_id}
                            dataAttr={idx}
                            placeholder="-- Search & Choose SKU --"
                            onChange={(prodId) => handleProductChange(idx, prodId)}
                          />
                        </div>

                        <div className="col-span-2">
                          <div className="flex items-center justify-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleAdjustQuantity(idx, -1)}
                              className="w-7 h-7 rounded-lg bg-slate-200 hover:bg-slate-300 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 flex items-center justify-center shrink-0 border border-slate-300 dark:border-slate-700"
                            >
                              <Minus className="w-3 h-3" />
                            </button>
                            <input
                              type="number"
                              min="0.1"
                              step="any"
                              value={item.quantity}
                              onChange={(e) => handleQuantityChange(idx, e.target.value)}
                              className={`w-full min-w-[34px] bg-white dark:bg-slate-900 border rounded-lg py-1.5 text-xs text-center font-bold font-mono focus:outline-none ${
                                isStockLow
                                  ? 'border-rose-500 text-rose-600 dark:text-rose-400'
                                  : 'border-slate-300 dark:border-slate-800 text-amber-600 dark:text-amber-400 focus:border-amber-500'
                              }`}
                            />
                            <button
                              type="button"
                              onClick={() => handleAdjustQuantity(idx, 1)}
                              className="w-7 h-7 rounded-lg bg-slate-200 hover:bg-slate-300 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 flex items-center justify-center shrink-0 border border-slate-300 dark:border-slate-700"
                            >
                              <Plus className="w-3 h-3" />
                            </button>
                          </div>
                        </div>

                        <div className="col-span-2">
                          <div className="relative">
                            <span className="absolute left-2 top-1.5 text-xs text-slate-400 font-mono">₹</span>
                            <input
                              type="number"
                              min="0"
                              step="any"
                              value={item.unit_price}
                              onChange={(e) => handleUnitPriceChange(idx, e.target.value)}
                              placeholder="Rate"
                              className={`w-full bg-white dark:bg-slate-900 border rounded-lg pl-5 pr-2 py-1.5 text-xs text-right font-mono font-bold focus:outline-none ${
                                isBelowCost
                                  ? 'border-rose-500 text-rose-600 dark:text-rose-300'
                                  : 'border-slate-300 dark:border-slate-800 text-slate-900 dark:text-slate-100 focus:border-amber-500'
                              }`}
                            />
                          </div>
                          {lastPrice !== null && (
                            <div className="flex justify-end mt-1">
                              <button
                                type="button"
                                onClick={() => handleUnitPriceChange(idx, lastPrice)}
                                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[9px] font-mono font-bold border transition-colors ${
                                  matchesLastPrice
                                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border-emerald-500/30'
                                    : 'bg-sky-500/10 text-sky-700 dark:text-sky-300 border-sky-500/30 hover:bg-sky-500/20 cursor-pointer'
                                }`}
                                title={`Last billed on ${lastHist.invoice_number} (${lastHist.invoice_date}). Click to apply.`}
                              >
                                <History className="w-2.5 h-2.5" />
                                <span>Last: ₹{lastPrice.toFixed(2)}</span>
                              </button>
                            </div>
                          )}
                        </div>

                        <div className="col-span-2 text-right pt-1.5">
                          <span className="font-mono font-black text-slate-900 dark:text-amber-400 text-xs">
                            ₹{(qtyVal * unitPriceVal).toFixed(2)}
                          </span>
                        </div>

                        <div className="col-span-1 text-right pt-0.5">
                          <button
                            type="button"
                            onClick={() => handleRemoveItem(idx)}
                            className="text-slate-400 hover:text-rose-500 p-1"
                            title="Remove row"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>

                      {/* Mobile stacked view */}
                      <div className="sm:hidden space-y-2">
                        <div className="flex items-center gap-2">
                          <div className="flex-1 min-w-0">
                            <SearchableProductDropdown
                              products={products}
                              value={item.product_id}
                              placeholder="-- Search & Choose SKU --"
                              onChange={(prodId) => handleProductChange(idx, prodId)}
                            />
                          </div>
                          <button
                            type="button"
                            onClick={() => handleRemoveItem(idx)}
                            className="p-2 text-slate-500 hover:text-rose-500 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-800 rounded-lg shrink-0"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleAdjustQuantity(idx, -1)}
                              className="w-8 h-8 rounded-lg bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center justify-center border border-slate-300 dark:border-slate-700"
                            >
                              <Minus className="w-3.5 h-3.5" />
                            </button>
                            <input
                              type="number"
                              min="0.1"
                              step="any"
                              value={item.quantity}
                              onChange={(e) => handleQuantityChange(idx, e.target.value)}
                              className="w-12 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-800 rounded-lg py-1 text-xs text-center font-bold font-mono text-amber-600 dark:text-amber-400"
                            />
                            <button
                              type="button"
                              onClick={() => handleAdjustQuantity(idx, 1)}
                              className="w-8 h-8 rounded-lg bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center justify-center border border-slate-300 dark:border-slate-700"
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                          </div>
                          <div className="relative w-24">
                            <span className="absolute left-2 top-1.5 text-[11px] text-slate-400 font-mono">₹</span>
                            <input
                              type="number"
                              min="0"
                              step="any"
                              value={item.unit_price}
                              onChange={(e) => handleUnitPriceChange(idx, e.target.value)}
                              className="w-full bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-800 rounded-lg pl-5 pr-1.5 py-1 text-xs text-right font-mono font-bold text-slate-900 dark:text-white"
                            />
                          </div>
                          <div className="text-right min-w-[68px]">
                            <span className="font-mono font-black text-amber-600 dark:text-amber-400 text-xs">
                              ₹{(qtyVal * unitPriceVal).toFixed(2)}
                            </span>
                          </div>
                        </div>
                        {lastPrice !== null && (
                          <button
                            type="button"
                            onClick={() => handleUnitPriceChange(idx, lastPrice)}
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[9px] font-mono font-bold bg-sky-500/10 text-sky-700 dark:text-sky-300 border border-sky-500/30"
                          >
                            <History className="w-2.5 h-2.5" />
                            <span>Apply Last Invoice Rate: ₹{lastPrice.toFixed(2)}</span>
                          </button>
                        )}
                      </div>

                      {/* Footer metadata: Pack, Cost alert & Stock */}
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] pt-1 border-t border-slate-200 dark:border-slate-900">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-slate-500 dark:text-slate-400">
                            Pack: <span className="text-slate-700 dark:text-slate-300 font-semibold">{item.packaging_unit || 'PKT'}</span>
                          </span>
                          {isBelowCost && (
                            <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/30 flex items-center gap-1">
                              <AlertTriangle className="w-2.5 h-2.5" />
                              <span>Below Cost (₹{landedCost.toFixed(2)})</span>
                            </span>
                          )}
                        </div>
                        {item.product_id && (isStockLow ? (
                          <div className="flex items-center gap-2">
                            <span className="text-amber-600 dark:text-amber-400 font-bold flex items-center gap-1">
                              <AlertTriangle className="w-3 h-3" />
                              <span>Low stock ({availStock} avail)</span>
                            </span>
                            <button
                              type="button"
                              onClick={() => handleOpenQuickStockModal(item, idx)}
                              className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-md bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-700 dark:text-amber-300 font-bold text-[10px]"
                            >
                              <Zap className="w-2.5 h-2.5" />
                              <span>+Stock</span>
                            </button>
                          </div>
                        ) : (
                          <span className="text-emerald-600 dark:text-emerald-400 font-semibold flex items-center gap-1">
                            <CheckCircle className="w-3 h-3" />
                            <span>In Stock ({availStock} available)</span>
                          </span>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Notes */}
            <div>
              <label className="block font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400 mb-1">
                Order Notes &amp; Delivery Instructions
              </label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="e.g. Urgent morning delivery to restaurant kitchen"
                className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-lg px-3 py-2 text-xs text-slate-900 dark:text-slate-200 focus:outline-none focus:border-amber-500"
              />
            </div>

            {/* Summary Bar */}
            <div className="p-3.5 bg-slate-50 dark:bg-slate-950 rounded-xl border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs font-mono">
              <div className="flex items-center gap-4 flex-wrap">
                <span className="text-slate-500 dark:text-slate-400 flex items-center gap-1">
                  <Scale className="w-3.5 h-3.5 text-amber-500" />
                  <strong className="text-slate-900 dark:text-slate-200">{totals.weightKg} KG</strong>
                </span>
                <span className="text-slate-500 dark:text-slate-400">
                  Est. Margin:{' '}
                  <strong className={
                    totals.estMarginPct === '--'
                      ? 'text-slate-400'
                      : parseFloat(totals.estMarginPct) < 0
                        ? 'text-rose-500'
                        : parseFloat(totals.estMarginPct) < 10
                          ? 'text-amber-500'
                          : 'text-emerald-600 dark:text-emerald-400'
                  }>
                    {totals.estMarginPct === '--' ? '--' : `${totals.estMarginPct}%`}
                  </strong>
                </span>
              </div>
              <div>
                <span className="text-slate-500 dark:text-slate-400">Total Order Value: </span>
                <span className="text-base font-black text-amber-600 dark:text-amber-400">₹{totals.subtotal.toFixed(2)}</span>
              </div>
            </div>

            {/* Footer actions */}
            <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2.5 bg-slate-200 hover:bg-slate-300 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-300 font-bold rounded-lg uppercase tracking-wider text-xs"
              >
                Cancel
              </button>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleOpenPreview}
                  className="flex items-center gap-1.5 px-3.5 py-2.5 bg-blue-600/10 hover:bg-blue-600/20 text-blue-700 dark:text-blue-300 border border-blue-500/30 font-bold rounded-lg uppercase tracking-wider text-xs"
                >
                  <Eye className="w-3.5 h-3.5" />
                  <span>Preview</span>
                </button>
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => handleSubmit('PENDING', false)}
                  className="flex items-center gap-1.5 px-3.5 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 dark:border-slate-700 font-bold rounded-lg uppercase tracking-wider text-xs disabled:opacity-50"
                >
                  <Clock className="w-3.5 h-3.5" />
                  <span>Save Pending</span>
                </button>
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => handleSubmit('CONFIRMED', true)}
                  className="flex items-center gap-1.5 px-4 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white font-bold rounded-lg uppercase tracking-wider text-xs disabled:opacity-50"
                >
                  <MessageSquare className="w-3.5 h-3.5" />
                  <span>{isEditMode ? 'Save & WhatsApp' : 'Confirm & WhatsApp'}</span>
                </button>
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => handleSubmit('CONFIRMED', false)}
                  className="px-5 py-2.5 bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-black rounded-lg uppercase tracking-wider text-xs shadow-md"
                >
                  {loading ? 'Saving...' : isEditMode ? 'Save Changes' : 'Confirm Order'}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      <QuickStockInwardModal
        isOpen={Boolean(quickStockTarget)}
        target={quickStockTarget}
        onClose={() => setQuickStockTarget(null)}
        onStockUpdated={handleStockUpdated}
      />
    </div>
  );
};
