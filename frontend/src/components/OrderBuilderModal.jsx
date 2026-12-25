import React, { useState, useEffect, useMemo } from 'react';
import { ShoppingBag, Plus, Trash2, X, AlertTriangle, CheckCircle, CheckCircle2, Calculator, MessageSquare, Minus, Sparkles, RefreshCw, Zap } from 'lucide-react';
import { customerApi, catalogueApi, orderApi, getApiErrorMessage } from '../services/api';
import { SmartProductSearchPicker } from './SmartProductSearchPicker';
import { SearchableCustomerSelect } from './SearchableCustomerSelect';
import { QuickStockInwardModal } from './QuickStockInwardModal';
import { shareOrderOnWhatsApp } from '../utils/whatsappShare';
import { formatProductDisplay, sortProductsByCleanName } from '../utils/productHelpers';
import { getLocalDateString } from '../utils/dateUtils';
import { emitDataUpdated } from '../utils/eventBus';

export const OrderBuilderModal = ({ isOpen, onClose, onOrderCreated, preselectedCustomerId, initialCustomerId }) => {
  const effectiveCustomerId = preselectedCustomerId || initialCustomerId;
  const [customers, setCustomers] = useState([]);
  const [products, setProducts] = useState([]);
  const [categories, setCategories] = useState([]);
  const [customerId, setCustomerId] = useState('');
  const [orderDate, setOrderDate] = useState(getLocalDateString());
  const [expectedDeliveryDate, setExpectedDeliveryDate] = useState('');
  const [notes, setNotes] = useState('');
  const [items, setItems] = useState([
    { product_id: '', quantity: 1, unit_price: 0, tax_rate: 0, packaging_unit: '', current_stock: 0 }
  ]);
  const [loading, setLoading] = useState(false);
  const [initialLoading, setInitialLoading] = useState(false);
  const [error, setError] = useState('');
  const [createdOrder, setCreatedOrder] = useState(null);
  const [quickStockTarget, setQuickStockTarget] = useState(null);

  const handleOpenQuickStockModal = (item, idx) => {
    const prod = products.find((p) => String(p.id) === String(item?.product_id));
    if (!prod) return;
    const curStock = parseFloat(prod.current_stock ?? item.current_stock ?? 0);
    const neededQty = parseFloat(item.quantity || 1);
    setQuickStockTarget({
      product: prod,
      neededQty,
      shortfall: Math.max(1, neededQty - Math.max(0, curStock)),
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
  }, [isOpen, effectiveCustomerId]);

  const loadInitialData = async () => {
    setCreatedOrder(null);
    setInitialLoading(true);
    try {
      const [custs, prods, cats] = await Promise.all([
        customerApi.list({ limit: 500 }),
        catalogueApi.listProducts({ limit: 200 }),
        catalogueApi.listCategories(true).catch(() => [])
      ]);
      const customerListRaw = Array.isArray(custs) ? custs : (custs?.items || []);
      const customerList = customerListRaw.filter(c => (c.party_type || 'CUSTOMER') !== 'SUPPLIER');
      const productList = Array.isArray(prods) ? prods : (prods?.items || []);
      setCustomers(customerList);
      setProducts(productList);
      setCategories(Array.isArray(cats) ? cats : (cats?.items || []));

      if (effectiveCustomerId) {
        setCustomerId(effectiveCustomerId);
      } else {
        setCustomerId('');
      }

      setItems([
        {
          product_id: '',
          quantity: 1,
          unit_price: 0,
          tax_rate: 0,
          packaging_unit: '',
          current_stock: 0
        }
      ]);
    } catch (err) {
      console.error(err);
    } finally {
      setInitialLoading(false);
    }
  };

  const handleProductChange = (index, prodId) => {
    const prod = products.find(p => p.id === prodId);
    if (!prod) return;

    const newItems = [...items];
    newItems[index] = {
      product_id: prod.id,
      quantity: newItems[index].quantity || 1,
      unit_price: parseFloat(prod.base_price),
      tax_rate: parseFloat(prod.tax_rate || 0),
      packaging_unit: prod.packaging_unit || 'PKT',
      current_stock: parseFloat(prod.current_stock || 0)
    };
    setItems(newItems);
  };

  const handleQuickAddProduct = (prod) => {
    if (!prod) return;
    const existingIdx = items.findIndex(i => i.product_id === prod.id);
    if (existingIdx >= 0) {
      const newItems = [...items];
      newItems[existingIdx].quantity = (parseFloat(newItems[existingIdx].quantity) || 0) + 1;
      setItems(newItems);
    } else {
      if (items.length === 1 && !items[0].product_id) {
        setItems([
          {
            product_id: prod.id,
            quantity: 1,
            unit_price: parseFloat(prod.base_price || 0),
            tax_rate: parseFloat(prod.tax_rate || 0),
            packaging_unit: prod.packaging_unit || 'PKT',
            current_stock: parseFloat(prod.current_stock || 0)
          }
        ]);
      } else {
        setItems([
          ...items,
          {
            product_id: prod.id,
            quantity: 1,
            unit_price: parseFloat(prod.base_price || 0),
            tax_rate: parseFloat(prod.tax_rate || 0),
            packaging_unit: prod.packaging_unit || 'PKT',
            current_stock: parseFloat(prod.current_stock || 0)
          }
        ]);
      }
    }
  };

  const handleAdjustQuantity = (index, delta) => {
    const newItems = [...items];
    const currentQty = parseFloat(newItems[index].quantity) || 0;
    const nextQty = Math.max(1, currentQty + delta);
    newItems[index].quantity = nextQty;
    setItems(newItems);
  };

  const quantitiesByProductId = useMemo(() => {
    const map = {};
    items.forEach(itm => {
      if (itm.product_id) {
        map[itm.product_id] = (map[itm.product_id] || 0) + (parseFloat(itm.quantity) || 0);
      }
    });
    return map;
  }, [items]);

  const handleQuantityChange = (index, qty) => {
    const newItems = [...items];
    newItems[index].quantity = parseFloat(qty) || 0;
    setItems(newItems);
  };

  const handleAddItem = () => {
    setItems([
      ...items,
      {
        product_id: '',
        quantity: 1,
        unit_price: 0,
        tax_rate: 0,
        packaging_unit: '',
        current_stock: 0
      }
    ]);
  };

  const handleRemoveItem = (index) => {
    if (items.length <= 1) {
      setItems([{ product_id: '', quantity: 1, unit_price: 0, tax_rate: 0, packaging_unit: '', current_stock: 0 }]);
      return;
    }
    setItems(items.filter((_, i) => i !== index));
  };

  // Calculations
  const subtotal = items.reduce((acc, itm) => acc + (itm.quantity * itm.unit_price), 0);
  const grandTotal = subtotal;

  const handleSubmit = async (status = "CONFIRMED", andShareWhatsApp = false) => {
    setError('');
    if (!customerId) {
      setError('Please select a customer.');
      return;
    }
    if (items.some(i => !i.product_id || i.quantity <= 0)) {
      setError('All items must have a valid selected product and quantity > 0.');
      return;
    }

    setLoading(true);
    try {
      const payload = {
        customer_id: customerId,
        status: status,
        order_date: orderDate,
        expected_delivery_date: expectedDeliveryDate || null,
        notes: notes || null,
        items: (items || []).map(i => ({
          product_id: i?.product_id,
          quantity: parseFloat(i?.quantity || 1),
          unit_price: parseFloat(i?.unit_price) > 0 ? parseFloat(i.unit_price) : undefined
        }))
      };

      const res = await orderApi.create(payload);
      setCreatedOrder(res);
      setError('');
      try {
        emitDataUpdated('order-created', { order: res });
        if (onOrderCreated) {
          onOrderCreated(res);
        }
        if (andShareWhatsApp) {
          const custObj = customers.find(c => c.id === customerId);
          shareOrderOnWhatsApp({
            order: res,
            customer: custObj,
            items: items,
            products: products
          });
        }
      } catch (sideErr) {
        console.warn('Post-order creation side-effect warning:', sideErr);
      }
    } catch (err) {
      setError(getApiErrorMessage(err, 'Failed to create order.'));
    } finally {
      setLoading(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2.5 sm:p-4 bg-slate-950/80 backdrop-blur-sm">
      <div className="bg-slate-900 border border-slate-800 w-full max-w-3xl max-h-[92vh] flex flex-col rounded-2xl shadow-2xl overflow-hidden animate-in fade-in zoom-in duration-200">
        
        {/* Header */}
        <div className="p-4 sm:p-5 border-b border-slate-800 flex items-center justify-between bg-slate-950/60 shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-500/20 text-amber-400 flex items-center justify-center shrink-0">
              <ShoppingBag className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-white">New Order</h2>
              <p className="text-xs text-slate-400">Order booking & stock check</p>
            </div>
          </div>
          <button onClick={onClose} title="Close" aria-label="Close" className="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800 transition-colors">
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Success Screen, Initial Loading or Main Form */}
        {initialLoading ? (
          <div className="p-12 flex flex-col items-center justify-center gap-3 text-slate-400">
            <RefreshCw className="w-7 h-7 animate-spin text-amber-500" />
            <p className="text-xs font-semibold text-slate-300">Loading catalogue products & outlets...</p>
          </div>
        ) : createdOrder ? (
          <div className="p-8 flex flex-col items-center justify-center text-center space-y-4 my-auto">
            <div className="w-16 h-16 rounded-2xl bg-emerald-500/20 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
              <CheckCircle2 className="w-8 h-8" />
            </div>
            <h3 className="text-lg font-bold text-white">
              Order #{createdOrder.order_number} Confirmed!
            </h3>
            <p className="text-xs text-slate-400">
              Total Value: <b className="text-amber-400 font-mono">₹{parseFloat(createdOrder.total_amount || grandTotal).toFixed(2)}</b> | Booked for {customers.find(c => c.id === customerId)?.business_name || 'Customer'}
            </p>
            <p className="text-[11px] text-slate-500 font-mono">
              Date: {createdOrder.order_date} • Expected Delivery: {createdOrder.expected_delivery_date || 'Same-Day / Next Morning'}
            </p>

            <div className="flex flex-wrap items-center justify-center gap-3 pt-4">
              <button
                type="button"
                onClick={() => {
                  const custObj = customers.find(c => c.id === customerId);
                  shareOrderOnWhatsApp({
                    order: createdOrder,
                    customer: custObj,
                    items: items,
                    products: products
                  });
                }}
                className="flex items-center gap-2 px-5 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl font-bold text-xs uppercase tracking-wider shadow-lg shadow-emerald-600/30 transition-all hover:scale-105 active:scale-95"
              >
                <MessageSquare className="w-4 h-4" />
                Share on WhatsApp
              </button>
              <button
                type="button"
                onClick={() => {
                  setCreatedOrder(null);
                  setItems([
                    {
                      product_id: '',
                      quantity: 1,
                      unit_price: 0,
                      tax_rate: 0,
                      packaging_unit: '',
                      current_stock: 0
                    }
                  ]);
                }}
                className="px-4 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-xl font-bold text-xs uppercase tracking-wider transition-colors"
              >
                Create Another Order
              </button>
              <button
                type="button"
                onClick={onClose}
                className="px-5 py-2.5 bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-xl font-black text-xs uppercase tracking-wider transition-colors shadow-lg shadow-amber-500/20"
              >
                Done
              </button>
            </div>
          </div>
        ) : (
          /* Form Body */
          <div className="p-4 sm:p-6 space-y-4 sm:space-y-5 text-xs overflow-y-auto flex-1 custom-scrollbar">
            {error && !createdOrder && (
              <div className="p-3 bg-rose-500/10 border border-rose-500/30 text-rose-400 rounded-xl">
                {error}
              </div>
            )}

            {/* Customer & Dates */}
            <div className="space-y-3">
              <div>
                <label className="block font-bold uppercase tracking-wider text-slate-400 mb-1 text-xs">
                  Customer *
                </label>
                <SearchableCustomerSelect
                  customers={customers}
                  selectedCustomerId={customerId}
                  onSelectCustomer={(id) => setCustomerId(id)}
                  required
                  placeholder="-- Click to Search & Select Customer --"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-bold uppercase tracking-wider text-slate-400 mb-1 text-[11px] truncate">
                    Order Date
                  </label>
                  <input
                    type="date"
                    value={orderDate}
                    onChange={(e) => setOrderDate(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2 py-2 text-xs text-slate-200 focus:outline-none focus:border-amber-500 font-mono"
                  />
                </div>

                <div>
                  <label className="block font-bold uppercase tracking-wider text-slate-400 mb-1 text-[11px] truncate">
                    Delivery Date
                  </label>
                  <input
                    type="date"
                    value={expectedDeliveryDate}
                    onChange={(e) => setExpectedDeliveryDate(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2 py-2 text-xs text-slate-200 focus:outline-none focus:border-amber-500 font-mono"
                  />
                </div>
              </div>
            </div>

            {/* Smart Product Search & Instant Picker */}
            <div>
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-amber-400 flex items-center gap-1.5">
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

            {/* Product Items Table */}
            <div className="space-y-2 pt-2 border-t border-slate-800">
              <div className="flex items-center justify-between">
                <label className="font-bold uppercase tracking-wider text-slate-300">
                  Booked Line Items ({items?.length || 0})
                </label>
                <button
                  type="button"
                  onClick={handleAddItem}
                  className="flex items-center gap-1 text-xs text-amber-400 hover:text-amber-300 font-bold"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Blank Row</span>
                </button>
              </div>

              <div className="space-y-2">
                {(items || []).map((item, idx) => {
                  const isStockLow = (parseFloat(item?.quantity || 0)) > (parseFloat(item?.current_stock || 0));

                  return (
                    <div key={idx} className="p-3 bg-slate-950 rounded-xl border border-slate-800 space-y-2.5">
                      {/* ─── MOBILE STACKED VIEW (< sm) ─── */}
                      <div className="sm:hidden space-y-2">
                        {/* Top: SKU Selector + Delete Button */}
                        <div className="flex items-center gap-2">
                          <select
                            value={item.product_id}
                            onChange={(e) => handleProductChange(idx, e.target.value)}
                            className="flex-1 bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-2 text-xs text-white focus:outline-none focus:border-amber-500 font-medium truncate"
                          >
                            <option value="" className="bg-slate-900 text-slate-400">-- Choose Product SKU --</option>
                            {sortProductsByCleanName(products).map((p) => {
                              const { cleanName, brandName } = formatProductDisplay(p);
                              return (
                                <option key={p.id} value={p.id} className="bg-slate-900 text-white py-1">
                                  {cleanName}{brandName ? ` (${brandName})` : ''} • {p.packaging_unit || 'PKT'} — ₹{parseFloat(p.base_price).toFixed(2)}
                                </option>
                              );
                            })}
                          </select>
                          <button
                            type="button"
                            onClick={() => handleRemoveItem(idx)}
                            className="p-2 text-slate-400 hover:text-rose-400 bg-slate-900 border border-slate-800 rounded-lg active:scale-95 shrink-0"
                            title="Remove row"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>

                        {/* Bottom: 36px Steppers + Line Total */}
                        <div className="flex items-center justify-between pt-1">
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleAdjustQuantity(idx, -1)}
                              className="w-9 h-9 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 flex items-center justify-center shrink-0 active:scale-95 border border-slate-700 text-sm font-bold"
                              title="Decrease quantity"
                            >
                              <Minus className="w-4 h-4" />
                            </button>
                            <input
                              type="number"
                              min="1"
                              step="any"
                              value={item.quantity}
                              onChange={(e) => handleQuantityChange(idx, e.target.value)}
                              placeholder="Qty"
                              className="w-14 bg-slate-900 border border-slate-800 rounded-xl py-1.5 text-xs text-center font-bold text-amber-400 focus:outline-none focus:border-amber-500 font-mono"
                            />
                            <button
                              type="button"
                              onClick={() => handleAdjustQuantity(idx, 1)}
                              className="w-9 h-9 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 flex items-center justify-center shrink-0 active:scale-95 border border-slate-700 text-sm font-bold"
                              title="Increase quantity"
                            >
                              <Plus className="w-4 h-4" />
                            </button>
                          </div>

                          <div className="text-right">
                            <span className="text-[10px] text-slate-500 uppercase block font-sans">Line Total</span>
                            <span className="font-mono font-black text-amber-400 text-sm">₹{(item.quantity * item.unit_price).toFixed(2)}</span>
                          </div>
                        </div>
                      </div>

                      {/* ─── DESKTOP/TABLET GRID VIEW (sm and above) ─── */}
                      <div className="hidden sm:grid grid-cols-12 gap-2 items-center">
                        <div className="col-span-6">
                          <select
                            value={item.product_id}
                            onChange={(e) => handleProductChange(idx, e.target.value)}
                            className="w-full bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-amber-500 font-medium truncate"
                          >
                            <option value="" className="bg-slate-900 text-slate-400">-- Choose Product SKU --</option>
                            {sortProductsByCleanName(products).map((p) => {
                              const { cleanName, brandName } = formatProductDisplay(p);
                              return (
                                <option key={p.id} value={p.id} className="bg-slate-900 text-white py-1">
                                  {cleanName}{brandName ? ` (${brandName})` : ''} • {p.packaging_unit || 'PKT'} — ₹{parseFloat(p.base_price).toFixed(2)}
                                </option>
                              );
                            })}
                          </select>
                        </div>

                        <div className="col-span-3">
                          <div className="flex items-center justify-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleAdjustQuantity(idx, -1)}
                              className="w-7 h-7 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 flex items-center justify-center shrink-0 active:scale-95 border border-slate-700"
                              title="Decrease quantity"
                            >
                              <Minus className="w-3.5 h-3.5" />
                            </button>
                            <input
                              type="number"
                              min="1"
                              step="any"
                              value={item.quantity}
                              onChange={(e) => handleQuantityChange(idx, e.target.value)}
                              placeholder="Qty"
                              className="w-full min-w-[36px] bg-slate-900 border border-slate-800 rounded-lg py-1 text-xs text-center font-bold text-amber-400 focus:outline-none focus:border-amber-500 font-mono"
                            />
                            <button
                              type="button"
                              onClick={() => handleAdjustQuantity(idx, 1)}
                              className="w-7 h-7 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 flex items-center justify-center shrink-0 active:scale-95 border border-slate-700"
                              title="Increase quantity"
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        <div className="col-span-2 text-right">
                          <span className="font-mono font-bold text-slate-200 text-xs">₹{(item.quantity * item.unit_price).toFixed(2)}</span>
                        </div>

                        <div className="col-span-1 text-right">
                          <button
                            type="button"
                            onClick={() => handleRemoveItem(idx)}
                            className="text-slate-500 hover:text-rose-400 p-1"
                            title="Remove row"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>

                      {/* Stock availability indicator */}
                      <div className="flex items-center justify-between text-[11px] pt-1 border-t border-slate-900">
                        <span className="text-slate-400">
                          Pack: <span className="text-slate-300 font-semibold">{item.packaging_unit || 'PKT'}</span> | Rate: ₹{item.unit_price}
                        </span>
                        {isStockLow ? (
                          <div className="flex items-center gap-2">
                            <span className="text-amber-400 font-bold flex items-center gap-1">
                              <AlertTriangle className="w-3 h-3" />
                              <span>Low stock ({item.current_stock} available)</span>
                            </span>
                            {item.product_id && (
                              <button
                                type="button"
                                onClick={() => handleOpenQuickStockModal(item, idx)}
                                className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-md bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-300 font-bold text-[10px] transition"
                                title="Receive stock for this SKU right here"
                              >
                                <Zap className="w-2.5 h-2.5" />
                                <span>+Stock</span>
                              </button>
                            )}
                          </div>
                        ) : (
                          <span className="text-emerald-400 font-semibold flex items-center gap-1">
                            <CheckCircle className="w-3 h-3" />
                            <span>In Stock ({item.current_stock} available)</span>
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Notes */}
            <div>
              <label className="block font-bold uppercase tracking-wider text-slate-400 mb-1">
                Order Notes & Delivery Instructions
              </label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="e.g. Urgent morning delivery to restaurant kitchen"
                className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-amber-500"
              />
            </div>

            {/* Summary Box */}
            <div className="p-4 bg-slate-950 rounded-xl border border-slate-800 flex items-center justify-between text-xs font-mono">
              <div>
                <span className="text-slate-400">Total Items Subtotal: </span>
                <span className="text-slate-200 font-bold text-sm">₹{parseFloat(subtotal || 0).toFixed(2)}</span>
              </div>
              <div>
                <span className="text-slate-400">Total Order Value: </span>
                <span className="text-base font-black text-amber-400">₹{parseFloat(grandTotal || 0).toFixed(2)}</span>
              </div>
            </div>

            {/* Footer actions */}
            <div className="pt-4 border-t border-slate-800 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold rounded-lg uppercase tracking-wider text-xs"
              >
                Cancel
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => handleSubmit("CONFIRMED", true)}
                  className="flex items-center gap-1.5 px-4 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white font-bold rounded-lg uppercase tracking-wider text-xs shadow-md shadow-emerald-600/20 active:scale-95 transition-all"
                  title="Save order and immediately open WhatsApp"
                >
                  <MessageSquare className="w-3.5 h-3.5" />
                  <span>Confirm &amp; WhatsApp</span>
                </button>
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => handleSubmit("CONFIRMED", false)}
                  className="px-5 py-2.5 bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-black rounded-lg uppercase tracking-wider text-xs shadow-lg shadow-amber-500/20 active:scale-95 transition-all"
                >
                  {loading ? 'Confirming...' : 'Confirm Order'}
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
