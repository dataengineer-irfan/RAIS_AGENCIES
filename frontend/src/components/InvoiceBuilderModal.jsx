import React, { useState, useEffect, useMemo } from 'react';
import { X, Plus, Trash2, Calculator, CheckCircle2, FileText, Printer, Sparkles, Package, Eye, ArrowLeft, Building2, User, Phone, MapPin, History, Calendar, CreditCard, ShieldCheck, MessageSquare, Minus, AlertTriangle, Mic, Share2, Zap, RefreshCw, Check, RotateCcw } from 'lucide-react';
import { customerApi, catalogueApi, billingApi, paymentApi, inventoryApi, getApiErrorMessage } from '../services/api';
import { SmartProductSearchPicker } from './SmartProductSearchPicker';
import { QuickStockInwardModal } from './QuickStockInwardModal';
import { shareInvoiceOnWhatsApp, shareInvoiceImageFile, deriveRestockSuggestion } from '../utils/whatsappShare';
import { formatProductDisplay, sortProductsByCleanName } from '../utils/productHelpers';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock';
import { VoiceDictationModal } from './VoiceDictationModal';
import { SearchableCustomerSelect } from './SearchableCustomerSelect';
import { SearchableProductDropdown } from './SearchableProductDropdown';
import { IS_VOICE_ENABLED } from '../utils/featureFlags';
import { getLocalDateString } from '../utils/dateUtils';
import { emitDataUpdated } from '../utils/eventBus';
import { playSoundboxChime } from '../utils/soundbox';
import {
  isCreditCashAccount,
  isWalkInCashCustomer,
  isAnyCashOrWalkInAccount,
  findCreditCashAccount,
  normalizeWalkinPhone10,
  matchWalkinBuyer,
  filterWalkinSuggestions
} from '../utils/creditAccountHelpers';
import { allocateComboPrice, summarizeComboStats } from '../utils/comboHelpers';

export const InvoiceBuilderModal = ({ 
  isOpen, 
  onClose, 
  onInvoiceCreated,
  preselectedCustomer = null,
  preselectedProduct = null,
  invoiceToEdit = null,   // Pass existing invoice object to enter Edit Bill mode
  orderToConvert = null,  // Pass booked Order object to review & convert to Invoice
  initialVoiceData = null
}) => {
  useBodyScrollLock(isOpen);
  const isEditMode = Boolean(invoiceToEdit?.id);
  const isOrderConvertMode = !isEditMode && Boolean(orderToConvert?.id);
  const [customers, setCustomers] = useState([]);
  const [products, setProducts] = useState([]);
  const [categories, setCategories] = useState([]);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [successInvoice, setSuccessInvoice] = useState(null);
  const [showPreview, setShowPreview] = useState(false);
  const [voiceModalOpen, setVoiceModalOpen] = useState(false);
  const [voiceNotification, setVoiceNotification] = useState(null);
  const [voiceConflictPrompt, setVoiceConflictPrompt] = useState(null);
  const [priceWarningModalOpen, setPriceWarningModalOpen] = useState(false);
  const [belowCostWarningItems, setBelowCostWarningItems] = useState([]);
  const [customerPricingHistory, setCustomerPricingHistory] = useState({});
  const [pricingHistoryLoading, setPricingHistoryLoading] = useState(false);
  const [pricingHistoryError, setPricingHistoryError] = useState(false);

  // Combo Bundling State (Admin-only price splitting + customer rate hiding)
  const [comboPanelOpen, setComboPanelOpen] = useState(false);
  const [comboSelectedIndices, setComboSelectedIndices] = useState([]);
  const [comboLabelInput, setComboLabelInput] = useState('');
  const [comboQtyInput, setComboQtyInput] = useState('1');
  const [comboPriceInput, setComboPriceInput] = useState('');

  // Quick Stock Inward & Shortfall Recovery State
  const [quickStockTarget, setQuickStockTarget] = useState(null);
  const [autoInwardShortfallItems, setAutoInwardShortfallItems] = useState(null);
  const [autoInwardSubmitting, setAutoInwardSubmitting] = useState(false);

  // Form State - Cash business default: invoiceDate and dueDate are identical today
  const todayStr = getLocalDateString();
  const [customerId, setCustomerId] = useState('');
  const [invoiceDate, setInvoiceDate] = useState(todayStr);
  const [dueDate, setDueDate] = useState(todayStr);
  const [invoiceDiscount, setInvoiceDiscount] = useState('0');
  const [collectedAmount, setCollectedAmount] = useState('');
  const [collectionLockMode, setCollectionLockMode] = useState('none'); // 'none' | 'exact' | 'full_clear' | 'manual'
  const [paymentTerms, setPaymentTerms] = useState('Cash on Delivery / Immediate Settlement');
  const [notes, setNotes] = useState('');
  const [showNotes, setShowNotes] = useState(false);
  const [walkinName, setWalkinName] = useState('');
  const [walkinPhone, setWalkinPhone] = useState('');
  const [walkinAddress, setWalkinAddress] = useState('');
  const [walkinBuyers, setWalkinBuyers] = useState([]);
  const [walkinDropdownOpen, setWalkinDropdownOpen] = useState(false);
  const [autoCreditSwitchNotice, setAutoCreditSwitchNotice] = useState('');
  const [autoIssue, setAutoIssue] = useState(true);
  const [markAsPaid, setMarkAsPaid] = useState(false);
  const [includeRestockSuggestion, setIncludeRestockSuggestion] = useState(true);
  const [isSplitPayment, setIsSplitPayment] = useState(false);
  const [upiSplitAmount, setUpiSplitAmount] = useState('');
  const [cashSplitAmount, setCashSplitAmount] = useState('');

  // Line items
  const [items, setItems] = useState([]);

  useEffect(() => {
    if (isOpen) {
      loadDependencies();
    }
  }, [isOpen, preselectedCustomer, preselectedProduct]);

  const fetchCustomerPricingHistory = async (targetCustomerId) => {
    if (!targetCustomerId) {
      setCustomerPricingHistory({});
      setPricingHistoryLoading(false);
      setPricingHistoryError(false);
      return;
    }
    setPricingHistoryLoading(true);
    setPricingHistoryError(false);
    try {
      const data = await customerApi.getPricingHistory(targetCustomerId);
      setCustomerPricingHistory(data || {});
    } catch (err) {
      console.error('Failed to load customer pricing history', err);
      setCustomerPricingHistory({});
      setPricingHistoryError(true);
    } finally {
      setPricingHistoryLoading(false);
    }
  };

  // Load customer-specific pricing history whenever customerId changes
  useEffect(() => {
    if (customerId) {
      fetchCustomerPricingHistory(customerId);
      const selCust = customers.find(c => c.id === customerId);
      if (isAnyCashOrWalkInAccount(selCust)) {
        customerApi.listWalkinBuyers(customerId)
          .then(list => setWalkinBuyers(Array.isArray(list) ? list : []))
          .catch(() => setWalkinBuyers([]));
      } else {
        setWalkinBuyers([]);
      }
    } else {
      setCustomerPricingHistory({});
      setPricingHistoryLoading(false);
      setPricingHistoryError(false);
    }
  }, [customerId]);

  const loadDependencies = async () => {
    setLoading(true);
    setError('');
    setSuccessInvoice(null);
    setShowPreview(false);
    try {
      const [custDataRaw, prodDataRaw, catDataRaw] = await Promise.all([
        customerApi.list({ limit: 500 }),
        catalogueApi.listProducts({ limit: 200 }),
        catalogueApi.listCategories(true).catch(() => [])
      ]);

      const custDataAll = Array.isArray(custDataRaw) ? custDataRaw : (custDataRaw?.items || []);
      const custData = custDataAll.filter(c => (c.party_type || 'CUSTOMER') !== 'SUPPLIER');
      const prodData = Array.isArray(prodDataRaw) ? prodDataRaw : (prodDataRaw?.items || []);
      const catData = Array.isArray(catDataRaw) ? catDataRaw : (catDataRaw?.items || []);

      setCustomers(custData);
      setProducts(prodData);
      setCategories(catData);
      try {
        if (prodData.length > 0) {
          localStorage.setItem('rais_cached_products', JSON.stringify(prodData));
        }
      } catch (_) {}

      // ─── EDIT BILL MODE: Pre-populate from invoiceToEdit ───
      if (isEditMode && invoiceToEdit) {
        setCustomerId(invoiceToEdit.customer_id || '');
        setInvoiceDate(invoiceToEdit.invoice_date || getLocalDateString());
        setDueDate(invoiceToEdit.due_date || invoiceToEdit.invoice_date || getLocalDateString());
        setInvoiceDiscount(String(parseFloat(invoiceToEdit.discount_amount || 0)));
        setCollectedAmount('');
        setCollectionLockMode('none');
        setPaymentTerms(invoiceToEdit.payment_terms || 'Cash on Delivery / Immediate Settlement');
        setNotes(invoiceToEdit.notes || '');
        if (invoiceToEdit.notes) setShowNotes(true);
        setWalkinName(invoiceToEdit.walkin_name || '');
        setWalkinPhone(invoiceToEdit.walkin_phone || '');
        setWalkinAddress(invoiceToEdit.walkin_address || '');

        // Map existing invoice items → editable line items
        if (invoiceToEdit.items && invoiceToEdit.items.length > 0) {
          setItems((invoiceToEdit.items || []).map(itm => {
            const matched = prodData.find(p => p.id === itm.product_id);
            return {
              product_id: itm.product_id,
              quantity: parseFloat(itm.quantity) || 1,
              unit_price: parseFloat(itm.unit_price) || (matched ? parseFloat(matched.base_price || 0) : 0),
              discount_rate: parseFloat(itm.discount_rate) || 0,
              packaging_unit: itm.packaging_unit || matched?.packaging_unit || 'PKT',
              combo_group_id: itm.combo_group_id || null,
              combo_label: itm.combo_label || null,
              combo_qty: itm.combo_qty ? parseFloat(itm.combo_qty) : null
            };
          }));
        } else {
          setItems([{ product_id: '', quantity: 1, unit_price: 0, discount_rate: 0, packaging_unit: 'PKT' }]);
        }
        return;
      }

      // ─── CONVERT FROM ORDER MODE: Pre-fill customer, rates & items for 1-step review ───
      if (isOrderConvertMode && orderToConvert) {
        setCustomerId(orderToConvert.customer_id || '');
        setInvoiceDate(getLocalDateString());
        setDueDate(getLocalDateString());
        setInvoiceDiscount('0');
        setCollectedAmount('');
        setCollectionLockMode('none');
        setMarkAsPaid(false);
        setIsSplitPayment(false);
        setUpiSplitAmount('');
        setCashSplitAmount('');
        setPaymentTerms('Cash on Delivery / Immediate Settlement');
        const ordNote = `From Order ${orderToConvert.order_number}${orderToConvert.notes ? ` — ${orderToConvert.notes}` : ''}`;
        setNotes(ordNote);
        setShowNotes(true);
        setWalkinName('');
        setWalkinPhone('');
        setWalkinAddress('');
        setAutoCreditSwitchNotice('');
        setComboPanelOpen(false);
        setComboSelectedIndices([]);
        setComboLabelInput('');
        setComboQtyInput('1');
        setComboPriceInput('');
        if (Array.isArray(orderToConvert.items) && orderToConvert.items.length > 0) {
          setItems(orderToConvert.items.map((itm) => {
            const matched = prodData.find((p) => p.id === itm.product_id);
            return {
              product_id: itm.product_id,
              quantity: parseFloat(itm.quantity) || 1,
              unit_price: parseFloat(itm.unit_price) || (matched ? parseFloat(matched.base_price || 0) : 0),
              discount_rate: 0,
              packaging_unit: itm.packaging_unit || matched?.packaging_unit || 'PKT',
            };
          }));
        } else {
          setItems([{ product_id: '', quantity: 1, unit_price: 0, discount_rate: 0, packaging_unit: 'PKT' }]);
        }
        return;
      }

      // ─── CREATE MODE: Normal initialization ───
      // Reset financial inputs to prevent bleeding from previous invoice
      setCollectedAmount('');
      setCollectionLockMode('none');
      setInvoiceDiscount('0');
      setMarkAsPaid(false);
      setIsSplitPayment(false);
      setUpiSplitAmount('');
      setCashSplitAmount('');
      setNotes('');
      setShowNotes(false);
      setWalkinName('');
      setWalkinPhone('');
      setWalkinAddress('');
      setAutoCreditSwitchNotice('');
      setComboPanelOpen(false);
      setComboSelectedIndices([]);
      setComboLabelInput('');
      setComboQtyInput('1');
      setComboPriceInput('');
      const curToday = getLocalDateString();
      setInvoiceDate(curToday);
      setDueDate(curToday);
      setPaymentTerms('Cash on Delivery / Immediate Settlement');

      // Purge any stale session cache so new bill always starts completely clean
      try {
        sessionStorage.removeItem('rais_invoice_draft_session_v1');
        localStorage.removeItem('rais_invoice_draft_session_v1');
      } catch {}

      // 1. Resolve initial customer
      if (preselectedCustomer) {
        const preId = typeof preselectedCustomer === 'object' ? preselectedCustomer.id : preselectedCustomer;
        setCustomerId(preId);
        const preCustObj = custData.find(c => c.id === preId) || (typeof preselectedCustomer === 'object' ? preselectedCustomer : null);
        if (isWalkInCashCustomer(preCustObj)) {
          setMarkAsPaid(true);
          setAutoIssue(true);
        } else if (isCreditCashAccount(preCustObj)) {
          setMarkAsPaid(false);
          setPaymentTerms('Net 7 Days');
          setShowNotes(true);
        }
      } else {
        setCustomerId('');
      }

      // 2. Resolve initial product line items
      if (preselectedProduct && typeof preselectedProduct === 'object') {
        setItems([
          {
            product_id: preselectedProduct.id,
            quantity: 1,
            unit_price: parseFloat(preselectedProduct.base_price || 0),
            discount_rate: 0,
            packaging_unit: preselectedProduct.packaging_unit || 'PKT'
          }
        ]);
      } else {
        // Blank item row: user must choose product from dropdown or quick catalog
        setItems([
          { product_id: '', quantity: 1, unit_price: 0, discount_rate: 0, packaging_unit: 'PKT' }
        ]);
      }

      // 3. If initialVoiceData was passed upon modal launch, apply it immediately
      if (initialVoiceData) {
        setTimeout(() => {
          handleApplyVoiceData(initialVoiceData);
        }, 50);
      }
    } catch (err) {
      console.error("Failed to load invoice builder dependencies:", err);
      setError('Failed to load customers or catalogue items. Please check network connection.');
    } finally {
      setLoading(false);
    }
  };


  const applyStagedVoiceData = (parsedResult, mode = 'REPLACE') => {
    if (!parsedResult) return;
    const appliedSummary = [];

    // 1. Customer
    if (parsedResult.customer?.id) {
      setCustomerId(parsedResult.customer.id);
      appliedSummary.push(`Customer: ${parsedResult.customer.business_name}`);
    }

    // 2. Discount
    if (parsedResult.discountAmount > 0) {
      setInvoiceDiscount(String(parsedResult.discountAmount));
      appliedSummary.push(`Discount: ₹${parsedResult.discountAmount}`);
    }

    // 3. Line Items
    if (parsedResult.items && parsedResult.items.length > 0) {
      const incomingItems = parsedResult.items.map(itm => {
        const prod = products.find(p => p.id === itm.product_id);
        return {
          product_id: itm.product_id || (prod ? prod.id : ''),
          quantity: itm.quantity || 1,
          unit_price: parseFloat(itm.unit_price) || (prod ? parseFloat(prod.base_price || 0) : 0),
          discount_rate: itm.discount_rate || 0,
          packaging_unit: itm.packaging_unit || prod?.packaging_unit || 'PKT',
          isAmbiguous: Boolean(itm.isAmbiguous),
          alternatives: Array.isArray(itm.alternatives) ? itm.alternatives : []
        };
      });

      if (mode === 'APPEND') {
        const currentValid = items.filter(it => Boolean(it.product_id));
        const combined = [...currentValid, ...incomingItems];
        setItems(combined.length > 0 ? combined : incomingItems);
        appliedSummary.push(`Appended ${incomingItems.length} item(s)`);
      } else {
        setItems(incomingItems);
        appliedSummary.push(`${incomingItems.length} item(s)`);
      }
    }

    setVoiceNotification(`Voice Staged: ${appliedSummary.join(' • ')}`);
    setTimeout(() => setVoiceNotification(null), 6000);
  };

  const handleApplyVoiceData = (parsedResult) => {
    if (!parsedResult) return;
    const hasExistingItems = items.some(it => Boolean(it.product_id) && (parseFloat(it.quantity) > 0));

    if (hasExistingItems && parsedResult.items && parsedResult.items.length > 0) {
      setVoiceConflictPrompt({ pendingData: parsedResult });
      if (parsedResult.customer?.id) setCustomerId(parsedResult.customer.id);
      if (parsedResult.discountAmount > 0) setInvoiceDiscount(String(parsedResult.discountAmount));
      return;
    }

    applyStagedVoiceData(parsedResult, 'REPLACE');
  };

  const handleResolveDisambiguation = (index, altProduct) => {
    setItems(prev => {
      const updated = [...prev];
      updated[index] = {
        ...updated[index],
        product_id: altProduct.id,
        unit_price: parseFloat(altProduct.base_price || 0),
        packaging_unit: altProduct.packaging_unit || updated[index].packaging_unit || 'PKT',
        isAmbiguous: false,
        alternatives: []
      };
      return updated;
    });
  };

  const handleDismissDisambiguation = (index) => {
    setItems(prev => {
      const updated = [...prev];
      updated[index] = {
        ...updated[index],
        isAmbiguous: false,
        alternatives: []
      };
      return updated;
    });
  };

  const handleInvoiceDateChange = (val) => {
    setInvoiceDate(val);
    // Keep due date synced to invoice date by default for cash business
    setDueDate(val);
  };

  const resetForm = () => {
    try {
      sessionStorage.removeItem('rais_invoice_draft_session_v1');
      localStorage.removeItem('rais_invoice_draft_session_v1');
    } catch {}
    setError('');
    setSuccessInvoice(null);
    setShowPreview(false);
    setInvoiceDiscount('0');
    setCollectedAmount('');
    setCollectionLockMode('none');
    setMarkAsPaid(false);
    setNotes('');
    setShowNotes(false);
    setPaymentTerms('Cash on Delivery / Immediate Settlement');
    const curToday = getLocalDateString();
    setInvoiceDate(curToday);
    setDueDate(curToday);
    // Do not pre-select any product by default - user chooses SKU
    setItems([{ product_id: '', quantity: 1, unit_price: 0, discount_rate: 0, packaging_unit: 'PKT' }]);
  };

  const handleCloseModal = () => {
    resetForm();
    if (onClose) onClose();
  };

  const handleProductChange = (index, prodId) => {
    const prod = products.find(p => p.id === prodId);
    const newItems = [...items];
    if (prod) {
      const isRet = Boolean(newItems[index]?.is_return);
      const lastCustPrice = customerPricingHistory?.[prod.id]?.last_price;
      const defaultPrice = isRet && lastCustPrice > 0 ? parseFloat(lastCustPrice) : parseFloat(prod.base_price || 0);
      newItems[index] = {
        ...newItems[index],
        product_id: prod.id,
        unit_price: defaultPrice,
        purchase_cost: parseFloat(prod.landed_cost || prod.purchase_cost || 0),
        packaging_unit: prod.packaging_unit || 'PKT',
        isAmbiguous: false,
        alternatives: []
      };
    } else {
      newItems[index] = {
        ...newItems[index],
        product_id: '',
        unit_price: 0,
        purchase_cost: 0,
        isAmbiguous: false,
        alternatives: []
      };
    }
    setItems(newItems);
  };

  const handleItemFieldChange = (index, field, value) => {
    const newItems = [...items];
    newItems[index][field] = value;
    setItems(newItems);
  };

  const addItemRow = () => {
    // Add clean empty line item row - user selects SKU from dropdown or quick catalog
    setItems([...items, { product_id: '', quantity: 1, unit_price: 0, discount_rate: 0, packaging_unit: 'PKT' }]);
  };

  const addReturnRow = () => {
    setItems([
      ...items,
      {
        product_id: '',
        quantity: 1,
        unit_price: 0,
        discount_rate: 0,
        packaging_unit: 'PKT',
        is_return: true,
        return_condition: 'GOOD',
      },
    ]);
  };

  const handleQuickAddProduct = (prod) => {
    if (!prod) return;
    const existingIdx = items.findIndex(i => i.product_id === prod.id && !i.is_return);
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
            purchase_cost: parseFloat(prod.landed_cost || prod.purchase_cost || 0),
            discount_rate: 0,
            packaging_unit: prod.packaging_unit || 'PKT'
          }
        ]);
      } else {
        setItems([
          ...items,
          {
            product_id: prod.id,
            quantity: 1,
            unit_price: parseFloat(prod.base_price || 0),
            purchase_cost: parseFloat(prod.landed_cost || prod.purchase_cost || 0),
            discount_rate: 0,
            packaging_unit: prod.packaging_unit || 'PKT'
          }
        ]);
      }
    }
  };

  const handleDecrementProduct = (prod) => {
    if (!prod) return;
    const existingIdx = items.findIndex(i => i.product_id === prod.id);
    if (existingIdx >= 0) {
      const currentQty = parseFloat(items[existingIdx].quantity) || 1;
      if (currentQty > 1) {
        const newItems = [...items];
        newItems[existingIdx].quantity = currentQty - 1;
        setItems(newItems);
      } else {
        if (items.length === 1) {
          setItems([{ product_id: '', quantity: 1, unit_price: 0, discount_rate: 0, packaging_unit: 'PKT' }]);
        } else {
          setItems(items.filter((_, idx) => idx !== existingIdx));
        }
      }
    }
  };

  const handleCustomerChange = (id) => {
    setCustomerId(id);
    setAutoCreditSwitchNotice('');
    const cust = customers.find(c => c.id === id);
    if (isWalkInCashCustomer(cust)) {
      setMarkAsPaid(true);
      setAutoIssue(true);
    } else {
      if (!collectedAmount || parseFloat(collectedAmount) === 0) {
        setMarkAsPaid(false);
      }
      if (isCreditCashAccount(cust)) {
        setPaymentTerms('Net 7 Days');
        setShowNotes(true);
      }
    }
  };

  const switchToCreditBucketIfWalkInCash = () => {
    if (!isWalkInCashCustomer(selectedCustomerObj)) return false;
    const creditAcct = findCreditCashAccount(customers);
    if (!creditAcct) return false;
    setCustomerId(creditAcct.id);
    setPaymentTerms('Net 7 Days');
    setShowNotes(true);
    setAutoCreditSwitchNotice(
      `Switched to ${creditAcct.business_name} (${creditAcct.customer_code || 'CUST-0051'}) for credit tracking. Prior walk-in bills won't mix.`
    );
    return true;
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
      if (itm.product_id && !itm.is_return) {
        map[itm.product_id] = (map[itm.product_id] || 0) + (parseFloat(itm.quantity) || 0);
      }
    });
    return map;
  }, [items]);

  // Identify any line items where billing quantity exceeds available depot stock
  const overStockItems = useMemo(() => {
    return items.filter(itm => {
      if (!itm?.product_id || itm.is_return) return false;
      const prod = products.find(p => p.id === itm.product_id);
      if (!prod) return false;
      const curStock = parseFloat(prod.current_stock ?? 0);
      const reqQty = parseFloat(itm.quantity || 0);
      return reqQty > curStock;
    });
  }, [items, products]);

  const removeItemRow = (index) => {
    if (items.length === 1) {
      setItems([{ product_id: '', quantity: 1, unit_price: 0, discount_rate: 0, packaging_unit: 'PKT' }]);
      return;
    }
    setItems(items.filter((_, i) => i !== index));
  };

  const openComboPanel = () => {
    const eligible = (items || [])
      .map((itm, idx) => (!itm?.is_return && itm?.product_id && !itm?.combo_group_id ? idx : -1))
      .filter((idx) => idx >= 0);
    setComboSelectedIndices(eligible);
    setComboLabelInput('');
    setComboQtyInput('1');
    setComboPriceInput('');
    setComboPanelOpen(true);
  };

  const toggleComboIndex = (idx) => {
    setComboSelectedIndices((prev) =>
      prev.includes(idx) ? prev.filter((i) => i !== idx) : [...prev, idx].sort((a, b) => a - b)
    );
  };

  const handleApplyCombo = () => {
    const label = comboLabelInput.trim();
    const validIndices = comboSelectedIndices.filter((idx) => items[idx] && items[idx].product_id && !items[idx].is_return);
    const cQty = parseFloat(comboQtyInput) || 1;
    const cPrice = parseFloat(comboPriceInput) || 0;
    if (validIndices.length < 2) {
      setError('Select at least 2 products to bundle as a combo.');
      return;
    }
    if (!label) {
      setError('Enter a Combo Name (e.g. "New Year Cafe Combo").');
      return;
    }
    if (cPrice <= 0 || cQty <= 0) {
      setError('Enter a valid Combo Price and Combo Qty greater than 0.');
      return;
    }

    const { priceByIdx } = allocateComboPrice(items, validIndices, cPrice, cQty, products);
    const gid = `combo-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const next = items.map((itm, idx) => {
      if (!priceByIdx.has(idx)) return itm;
      return {
        ...itm,
        unit_price: priceByIdx.get(idx),
        discount_rate: 0,
        combo_group_id: gid,
        combo_label: label,
        combo_qty: cQty,
      };
    });
    setItems(next);
    setError('');
    setComboPanelOpen(false);
    setComboSelectedIndices([]);
  };

  const handleUnbundleCombo = (comboGroupId) => {
    setItems((prev) =>
      prev.map((itm) =>
        itm.combo_group_id === comboGroupId
          ? { ...itm, combo_group_id: null, combo_label: null, combo_qty: null }
          : itm
      )
    );
  };

  // Live Calculations (Direct Wholesale Price - No GST + Weight & Margin)
  const calculateTotals = () => {
    let subtotal = 0;
    let saleSubtotal = 0;
    let returnCredit = 0;
    let itemDiscounts = 0;
    let totalWeightKg = 0;
    let totalEstimatedCost = 0;
    let hasMissingCost = false;
    let activeItemCount = 0;

    items.forEach(itm => {
      const qty = parseFloat(itm.quantity) || 0;
      const rate = parseFloat(itm.unit_price) || 0;
      const isRet = Boolean(itm.is_return);
      const disc = isRet ? 0 : (parseFloat(itm.discount_rate) || 0);

      const gross = qty * rate;
      const discAmt = gross * (disc / 100);

      if (isRet) {
        subtotal -= gross;
        returnCredit += gross;
      } else {
        subtotal += gross;
        saleSubtotal += gross;
        itemDiscounts += discAmt;
      }

      // Dynamic unit weight calculation in KG
      const prod = products.find(p => p.id === itm.product_id);
      const raw = `${prod?.packaging_unit || itm.packaging_unit || ''} ${prod?.name || itm.item_description || ''}`.toUpperCase();
      let mult = 1.0;
      const kg = raw.match(/(\d+(?:\.\d+)?)\s*(?:KG|KGS)/);
      if (kg) mult = parseFloat(kg[1]);
      else {
        const gm = raw.match(/(\d+(?:\.\d+)?)\s*(?:GM|GMS|G)\b/);
        if (gm) mult = parseFloat(gm[1]) / 1000.0;
      }
      totalWeightKg += (isRet ? -qty : qty) * mult;

      // Genuine landed cost resolution from catalogue
      if (itm.product_id && qty > 0) {
        if (!isRet) activeItemCount++;
        const cost = parseFloat(itm.purchase_cost || prod?.landed_cost || prod?.purchase_cost || 0);
        if (cost > 0) {
          totalEstimatedCost += (isRet ? -qty : qty) * cost;
        } else if (!isRet) {
          hasMissingCost = true;
        }
      }
    });

    const invDisc = parseFloat(invoiceDiscount) || 0;
    const totalDiscount = itemDiscounts + invDisc;
    const rawNetTotal = subtotal - totalDiscount;
    const grandTotal = Math.max(0, rawNetTotal);
    
    // Calculate margin only if all active items have recorded landed costs
    let estMarginPct = '--';
    let estProfit = 0;
    if (activeItemCount > 0 && grandTotal > 0 && !hasMissingCost) {
      estProfit = grandTotal - totalEstimatedCost;
      estMarginPct = ((estProfit / grandTotal) * 100).toFixed(1);
    } else if (activeItemCount === 0 || grandTotal === 0) {
      estMarginPct = '0.0';
    }

    return {
      subtotal: parseFloat(subtotal || 0).toFixed(2),
      saleSubtotal: parseFloat(saleSubtotal || 0).toFixed(2),
      returnCredit: parseFloat(returnCredit || 0).toFixed(2),
      rawNetTotal,
      discount: parseFloat(totalDiscount || 0).toFixed(2),
      total: parseFloat(grandTotal || 0).toFixed(2),
      weightKg: totalWeightKg.toFixed(1),
      estMarginPct,
      hasMissingCost: activeItemCount > 0 && hasMissingCost,
      estProfit: estProfit.toFixed(2)
    };
  };

  const totals = calculateTotals();
  const selectedCustomerObj = customers.find(c => c.id === customerId);

  // ─── COUNTER COLLECTION & SETTLEMENT DERIVED VALUES ───
  const billTotal = parseFloat(totals.total) || 0;
  const numCollected = parseFloat(collectedAmount) || 0;
  const isSharedCreditBucket = isCreditCashAccount(selectedCustomerObj);
  const rawCustLedgerBal = isSharedCreditBucket ? 0 : parseFloat(selectedCustomerObj?.outstanding_balance || 0);
  const custLedgerDue = Math.max(0, rawCustLedgerBal);
  const effectivePaid = numCollected > 0 ? numCollected : (markAsPaid ? billTotal : 0);
  const billSettledAmount = Math.min(billTotal, effectivePaid);
  const surplusAmount = Math.max(0, effectivePaid - billTotal);
  const appliedToPastDues = Math.min(surplusAmount, custLedgerDue);
  const remainingBillDue = Math.max(0, billTotal - billSettledAmount);
  const projectedLedgerDue = rawCustLedgerBal + billTotal - effectivePaid;

  // Keep locked Exact / Full-Clear collectedAmount synced if user edits discount or items afterwards
  useEffect(() => {
    if (isEditMode || isSplitPayment) return;
    if (collectionLockMode === 'exact') {
      const nextVal = billTotal > 0 ? String(billTotal) : '';
      if (collectedAmount !== nextVal) setCollectedAmount(nextVal);
    } else if (collectionLockMode === 'full_clear') {
      const nextVal = Math.max(0, billTotal + rawCustLedgerBal).toFixed(2);
      if (collectedAmount !== nextVal) setCollectedAmount(nextVal);
    }
  }, [billTotal, rawCustLedgerBal, collectionLockMode, isSplitPayment, isEditMode]);

  const validateForm = () => {
    if (!customerId) {
      setError('Please select a customer / restaurant.');
      return false;
    }
    if (items.length === 0 || items.some(i => !i.product_id || parseFloat(i.quantity) <= 0)) {
      setError('Please ensure all line items have a selected SKU and valid quantity > 0.');
      return false;
    }
    if (parseFloat(totals.discount) > parseFloat(totals.subtotal)) {
      setError(`Total discounts (₹${totals.discount}) cannot exceed invoice subtotal (₹${totals.subtotal}). Negative balances are strictly prohibited.`);
      return false;
    }
    return true;
  };

  const handleOpenPreview = () => {
    setError('');
    if (validateForm()) {
      setShowPreview(true);
    }
  };

  const handleOpenQuickStockModal = (product, billedQty, index) => {
    if (!product) return;
    const curStock = parseFloat(product.current_stock ?? 0);
    const needed = Math.max(1, (billedQty || 1) - Math.max(0, curStock));
    setQuickStockTarget({
      product,
      neededQty: billedQty || 1,
      shortfall: needed,
      currentStock: curStock,
      itemIndex: index
    });
  };

  const handleStockUpdated = (updatedProduct, newStock) => {
    setProducts(prev => prev.map(p => {
      if (p.id === updatedProduct.id) {
        return { ...p, current_stock: newStock };
      }
      return p;
    }));
  };

  const handleAutoInwardAllAndIssue = async () => {
    if (!autoInwardShortfallItems || autoInwardShortfallItems.length === 0) return;
    setAutoInwardSubmitting(true);
    try {
      const updatedMap = {};
      for (const item of autoInwardShortfallItems) {
        const defaultCost = item.product.landed_cost || item.product.purchase_cost || Math.round(parseFloat(item.product.base_price || 0) * 0.8);
        const res = await inventoryApi.receiveStock({
          product_id: item.product.id,
          quantity: item.shortfall,
          purchase_cost: defaultCost ? parseFloat(defaultCost) : null,
          supplier: 'Counter Delivery / Direct Inward',
          notes: 'Auto-Inward shortfall during invoice creation'
        });
        const newStock = res?.new_stock !== undefined ? parseFloat(res.new_stock) : (item.currentStock + item.shortfall);
        updatedMap[item.product.id] = newStock;
      }

      setProducts(prev => prev.map(p => {
        if (updatedMap[p.id] !== undefined) {
          return { ...p, current_stock: updatedMap[p.id] };
        }
        return p;
      }));

      setAutoInwardShortfallItems(null);
      // Auto-retrigger submit now that all stock shortfalls have been received!
      await handleSubmit(null, false, true);
    } catch (err) {
      console.error('Auto inward failed:', err);
      setError(err.response?.data?.detail || err.message || 'Auto inward failed. Please check stock manually.');
    } finally {
      setAutoInwardSubmitting(false);
    }
  };

  const handleConfirmBelowCostSubmit = () => {
    setPriceWarningModalOpen(false);
    handleSubmit(null, true);
  };

  const handleCancelPriceWarning = () => {
    setPriceWarningModalOpen(false);
  };

  const handleSubmit = async (e, bypassPriceWarning = false, bypassStockWarning = false) => {
    if (e) e.preventDefault();
    setError('');

    if (!validateForm()) return;

    // Check for exceeding warehouse stock items (Forgot inward stock protection)
    // When converting a booked Order, add back that order's already-reserved qty to avoid false shortfalls.
    if (!bypassStockWarning && !isEditMode) {
      const orderReserved = {};
      if (isOrderConvertMode && Array.isArray(orderToConvert?.items)) {
        orderToConvert.items.forEach((oItm) => {
          if (oItm?.product_id) {
            orderReserved[oItm.product_id] = (orderReserved[oItm.product_id] || 0) + (parseFloat(oItm.quantity) || 0);
          }
        });
      }
      const exceeding = (items || []).map((itm, idx) => {
        if (itm.is_return) return null;
        const prod = (products || []).find(p => p.id === itm.product_id);
        const curStock = parseFloat(prod?.current_stock ?? 0) + (orderReserved[itm.product_id] || 0);
        const qtyVal = parseFloat(itm.quantity || 0);
        if (prod && qtyVal > curStock) {
          return {
            index: idx,
            product: prod,
            billedQty: qtyVal,
            currentStock: curStock,
            shortfall: qtyVal - Math.max(0, curStock)
          };
        }
        return null;
      }).filter(Boolean);

      if (exceeding.length > 0) {
        setAutoInwardShortfallItems(exceeding);
        return;
      }
    }

    // Check for below-cost / severe pricing outliers (skip return credit lines)
    if (totals.rawNetTotal < 0) {
      setError('Return credit cannot exceed the new items total on this invoice. Use Billing → Return for standalone credit notes.');
      return;
    }

    if (!bypassPriceWarning) {
      const outliers = [];
      const seenComboGids = new Set();
      (items || []).forEach((itm, idx) => {
        if (itm.is_return) return;
        if (itm.combo_group_id) {
          if (seenComboGids.has(itm.combo_group_id)) return;
          seenComboGids.add(itm.combo_group_id);
          const memberIndices = items
            .map((m, mi) => (m.combo_group_id === itm.combo_group_id ? mi : -1))
            .filter((mi) => mi >= 0);
          const stats = summarizeComboStats(items, memberIndices, null, products);
          if (!stats.hasMissingCost && stats.totalCost > 0 && stats.totalRevenue < stats.totalCost) {
            const cQty = Math.max(1, parseFloat(itm.combo_qty || 1));
            outliers.push({
              index: idx,
              sku: 'COMBO',
              name: `${itm.combo_label || 'Combo Offer'} (Combo)`,
              qty: cQty,
              unitPrice: stats.totalRevenue / cQty,
              landedCost: stats.totalCost / cQty,
              lossPerUnit: (stats.totalCost - stats.totalRevenue) / cQty,
              totalLoss: stats.totalCost - stats.totalRevenue
            });
          }
          return;
        }
        const prod = (products || []).find(p => p.id === itm.product_id);
        const cost = prod ? parseFloat(prod.landed_cost || prod.purchase_cost || 0) : 0;
        const price = parseFloat(itm.unit_price || 0);
        const qty = parseFloat(itm.quantity || 1);
        if (prod && price > 0 && cost > 0 && price < cost) {
          outliers.push({
            index: idx,
            sku: prod.sku,
            name: prod.name,
            qty,
            unitPrice: price,
            landedCost: cost,
            lossPerUnit: cost - price,
            totalLoss: (cost - price) * qty
          });
        }
      });

      if (outliers.length > 0) {
        setBelowCostWarningItems(outliers);
        setPriceWarningModalOpen(true);
        return;
      }
    }

    setSubmitting(true);
    try {
      const itemsPayload = (items || []).map(itm => ({
        product_id: itm?.product_id,
        quantity: parseFloat(itm?.quantity || 1),
        unit_price: parseFloat(itm?.unit_price || 0),
        discount_rate: itm?.is_return ? 0 : parseFloat(itm?.discount_rate || 0),
        is_return: Boolean(itm?.is_return),
        return_condition: itm?.return_condition || 'GOOD',
        combo_group_id: itm?.is_return ? null : (itm?.combo_group_id || null),
        combo_label: itm?.is_return || !itm?.combo_group_id ? null : (itm?.combo_label || null),
        combo_qty: itm?.is_return || !itm?.combo_group_id ? null : (parseFloat(itm?.combo_qty || 1) || 1),
      }));

      let res;

      if (isEditMode) {
        // ─── EDIT BILL MODE ───
        if (!invoiceToEdit?.id) throw new Error('Missing invoice ID for edit.');
        const isCashWalkinSelected = isAnyCashOrWalkInAccount(selectedCustomerObj);
        const editPayload = {
          customer_id: customerId,
          invoice_date: invoiceDate,
          due_date: dueDate,
          discount_amount: parseFloat(invoiceDiscount) || 0,
          payment_terms: paymentTerms,
          notes: notes.trim() || null,
          walkin_name: isCashWalkinSelected ? (walkinName.trim() || null) : null,
          walkin_phone: isCashWalkinSelected ? (walkinPhone.trim() || null) : null,
          walkin_address: isCashWalkinSelected ? (walkinAddress.trim() || null) : null,
          items: itemsPayload
        };
        res = await billingApi.updateInvoice(invoiceToEdit.id, editPayload);
        setSuccessInvoice(res);
        setError('');
        setShowPreview(false);
        try { sessionStorage.removeItem('rais_invoice_draft_session_v1'); } catch {}
        try {
          emitDataUpdated('invoice-updated', { invoice: res });
          if (onInvoiceCreated) onInvoiceCreated(res);
        } catch (sideErr) {
          console.warn('Post-invoice update side-effect warning:', sideErr);
        }
      } else {
        // ─── CREATE BILL MODE (With Client Idempotency Key) ───
        const idempotencyKey = (typeof window !== 'undefined' && window.crypto?.randomUUID)
          ? window.crypto.randomUUID()
          : `inv_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;

        const numCash = parseFloat(cashSplitAmount) || 0;
        const numUpi = parseFloat(upiSplitAmount) || 0;
        const isSplit = isSplitPayment && (numCash > 0 || numUpi > 0);
        const splitTotal = numCash + numUpi;

        const numCollected = parseFloat(collectedAmount) || 0;
        const willMarkAsPaid = markAsPaid || (numCollected >= parseFloat(totals.total)) || (isSplit && splitTotal >= parseFloat(totals.total));
        const effectiveAmountPaid = isSplit
          ? splitTotal
          : (numCollected > 0 ? numCollected : (willMarkAsPaid ? parseFloat(totals.total) : 0));

        const billTotalVal = parseFloat(totals.total) || 0;
        const surplusAmt = Math.max(0, effectiveAmountPaid - billTotalVal);
        const isSharedCreditCust = isCreditCashAccount(selectedCustomerObj);
        const rawCustBalVal = isSharedCreditCust ? 0 : parseFloat(selectedCustomerObj?.outstanding_balance || 0);
        const closingLedgerVal = rawCustBalVal + billTotalVal - effectiveAmountPaid;
        const methodVal = isSplit ? 'CASH & UPI' : ((paymentTerms || '').toUpperCase().includes('UPI') ? 'UPI' : 'CASH');

        const isCashWalkinSelected = isAnyCashOrWalkInAccount(selectedCustomerObj);
        const payload = {
          customer_id: customerId,
          ...(isOrderConvertMode && orderToConvert?.id ? { order_id: orderToConvert.id } : {}),
          invoice_date: invoiceDate,
          due_date: dueDate,
          discount_amount: parseFloat(invoiceDiscount) || 0,
          payment_terms: paymentTerms,
          notes: notes.trim() || null,
          ...(isCashWalkinSelected && walkinName.trim() ? { walkin_name: walkinName.trim() } : {}),
          ...(isCashWalkinSelected && walkinPhone.trim() ? { walkin_phone: walkinPhone.trim() } : {}),
          ...(isCashWalkinSelected && walkinAddress.trim() ? { walkin_address: walkinAddress.trim() } : {}),
          auto_issue: autoIssue,
          mark_as_paid: willMarkAsPaid,
          amount_paid: effectiveAmountPaid > 0 ? effectiveAmountPaid : undefined,
          ...(isSplit ? { cash_amount: numCash, upi_amount: numUpi } : {}),
          idempotency_key: idempotencyKey,
          items: itemsPayload
        };
        res = await billingApi.createInvoice(payload);

        // Decorate created invoice response with immediate settlement values for slip & WhatsApp
        if (res && (effectiveAmountPaid > 0 || willMarkAsPaid)) {
          res.received_amount = effectiveAmountPaid > 0 ? effectiveAmountPaid : billTotalVal;
          res.applied_to_invoice = Math.min(parseFloat(res.total_amount), res.received_amount);
          res.applied_to_previous = isSharedCreditCust ? 0 : Math.min(surplusAmt, Math.max(0, rawCustBalVal));
          res.payment_method = methodVal;
          const serverIsoBal = (res.customer_outstanding_balance !== undefined && res.customer_outstanding_balance !== null)
            ? parseFloat(res.customer_outstanding_balance)
            : closingLedgerVal;
          res.closing_balance = serverIsoBal;
          res.customer_outstanding_balance = serverIsoBal;
        } else if (res) {
          // Unpaid credit invoice: ensure closing balance respects party-isolated balance for shared credit buckets
          const prevDue = isSharedCreditCust ? 0 : parseFloat(selectedCustomerObj?.outstanding_balance || 0);
          const computedBal = (res.customer_outstanding_balance !== undefined && res.customer_outstanding_balance !== null)
            ? parseFloat(res.customer_outstanding_balance)
            : (prevDue + billTotalVal);
          res.closing_balance = computedBal;
          res.customer_outstanding_balance = computedBal;
        }

        // Keep local customer balance in sync so subsequent actions immediately see updated aggregate due
        const latestDue = parseFloat(res?.closing_balance ?? res?.customer_outstanding_balance ?? closingLedgerVal ?? 0);
        setCustomers(prev => (prev || []).map(c => {
          if (c.id !== customerId) return c;
          if (isSharedCreditCust) {
            const aggDue = Math.max(0, parseFloat(c.outstanding_balance || 0) + billTotalVal - effectiveAmountPaid);
            return { ...c, outstanding_balance: aggDue };
          }
          return { ...c, outstanding_balance: latestDue };
        }));

        setSuccessInvoice(res);
        setError('');
        setShowPreview(false);

        // Safely perform post-save side effects
        try {
          if (res && (effectiveAmountPaid > 0 || willMarkAsPaid)) {
            // Trigger counter soundbox announcement (Paytm/PhonePe style)
            playSoundboxChime(effectiveAmountPaid > 0 ? effectiveAmountPaid : billTotalVal, {
              method: methodVal,
              customerName: selectedCustomerObj?.business_name || ''
            });
          }
          emitDataUpdated('invoice-updated', { invoice: res });
          if (onInvoiceCreated) onInvoiceCreated(res);
        } catch (sideEffectErr) {
          console.warn('Post-invoice creation side-effect warning:', sideEffectErr);
        }
      }
    } catch (err) {
      console.error('Invoice submit error:', err);
      const msg = getApiErrorMessage(err, isEditMode ? 'Failed to update invoice.' : 'Failed to create invoice.');
      setError(msg);
      setShowPreview(false);
    } finally {
      setSubmitting(false);
    }
  };

  // Zero-Mouse Billing: Ctrl+Enter to Save/Issue Invoice
  useEffect(() => {
    if (!isOpen || showPreview || successInvoice) return;
    const handleModalKeyDown = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        handleSubmit(e);
      }
    };
    window.addEventListener('keydown', handleModalKeyDown);
    return () => window.removeEventListener('keydown', handleModalKeyDown);
  }, [isOpen, showPreview, successInvoice, handleSubmit]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-slate-950/85 backdrop-blur-md overflow-y-auto">
      <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-6xl xl:max-w-7xl shadow-2xl overflow-hidden flex flex-col max-h-[96vh] animate-in fade-in zoom-in duration-200">
        
        {/* Modal Header */}
        <div className="p-3 sm:p-4 border-b border-slate-800 flex items-center justify-between bg-slate-950/70 shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-500/20 border border-amber-500/30 flex items-center justify-center text-amber-400">
              <FileText className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base sm:text-lg font-bold text-white tracking-tight">
                  {showPreview 
                    ? 'Invoice Preview' 
                    : isEditMode 
                      ? `Edit Invoice #${invoiceToEdit?.invoice_number || ''}` 
                      : 'New Invoice'}
                </h2>
                {isEditMode && (
                  <span className="whitespace-nowrap shrink-0 text-[10px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full font-mono border bg-blue-500/10 text-blue-400 border-blue-500/20">
                    EDIT
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-400 mt-0.5">
                {showPreview 
                  ? 'Verify items before issuing' 
                  : isEditMode
                    ? 'Update bill details and items'
                    : 'Direct Wholesale Billing'}
              </p>
            </div>
          </div>

          {/* Active Customer Chip in Modal Header */}
          {selectedCustomerObj ? (
            <div className="hidden md:flex items-center gap-2 px-3 py-1.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-300">
              <Building2 className="w-4 h-4 text-amber-400 shrink-0" />
              <div className="flex flex-col text-left">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="text-xs font-black text-white truncate max-w-[150px] xl:max-w-[200px]">
                    {selectedCustomerObj.business_name}
                  </span>
                  {selectedCustomerObj.contact_person && (
                    <span className="text-[11px] font-bold text-amber-300 truncate max-w-[140px] flex items-center gap-1 bg-amber-500/10 px-1.5 py-0.2 rounded border border-amber-500/20">
                      <User className="w-2.5 h-2.5 text-amber-400" />
                      <span>{selectedCustomerObj.contact_person}</span>
                    </span>
                  )}
                  <span className="text-[10px] font-mono text-slate-400 font-bold">
                    ({selectedCustomerObj.customer_code || 'OUTLET'})
                  </span>
                </div>
                <span className={`text-[10px] font-mono font-bold ${
                  parseFloat(selectedCustomerObj.outstanding_balance || 0) > 0 ? 'text-rose-400' : 'text-emerald-400'
                }`}>
                  Ledger Due: ₹{parseFloat(selectedCustomerObj.outstanding_balance || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                </span>
              </div>
            </div>
          ) : !showPreview && !successInvoice ? (
            <span className="hidden sm:inline-flex text-[11px] font-bold text-rose-400 bg-rose-500/10 px-2.5 py-1 rounded-lg border border-rose-500/20 animate-pulse">
              ⚠️ Select Customer Below
            </span>
          ) : null}

          <div className="flex items-center gap-2">
            {!showPreview && !successInvoice && IS_VOICE_ENABLED && (
              <button
                type="button"
                onClick={() => setVoiceModalOpen(true)}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-300 text-xs font-bold transition-all shadow-sm active:scale-95"
                title="Voice dictation for customer and items"
              >
                <Mic className="w-3.5 h-3.5 text-amber-400 animate-pulse" />
                <span className="hidden sm:inline">Voice Bill</span>
              </button>
            )}
            <button
              onClick={handleCloseModal}
              className="p-2 text-slate-400 hover:text-white rounded-xl hover:bg-slate-800 transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* ─── CASE A: INVOICE CREATED SUCCESS SCREEN (Singular CTA Hierarchy) ─── */}
        {successInvoice ? (
          <div className="p-8 sm:p-10 flex flex-col items-center justify-center text-center space-y-4 my-auto">
            <div className="w-16 h-16 rounded-2xl bg-emerald-500/20 border border-emerald-500/30 flex items-center justify-center text-emerald-400 shadow-lg shadow-emerald-500/10">
              <CheckCircle2 className="w-9 h-9" />
            </div>
            <div>
              <span className="text-xs font-bold uppercase tracking-wider text-emerald-400 font-mono">Document Confirmed</span>
              <h3 className="text-xl font-bold text-white mt-1">
                Invoice #{successInvoice.invoice_number} Generated!
              </h3>
            </div>
            <p className="text-sm text-slate-300">
              Grand Total: <strong className="text-amber-400 font-mono font-bold">₹{parseFloat(successInvoice.total_amount).toFixed(2)}</strong> | Billed to <strong className="text-white">{successInvoice.customer_name}{successInvoice.customer_contact ? ` (${successInvoice.customer_contact})` : (selectedCustomerObj?.contact_person ? ` (${selectedCustomerObj.contact_person})` : '')}</strong>
              {successInvoice.notes ? (<> | Party: <strong className="text-amber-300">{successInvoice.notes}</strong></>) : null}
            </p>
            <p className="text-xs text-slate-400 font-mono">
              Date: {successInvoice.invoice_date} • Terms: {successInvoice.payment_terms || 'Cash on Delivery'}
            </p>

            {/* Payment Settlement Breakdown Card */}
            {(successInvoice.received_amount > 0 || successInvoice.status === 'PAID') && (
              <div className="w-full max-w-xl p-3.5 bg-emerald-950/40 border border-emerald-500/40 rounded-xl text-left space-y-1.5 shadow-md">
                <div className="flex items-center justify-between pb-1.5 border-b border-emerald-500/30">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-400 uppercase tracking-wide">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                    <span>Payment Settlement Confirmed</span>
                  </div>
                  <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 uppercase">
                    {successInvoice.payment_method || 'CASH'}
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs pt-1">
                  <div>
                    <span className="text-slate-400 text-[11px] block">Total Received</span>
                    <strong className="text-white font-mono text-sm">
                      ₹{parseFloat(successInvoice.received_amount || successInvoice.total_amount).toFixed(2)}
                    </strong>
                  </div>
                  <div>
                    <span className="text-slate-400 text-[11px] block">Settled This Bill</span>
                    <strong className="text-emerald-400 font-mono text-sm">
                      ₹{parseFloat(successInvoice.paid_amount || Math.min(parseFloat(successInvoice.total_amount), parseFloat(successInvoice.received_amount || successInvoice.total_amount))).toFixed(2)}
                    </strong>
                  </div>
                  {parseFloat(successInvoice.applied_to_previous || 0) > 0 ? (
                    <div>
                      <span className="text-amber-400 text-[11px] block">Adjusted to Past Dues</span>
                      <strong className="text-amber-300 font-mono text-sm">
                        ₹{parseFloat(successInvoice.applied_to_previous).toFixed(2)}
                      </strong>
                    </div>
                  ) : (
                    <div>
                      <span className="text-slate-400 text-[11px] block">Closing Ledger</span>
                      <strong className="text-emerald-300 font-mono text-sm">
                        {parseFloat(successInvoice.closing_balance ?? successInvoice.customer_outstanding_balance ?? 0) <= 0.01 ? '✓ Dues Cleared' : `₹${parseFloat(successInvoice.closing_balance ?? successInvoice.customer_outstanding_balance).toFixed(2)}`}
                      </strong>
                    </div>
                  )}
                </div>
                {parseFloat(successInvoice.applied_to_previous || 0) > 0 && (
                  <div className="pt-1.5 border-t border-emerald-500/20 flex items-center justify-between text-xs">
                    <span className="text-slate-300">Customer Account Status:</span>
                    <strong className="text-emerald-400 font-bold">
                      {parseFloat(successInvoice.closing_balance ?? successInvoice.customer_outstanding_balance ?? 0) <= 0.01 ? '✓ All Dues Fully Cleared (₹0.00)' : `Remaining Due: ₹${parseFloat(successInvoice.closing_balance ?? successInvoice.customer_outstanding_balance).toFixed(2)}`}
                    </strong>
                  </div>
                )}
              </div>
            )}

            {/* Action Buttons: Fast Direct Customer WhatsApp + Dedicated Image Card + Print */}
            <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5 pt-4 w-full max-w-xl flex-wrap">
              {(() => {
                const overallBal = (successInvoice?.closing_balance !== undefined && successInvoice?.closing_balance !== null)
                  ? successInvoice.closing_balance
                  : ((successInvoice?.customer_outstanding_balance !== undefined && successInvoice?.customer_outstanding_balance !== null)
                      ? successInvoice.customer_outstanding_balance
                      : Math.max(0, parseFloat(selectedCustomerObj?.outstanding_balance || 0) + parseFloat(successInvoice?.total_amount || 0) - parseFloat(successInvoice?.received_amount || 0)));

                const customerData = {
                  id: successInvoice.customer_id || selectedCustomerObj?.id,
                  business_name: successInvoice.customer_name || selectedCustomerObj?.business_name,
                  phone: successInvoice.customer_phone || selectedCustomerObj?.phone || '',
                  contact_person: successInvoice.customer_contact || selectedCustomerObj?.contact_person || '',
                  address: successInvoice.customer_address || selectedCustomerObj?.address || '',
                  customer_code: successInvoice.customer_code || selectedCustomerObj?.customer_code || '',
                  outstanding_balance: overallBal
                };

                const invoicePayload = {
                  ...successInvoice,
                  received_amount: successInvoice.received_amount || (successInvoice.status === 'PAID' ? parseFloat(successInvoice.total_amount) : 0),
                  applied_to_previous: successInvoice.applied_to_previous || 0,
                  payment_method: successInvoice.payment_method || ((paymentTerms || '').toUpperCase().includes('UPI') ? 'UPI' : 'CASH'),
                  closing_balance: overallBal,
                  customer_outstanding_balance: overallBal
                };

                return (
                  <>
                    {/* PRIMARY CTA: Direct WhatsApp to Customer Chat */}
                    <button
                      type="button"
                      onClick={() => {
                        shareInvoiceOnWhatsApp({
                          invoice: invoicePayload,
                          customer: customerData,
                          items: items,
                          products: products,
                          recentPurchases: customerPricingHistory,
                          showRestock: includeRestockSuggestion,
                          mode: 'direct'
                        });
                      }}
                      className="w-full sm:w-auto flex items-center justify-center gap-2 px-5 py-3 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl font-bold text-xs uppercase tracking-wider shadow-lg shadow-emerald-600/30 transition-all hover:scale-105 active:scale-95"
                      title={customerData.phone ? `Open WhatsApp direct chat with ${customerData.business_name} (${customerData.phone})` : 'Send via WhatsApp'}
                    >
                      <MessageSquare className="w-4 h-4" />
                      <span>Send to Customer (WhatsApp)</span>
                    </button>

                    {/* SECONDARY CTA: Share High-Res PNG Image Card via Native OS Drawer */}
                    <button
                      type="button"
                      onClick={() => {
                        shareInvoiceImageFile({
                          invoice: invoicePayload,
                          customer: customerData,
                          items: items,
                          products: products,
                          recentPurchases: customerPricingHistory,
                          showRestock: includeRestockSuggestion
                        });
                      }}
                      className="w-full sm:w-auto flex items-center justify-center gap-2 px-4 py-3 bg-slate-800 hover:bg-emerald-950/60 text-emerald-400 border border-emerald-500/30 rounded-xl font-semibold text-xs uppercase tracking-wider transition-all hover:scale-105 active:scale-95"
                      title="Share generated high-resolution PNG receipt card (Any App / Status)"
                    >
                      <Share2 className="w-4 h-4" />
                      <span>Share Image Card</span>
                    </button>

                    {/* Restock Toggle Pill (Instant Kill-Switch per Bill) */}
                    <div className="w-full flex items-center justify-center pt-2">
                      <label className="flex items-center gap-2 cursor-pointer select-none bg-slate-950/80 hover:bg-slate-950 px-3 py-1.5 rounded-xl border border-slate-800 text-[11px] text-slate-300">
                        <input
                          type="checkbox"
                          checked={includeRestockSuggestion}
                          onChange={(e) => setIncludeRestockSuggestion(e.target.checked)}
                          className="w-3.5 h-3.5 text-emerald-600 rounded bg-slate-900 border-slate-700 focus:ring-emerald-500 cursor-pointer"
                        />
                        <span>📦 Include in-stock restock suggestion on WhatsApp</span>
                      </label>
                    </div>

                    {/* ACTION: Print / Save PDF */}
                    <a
                      href={billingApi.getPrintHtmlUrl(successInvoice.id)}
                      target="_blank"
                      rel="noreferrer"
                      className="w-full sm:w-auto flex items-center justify-center gap-2 px-4 py-3 bg-slate-800 hover:bg-slate-750 text-slate-200 border border-slate-700 rounded-xl font-semibold text-xs uppercase tracking-wider transition-colors"
                      title="Print or view printable Wholesale Bill"
                    >
                      <Printer className="w-4 h-4" />
                      <span>Print PDF</span>
                    </a>

                    {/* ACTION: Create Another */}
                    <button
                      onClick={resetForm}
                      className="w-full sm:w-auto px-4 py-3 bg-slate-900 hover:bg-slate-850 text-slate-300 border border-slate-800 rounded-xl font-semibold text-xs uppercase tracking-wider transition-colors"
                    >
                      Create Another
                    </button>

                    {/* ACTION: Done */}
                    <button
                      onClick={handleCloseModal}
                      className="w-full sm:w-auto px-4 py-3 text-slate-400 hover:text-white rounded-xl font-semibold text-xs uppercase tracking-wider transition-colors"
                    >
                      Done
                    </button>
                  </>
                );
              })()}
            </div>
          </div>
        ) : showPreview ? (
          /* ─── CASE B: LIVE INVOICE PREVIEW BEFORE ISSUING ─── */
          <div className="flex-1 flex flex-col overflow-hidden">
            <div className="p-4 sm:p-6 overflow-y-auto flex-1 custom-scrollbar space-y-4">
              
              {/* Top Banner inside Preview */}
              <div className="print:hidden p-3 bg-amber-500/10 border border-amber-500/30 rounded-xl flex items-center justify-between text-xs text-amber-400">
                <div className="flex items-center gap-2">
                  <Eye className="w-4 h-4" />
                  <span className="font-bold">Live Pre-Issue Verification: Direct Cash Pricing (Zero GST)</span>
                </div>
                <span className="text-[11px] font-mono text-slate-400">
                  Invoice Date & Due Date: <strong className="text-white">{invoiceDate}</strong>
                </span>
              </div>

              {/* Styled Paper Sheet Preview */}
              <div className="printable-invoice-sheet bg-white text-gray-900 rounded-xl p-6 sm:p-8 shadow-2xl border border-gray-200 text-xs font-sans space-y-5">
                
                {/* Header Row */}
                <div className="flex justify-between items-start border-b-2 border-gray-900 pb-4">
                  <div>
                    <div className="flex items-center gap-3">
                      <div className="w-11 h-11 bg-emerald-600 rounded-xl flex items-center justify-center font-black text-xl text-white shadow-sm border border-emerald-500">R</div>
                      <div>
                        <h1 className="text-xl font-black tracking-wide text-gray-900">RAIS AGENCIES</h1>
                        <p className="text-[10px] font-bold uppercase tracking-widest text-amber-600">Wholesale Frozen Foods & Packaging Solutions • Rayachoty</p>
                      </div>
                    </div>
                    <p className="text-[11px] text-gray-600 mt-2">Beside Indel Money Bank, Reddies Colony, Sundupalli Road, Rayachoty - 516269</p>
                    <p className="text-[11px] text-gray-600 font-semibold">Order Desk: 9347453135 | 9573261696 &nbsp;•&nbsp; Email: Rais.frozenfoods@gmail.com</p>
                    <p className="text-[11px] font-bold text-emerald-700 mt-0.5">🌐 Website: rais-agencies-rct.github.io</p>
                  </div>
                  <div className="text-right">
                    <span className="inline-block px-2.5 py-0.5 bg-gray-900 text-white font-bold text-[10px] uppercase tracking-widest rounded mb-1.5">
                      WHOLESALE BILL
                    </span>
                    <h2 className="text-sm font-bold font-mono text-gray-700">INV-PREVIEW</h2>
                    <p className="text-[11px] text-gray-500 mt-0.5">Date: <strong className="text-gray-900">{invoiceDate}</strong></p>
                    <p className="text-[11px] text-gray-500">Due Date: <strong className="text-gray-900">{dueDate}</strong></p>
                  </div>
                </div>

                {/* Billed To & Terms */}
                <div className="grid grid-cols-2 gap-4 p-3.5 bg-gray-50 rounded-lg border border-gray-200">
                  <div>
                    <h3 className="font-bold text-gray-500 uppercase text-[10px] tracking-wider mb-1">Billed To (Customer):</h3>
                    <p className="text-sm font-bold text-gray-900">{selectedCustomerObj?.business_name || 'Customer'}</p>
                    {selectedCustomerObj?.contact_person && (
                      <p className="text-xs font-bold text-amber-700 flex items-center gap-1 mt-0.5">
                        Attn: {selectedCustomerObj.contact_person}
                      </p>
                    )}
                    <p className="text-gray-600 mt-0.5">{selectedCustomerObj?.address_line1 || 'Rayachoty'}</p>
                    <p className="text-gray-600 mt-0.5 font-semibold">Phone: {selectedCustomerObj?.phone || '-'}</p>
                  </div>
                  <div className="text-right flex flex-col justify-center">
                    <p className="text-gray-500">Customer Code: <strong className="font-mono text-gray-800">{selectedCustomerObj?.customer_code || '-'}</strong></p>
                    <p className="text-gray-500 mt-1">Payment Terms: <strong className="text-emerald-700 font-bold">{paymentTerms}</strong></p>
                    {notes && <p className="text-gray-500 mt-1 italic">Note: {notes}</p>}
                  </div>
                </div>

                {/* Items Table */}
                <table className="w-full text-left border-collapse my-2">
                  <thead>
                    <tr className="border-b-2 border-gray-900 text-[11px] font-bold text-gray-700 uppercase tracking-wider bg-gray-50">
                      <th className="py-2.5 text-center w-8">#</th>
                      <th className="py-2.5 pl-2">Item Description & SKU</th>
                      <th className="py-2.5 text-center">Packaging</th>
                      <th className="py-2.5 text-center">HSN</th>
                      <th className="py-2.5 text-center">Qty</th>
                      <th className="py-2.5 text-right">Rate</th>
                      <th className="py-2.5 text-right">Disc %</th>
                      <th className="py-2.5 text-right pr-2">Total (₹)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(items || []).map((itm, idx) => {
                      const prod = (products || []).find(p => p?.id === itm?.product_id);
                      const qty = parseFloat(itm.quantity) || 0;
                      const rate = parseFloat(itm.unit_price) || 0;
                      const disc = parseFloat(itm.discount_rate) || 0;
                      const lineGross = qty * rate;
                      const lineTotal = lineGross - (lineGross * (disc / 100));
                      const hsn = itm.hsn_code || prod?.hsn_code || '-';
                      let pkg = (itm.packaging_unit || prod?.packaging_unit || 'PKT').trim();
                      if (/BOX|BUCKET|CONTAINER/i.test(prod?.name || itm.item_description || '') || (prod?.sku && prod.sku.startsWith('RAIS-BOX-'))) {
                        if (/KG/i.test(pkg)) {
                          pkg = '100 NOS';
                        }
                      }

                      const isRet = Boolean(itm.is_return);
                      const condLabel = (itm.return_condition || 'GOOD').toUpperCase();

                      return (
                        <tr key={idx} className={`border-b text-xs ${isRet ? 'border-rose-200 bg-rose-50/70' : 'border-gray-200'}`}>
                          <td className={`py-2.5 text-center font-mono ${isRet ? 'text-rose-600 font-bold' : 'text-gray-500'}`}>{idx + 1}</td>
                          <td className={`py-2.5 pl-2 font-semibold ${isRet ? 'text-rose-800' : 'text-gray-900'}`}>
                            <div>
                              {prod?.name || 'Product'} <span className={`text-[10px] font-mono ${isRet ? 'text-rose-600' : 'text-gray-500'}`}>({prod?.sku || 'SKU'})</span>
                            </div>
                            {isRet && (
                              <div className="mt-0.5">
                                <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-rose-100 border border-rose-300 text-rose-700 text-[9px] font-black uppercase tracking-wide">
                                  RETURN (CREDIT • {condLabel})
                                </span>
                              </div>
                            )}
                          </td>
                          <td className={`py-2.5 text-center font-medium text-xs font-mono ${isRet ? 'text-rose-700' : 'text-gray-700'}`}>{pkg}</td>
                          <td className={`py-2.5 text-center font-mono text-xs ${isRet ? 'text-rose-600' : 'text-gray-500'}`}>{hsn}</td>
                          <td className={`py-2.5 text-center font-bold font-mono ${isRet ? 'text-rose-700' : 'text-gray-900'}`}>{isRet ? `-${qty}` : qty}</td>
                          <td className={`py-2.5 text-right font-mono ${isRet ? 'text-rose-700' : 'text-gray-800'}`}>₹{parseFloat(rate || 0).toFixed(2)}</td>
                          <td className={`py-2.5 text-right font-mono text-xs ${isRet ? 'text-rose-600' : 'text-gray-600'}`}>{disc}%</td>
                          <td className={`py-2.5 text-right pr-2 font-bold font-mono ${isRet ? 'text-rose-700' : 'text-gray-900'}`}>
                            {isRet ? `-₹${parseFloat(lineTotal || 0).toFixed(2)}` : `₹${parseFloat(lineTotal || 0).toFixed(2)}`}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>

                {/* Summary & Bank Info */}
                <div className="grid grid-cols-12 gap-4 pt-3 border-t-2 border-gray-300">
                  <div className="col-span-7 text-[11px] text-gray-600 flex flex-col justify-between">
                    {effectivePaid > 0 ? (
                      <div className="p-2.5 bg-emerald-50 border border-emerald-300 rounded-lg space-y-1">
                        <div className="flex items-center justify-between pb-1 border-b border-emerald-200">
                          <span className="font-bold text-emerald-800 uppercase tracking-wider text-[10px]">
                            ✓ Counter Settlement ({isSplitPayment ? 'CASH & UPI' : (paymentTerms.includes('UPI') ? 'UPI' : 'CASH')})
                          </span>
                          <span className="px-1.5 py-0.2 bg-emerald-200 text-emerald-900 rounded font-bold text-[9px]">PAID</span>
                        </div>
                        <div className="flex justify-between text-[11px]">
                          <span>Collected at Counter:</span>
                          <strong className="font-mono text-gray-900">₹{effectivePaid.toFixed(2)}</strong>
                        </div>
                        <div className="flex justify-between text-[11px] text-emerald-700">
                          <span>Settled this Bill:</span>
                          <strong className="font-mono">₹{billSettledAmount.toFixed(2)}</strong>
                        </div>
                        {surplusAmount > 0 && (
                          <div className="flex justify-between text-[11px] text-amber-800 font-semibold">
                            <span>Adjusted to Past Dues:</span>
                            <strong className="font-mono">₹{surplusAmount.toFixed(2)}</strong>
                          </div>
                        )}
                        <div className="pt-1 text-[10px] text-emerald-800 font-medium">
                          ✓ Direct Wholesale Supply • Standard Depot Pricing
                        </div>
                      </div>
                    ) : (
                      <div>
                        <h4 className="font-bold text-gray-800 uppercase tracking-wider text-[10px] mb-1">Bank & UPI Settlement:</h4>
                        <p>UPI ID: <strong className="font-mono text-gray-900">9347453135@ybl</strong> (RAIS Agencies)</p>
                        <p className="mt-0.5">Order Support Hotline: <strong className="text-gray-900">9347453135 / 9573261696</strong></p>
                        <p className="mt-1 text-[10px] text-emerald-700 font-semibold">✓ Direct Wholesale Supply • Standard Depot Pricing</p>
                        <div className="mt-2 p-2 bg-amber-50/90 border border-amber-300 rounded-lg text-xs space-y-1">
                          <div className="font-black text-amber-950 uppercase tracking-wider text-[10px] flex items-center justify-between border-b border-amber-200 pb-0.5">
                            <span>📋 Driver & Counter Collection Slip</span>
                            <span className="px-1.5 py-0.2 bg-amber-200/80 text-amber-900 rounded font-bold font-mono text-[9px]">{selectedCustomerObj?.customer_code || '-'}</span>
                          </div>
                          <div className="flex justify-between text-[11px] text-gray-700">
                            <span>Current Bill Due:</span>
                            <strong className="font-mono">₹{parseFloat(totals.total || 0).toFixed(2)}</strong>
                          </div>
                          {!isSharedCreditBucket && (
                            <div className="flex justify-between text-[11px] text-gray-700">
                              <span>Previous Overdue Ledger:</span>
                              <strong className="font-mono text-amber-900">₹{custLedgerDue.toFixed(2)}</strong>
                            </div>
                          )}
                          <div className="flex justify-between text-xs font-black text-rose-900 pt-0.5 border-t border-amber-300">
                            <span>Total Due to Collect:</span>
                            <strong className="font-mono text-xs text-rose-700">₹{(parseFloat(totals.total || 0) + custLedgerDue).toFixed(2)}</strong>
                          </div>
                        </div>
                        <p className="mt-1.5 italic text-gray-500 text-[10px]">🙏 Thank you for partnering with RAIS Agencies!</p>
                      </div>
                    )}
                  </div>

                  <div className="col-span-5 text-xs space-y-1 font-mono">
                    {parseFloat(totals.returnCredit || 0) > 0 ? (
                      <>
                        <div className="flex justify-between text-gray-600">
                          <span>Sale Subtotal:</span>
                          <span>₹{(parseFloat(totals.subtotal || 0) + parseFloat(totals.returnCredit || 0)).toFixed(2)}</span>
                        </div>
                        <div className="flex justify-between text-rose-700 font-semibold">
                          <span>Return Credit:</span>
                          <span>-₹{parseFloat(totals.returnCredit || 0).toFixed(2)}</span>
                        </div>
                        <div className="flex justify-between text-gray-800 font-semibold border-t border-gray-200 pt-0.5">
                          <span>Subtotal (Net):</span>
                          <span>₹{totals.subtotal}</span>
                        </div>
                      </>
                    ) : (
                      <div className="flex justify-between text-gray-600">
                        <span>Subtotal:</span>
                        <span>₹{totals.subtotal}</span>
                      </div>
                    )}
                    {parseFloat(totals.discount) > 0 && (
                      <div className="flex justify-between text-emerald-600">
                        <span>Discount:</span>
                        <span>-₹{totals.discount}</span>
                      </div>
                    )}
                    <div className="flex justify-between text-sm font-bold text-gray-900 border-t border-b-2 border-gray-900 py-1 font-sans">
                      <span>BILL TOTAL:</span>
                      <span className="font-mono text-base text-gray-900 font-black">₹{totals.total}</span>
                    </div>
                    {effectivePaid > 0 && (
                      <>
                        <div className="flex justify-between text-xs text-emerald-700 pt-1 font-semibold">
                          <span>Amount Received on Bill:</span>
                          <span className="font-bold">₹{effectivePaid.toFixed(2)}</span>
                        </div>
                        {surplusAmount > 0 && (
                          <div className="flex justify-between text-xs text-sky-700 font-semibold">
                            <span>Past Dues Cleared:</span>
                            <span className="font-bold">₹{surplusAmount.toFixed(2)}</span>
                          </div>
                        )}
                      </>
                    )}
                    <div className="flex justify-between text-xs text-gray-700 pt-0.5">
                      <span>This Bill Balance Due:</span>
                      <span className="font-mono font-bold text-gray-900">
                        ₹{Math.max(0, parseFloat(totals.total || 0) - billSettledAmount).toFixed(2)}
                      </span>
                    </div>
                    {!isSharedCreditBucket && (
                      <div className="flex justify-between text-xs text-amber-800 font-medium">
                        <span>Previous Ledger Balance:</span>
                        <span className="font-mono font-bold">₹{custLedgerDue.toFixed(2)}</span>
                      </div>
                    )}
                    {projectedLedgerDue > 0.01 ? (
                      <div className="flex justify-between items-center text-sm font-black text-rose-800 bg-rose-50 border-2 border-rose-300 p-2 rounded-lg font-sans mt-1.5 shadow-sm">
                        <div>
                          <div className="uppercase tracking-wider text-[10px] text-rose-900 font-black">Total Outstanding Balance:</div>
                          <div className="text-[9px] font-medium text-rose-600">{isSharedCreditBucket ? '(This Party Bill Only)' : '(This Bill + Previous Dues)'}</div>
                        </div>
                        <span className="font-mono text-base font-black text-rose-700">₹{projectedLedgerDue.toFixed(2)}</span>
                      </div>
                    ) : (
                      <div className="flex justify-between items-center text-xs font-black text-emerald-800 bg-emerald-50 border border-emerald-300 p-2 rounded-lg font-sans mt-1.5 shadow-sm">
                        <span className="uppercase tracking-wider text-[10px]">Total Outstanding Balance:</span>
                        <span className="font-mono text-xs font-bold text-emerald-700">₹0.00 (All Dues Cleared)</span>
                      </div>
                    )}
                  </div>
                </div>

                {/* Visual Product Companion Spotlight Banner (Mirrors A4 Print / WhatsApp Image) */}
                {(() => {
                  const companion = deriveRestockSuggestion(items, products, null, '', customerPricingHistory);
                  if (!companion || !companion.name) return null;
                  const encodedName = encodeURIComponent(companion.name);

                  return (
                    <div className="mt-4 p-3 bg-gradient-to-r from-amber-50/90 via-orange-50/50 to-amber-50/90 border border-amber-300 rounded-xl text-xs flex items-center justify-between gap-3 shadow-sm">
                      <div className="flex items-center gap-3">
                        <div className="w-14 h-14 rounded-lg bg-white border border-amber-200 p-1 flex items-center justify-center shrink-0 shadow-sm overflow-hidden">
                          <img
                            src={companion.image_url}
                            alt={companion.name}
                            className="w-full h-full object-contain"
                            onError={(e) => { e.currentTarget.style.display = 'none'; }}
                          />
                        </div>
                        <div>
                          <div className="flex items-center gap-1.5 mb-0.5">
                            <span className="px-1.5 py-0.5 bg-amber-200/90 text-amber-900 rounded font-black text-[9px] uppercase tracking-wider">🔥 Popular Companion</span>
                            <span className="text-[10px] font-bold text-amber-800">{companion.context_note || 'In Stock at Depot'}</span>
                          </div>
                          <div className="font-black text-sm text-gray-900">{companion.name}</div>
                          <div className="text-gray-600 text-[11px] font-medium flex items-center gap-1.5 mt-0.5">
                            <span>Pack: <strong className="text-gray-800">{companion.packaging_unit || 'PKT'}</strong></span>
                            <span>•</span>
                            <span className="text-emerald-700 font-bold">100% In Depot Stock</span>
                          </div>
                          <div className="text-[10px] text-amber-800/80 font-medium mt-0.5 italic">{companion.telugu_note}</div>
                        </div>
                      </div>
                      <div className="text-right shrink-0 print:hidden">
                        <span className="px-2.5 py-1 bg-emerald-600 text-white text-[9px] font-bold rounded uppercase tracking-wider shadow-sm block text-center">Ready to Dispatch</span>
                        <a
                          href={`https://wa.me/919347453135?text=Hi%20RAIS%20Agencies%2C%20please%20add%20${encodedName}%20to%20our%20next%20delivery`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-[10px] text-emerald-700 hover:text-emerald-800 font-bold underline mt-1 inline-block"
                        >
                          1-Tap WhatsApp Order
                        </a>
                      </div>
                    </div>
                  );
                })()}

                {/* Customer Signature & Authorised Signatory Block */}
                <div className="flex justify-between items-end mt-8 pt-4 text-[11px] text-gray-500 border-t border-gray-200">
                  <div>
                    <p className="font-bold text-gray-700">Customer Signature / Stamp</p>
                  </div>
                  <div className="text-right">
                    <p className="font-bold text-gray-700">For RAIS AGENCIES</p>
                    <p className="text-[10px] text-gray-400 mt-5">Authorised Signatory</p>
                  </div>
                </div>

                {/* Direct Quick Links (Bold Green Hyperlinks) */}
                <div className="mt-4 p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 print:hidden flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-900 shrink-0">
                    ⚡ Quick Online Links:
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <a
                      href="https://wa.me/919347453135"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-lg text-[11px] shadow-sm transition-colors"
                      title="1-Tap WhatsApp Order Desk"
                    >
                      <span>🟢 WhatsApp Orders</span>
                    </a>
                    <a
                      href="https://rais-agencies-rct.github.io/#/products"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-lg text-[11px] shadow-sm transition-colors"
                      title="Open Live Product Catalogue"
                    >
                      <span>📖 Photo Catalogue</span>
                    </a>
                    <a
                      href="https://rais-agencies-rct.github.io"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-lg text-[11px] shadow-sm transition-colors"
                      title="Open Official Website"
                    >
                      <span>🌐 Website</span>
                    </a>
                  </div>
                </div>

                {/* Print version of quick links */}
                <div className="hidden print:block mt-4 pt-2 border-t border-gray-200 text-[9px] text-gray-500">
                  <p><strong>WhatsApp:</strong> wa.me/919347453135 &nbsp;•&nbsp; <strong>Website:</strong> rais-agencies-rct.github.io &nbsp;•&nbsp; <strong>Catalogue:</strong> rais-agencies-rct.github.io/#/products</p>
                </div>
              </div>
            </div>

            {/* Preview Footer Actions */}
            <div className="print:hidden p-4 border-t border-slate-800 bg-slate-950 flex items-center justify-between gap-3 shrink-0">
              <button
                type="button"
                onClick={() => setShowPreview(false)}
                className="flex items-center gap-2 px-4 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-xs rounded-xl uppercase tracking-wider transition-colors"
              >
                <ArrowLeft className="w-4 h-4" />
                Back to Edit Form
              </button>

              <div className="flex items-center gap-2 sm:gap-3">
                <button
                  type="button"
                  onClick={() => {
                    const prevDue = parseFloat(selectedCustomerObj?.outstanding_balance || 0);
                    const billAmt = parseFloat(totals.total || 0);
                    const estClosing = prevDue + billAmt;
                    shareInvoiceOnWhatsApp({
                      invoice: {
                        invoice_number: 'PREVIEW',
                        invoice_date: invoiceDate,
                        created_at: new Date().toISOString(),
                        total_amount: totals.total,
                        payment_terms: paymentTerms,
                        customer_outstanding_balance: estClosing,
                        closing_balance: estClosing
                      },
                      customer: {
                        ...selectedCustomerObj,
                        outstanding_balance: estClosing
                      },
                      items: items,
                      products: products,
                      recentPurchases: customerPricingHistory
                    });
                  }}
                  className="flex items-center gap-1.5 px-3 sm:px-4 py-2.5 bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-400 border border-emerald-500/30 font-bold text-xs rounded-xl uppercase tracking-wider transition-colors"
                >
                  <MessageSquare className="w-4 h-4" />
                  <span className="hidden sm:inline">WhatsApp & PDF</span>
                  <span className="sm:hidden">Share & PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="flex items-center gap-2 px-3 sm:px-4 py-2.5 bg-slate-800 hover:bg-slate-750 text-slate-200 font-bold text-xs rounded-xl uppercase tracking-wider transition-colors border border-slate-700"
                >
                  <Printer className="w-4 h-4" />
                  <span className="hidden sm:inline">Print Preview</span>
                </button>
                <button
                  type="button"
                  onClick={handleSubmit}
                  disabled={submitting}
                  className="px-4 sm:px-6 py-2.5 bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-slate-950 font-black text-xs rounded-xl shadow-lg shadow-amber-500/20 uppercase tracking-wider flex items-center gap-2 transition-all transform active:scale-95"
                >
                  {submitting ? 'Generating...' : 'Confirm & Issue Invoice'}
                </button>
              </div>
            </div>
          </div>
        ) : (
          /* ─── CASE C: MAIN INVOICE BUILDER FORM ─── */
          <form onSubmit={handleSubmit} noValidate className="flex-1 flex flex-col overflow-hidden">
            
            {/* ─── PINNED PERSISTENT CUSTOMER & BILL HEADER RIBBON (100% Sticky / Never Scrolls Away) ─── */}
            <div className="bg-slate-100 dark:bg-slate-950/95 border-b border-slate-200 dark:border-slate-800 px-3 sm:px-4 py-1.5 sm:py-2 shrink-0 shadow-sm dark:shadow-lg dark:shadow-black/30 z-10 relative">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2 sm:gap-3">
                
                {/* Customer Selector with High-Visibility Context */}
                <div className="flex-1 min-w-[260px]">
                  <div className="flex items-center justify-between mb-0.5 sm:mb-1">
                    <label className="text-[10px] sm:text-[11px] font-black uppercase tracking-wider text-amber-700 dark:text-amber-400 flex items-center gap-1.5">
                      <Building2 className="w-3 sm:w-3.5 h-3 sm:h-3.5" />
                      <span>Billed To Customer / Outlet *</span>
                    </label>
                    {selectedCustomerObj ? (
                      /* Redundant on mobile because SearchableCustomerSelect already shows live Due badge inside the pill */
                      <span className={`hidden sm:inline-block text-[10px] font-mono font-bold px-2 py-0.5 rounded border ${
                        parseFloat(selectedCustomerObj.outstanding_balance || 0) > 0
                          ? 'bg-rose-500/10 text-rose-400 border-rose-500/30'
                          : 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30'
                      }`}>
                        Current Ledger Due: ₹{parseFloat(selectedCustomerObj.outstanding_balance || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                      </span>
                    ) : (
                      <span className="text-[9px] sm:text-[10px] font-black uppercase text-rose-400 bg-rose-500/10 px-2 py-0.5 rounded border border-rose-500/30 animate-pulse">
                        ⚠️ Customer Required
                      </span>
                    )}
                  </div>

                  <div className="relative">
                    <SearchableCustomerSelect
                      customers={customers}
                      selectedCustomerId={customerId}
                      onSelectCustomer={(id) => handleCustomerChange(id)}
                      required
                      placeholder="-- Click to Search & Select Customer / Outlet * --"
                    />
                  </div>

                  {/* Walk-In Cash & Cash Credit Party Recognition Card (Combined Searchable Repeat Buyer UX) */}
                  {isAnyCashOrWalkInAccount(selectedCustomerObj) && (() => {
                    const isCreditCashBucket = isCreditCashAccount(selectedCustomerObj);
                    const matchedBuyer = matchWalkinBuyer(walkinBuyers, walkinPhone, walkinName);
                    const walkinSuggestions = filterWalkinSuggestions(walkinBuyers, walkinPhone, walkinName, 7);
                    const showEmptyCreditWarning = isCreditCashBucket && !walkinName.trim() && !walkinPhone.trim() && !notes.trim();
                    const selectSuggestedBuyer = (b) => {
                      if (!b) return;
                      if (b.phone) setWalkinPhone(b.phone);
                      if (b.name && b.name !== 'Walk-in Buyer') setWalkinName(b.name);
                      if (b.address) setWalkinAddress(b.address);
                      setWalkinDropdownOpen(false);
                    };

                    return (
                      <div
                        className={`mt-2 p-2.5 sm:p-3 rounded-xl border space-y-2 relative transition-colors ${
                          isCreditCashBucket
                            ? 'bg-amber-950/25 border-amber-500/35'
                            : 'bg-emerald-950/25 border-emerald-500/30'
                        }`}
                      >
                        {/* Header Row with Account Mode & Live Repeat/New Recognition Badge */}
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[10px]">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span
                              className={`font-bold uppercase tracking-wider flex items-center gap-1 ${
                                isCreditCashBucket ? 'text-amber-300' : 'text-emerald-300'
                              }`}
                            >
                              {isCreditCashBucket ? <CreditCard className="w-3 h-3" /> : <User className="w-3 h-3" />}
                              <span>
                                {isCreditCashBucket
                                  ? 'Cash Credit Party (Recommended • Tracks Party Dues)'
                                  : 'Walk-In Retail Buyer (Optional • Saved for Repeat & Offers)'}
                              </span>
                            </span>

                            {matchedBuyer ? (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-amber-500/20 text-amber-200 border border-amber-400/35 font-bold">
                                <Sparkles className="w-2.5 h-2.5 text-amber-300" />
                                Repeat Buyer • {matchedBuyer.visits} {matchedBuyer.visits === 1 ? 'visit' : 'visits'} • ₹{Number(matchedBuyer.total_spent || 0).toLocaleString('en-IN')}
                              </span>
                            ) : (walkinPhone.trim() || walkinName.trim()) ? (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-sky-500/15 text-sky-300 border border-sky-400/30 font-semibold">
                                New Walk-In Buyer
                              </span>
                            ) : walkinBuyers.length > 0 ? (
                              <span className="text-slate-400 font-medium hidden sm:inline">
                                • {walkinBuyers.length} saved retail/credit {walkinBuyers.length === 1 ? 'buyer' : 'buyers'}
                              </span>
                            ) : null}

                            {matchedBuyer && Number(matchedBuyer.credit_due || 0) > 0 && (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-rose-500/20 text-rose-200 border border-rose-500/40 font-black animate-pulse">
                                <AlertTriangle className="w-2.5 h-2.5 text-rose-300" />
                                Open Credit Due: ₹{Number(matchedBuyer.credit_due).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                              </span>
                            )}
                          </div>

                          <div className="flex items-center gap-2">
                            {walkinBuyers.length > 0 && !walkinDropdownOpen && (
                              <button
                                type="button"
                                onClick={() => setWalkinDropdownOpen(true)}
                                className={`font-bold flex items-center gap-1 px-1.5 py-0.5 rounded border transition-colors ${
                                  isCreditCashBucket
                                    ? 'text-amber-300 border-amber-500/30 bg-amber-500/10 hover:bg-amber-500/20'
                                    : 'text-emerald-300 border-emerald-500/30 bg-emerald-500/10 hover:bg-emerald-500/20'
                                }`}
                              >
                                <History className="w-2.5 h-2.5" />
                                <span>Quick Pick ({walkinBuyers.length})</span>
                              </button>
                            )}
                            {(walkinName || walkinPhone || walkinAddress) && (
                              <button
                                type="button"
                                onClick={() => {
                                  setWalkinName('');
                                  setWalkinPhone('');
                                  setWalkinAddress('');
                                  setWalkinDropdownOpen(false);
                                }}
                                className="text-slate-400 hover:text-rose-300 font-bold"
                              >
                                Clear
                              </button>
                            )}
                          </div>
                        </div>

                        {/* 3-Column Searchable Input Strip */}
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5">
                          <div className="relative">
                            <Phone className="w-3 h-3 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                            <input
                              type="text"
                              value={walkinPhone}
                              onFocus={() => { if (walkinBuyers.length > 0) setWalkinDropdownOpen(true); }}
                              onBlur={() => setTimeout(() => setWalkinDropdownOpen(false), 160)}
                              onKeyDown={(e) => { if (e.key === 'Escape') setWalkinDropdownOpen(false); }}
                              onChange={(e) => {
                                const val = e.target.value;
                                setWalkinPhone(val);
                                setWalkinDropdownOpen(true);
                                const digits = normalizeWalkinPhone10(val);
                                if (digits.length === 10 && walkinBuyers.length > 0) {
                                  const hit = walkinBuyers.find(b => normalizeWalkinPhone10(b.phone) === digits);
                                  if (hit) {
                                    if (!walkinName && hit.name && hit.name !== 'Walk-in Buyer') setWalkinName(hit.name);
                                    if (!walkinAddress && hit.address) setWalkinAddress(hit.address);
                                  }
                                }
                              }}
                              placeholder={isCreditCashBucket ? 'Phone / WhatsApp (Recommended)' : 'Search/Enter Phone (4+ digits)'}
                              className={`w-full bg-slate-900 border border-slate-700/80 rounded-lg pl-7 pr-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none font-mono ${
                                isCreditCashBucket ? 'focus:border-amber-400' : 'focus:border-emerald-400'
                              }`}
                            />
                          </div>

                          <div className="relative">
                            <User className="w-3 h-3 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                            <input
                              type="text"
                              value={walkinName}
                              onFocus={() => { if (walkinBuyers.length > 0) setWalkinDropdownOpen(true); }}
                              onBlur={() => setTimeout(() => setWalkinDropdownOpen(false), 160)}
                              onKeyDown={(e) => { if (e.key === 'Escape') setWalkinDropdownOpen(false); }}
                              onChange={(e) => {
                                setWalkinName(e.target.value);
                                setWalkinDropdownOpen(true);
                              }}
                              placeholder={isCreditCashBucket ? 'Party / Shop Name (Recommended)' : 'Search/Enter Buyer Name'}
                              className={`w-full bg-slate-900 border border-slate-700/80 rounded-lg pl-7 pr-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none ${
                                isCreditCashBucket ? 'focus:border-amber-400' : 'focus:border-emerald-400'
                              }`}
                            />
                          </div>

                          <div className="relative">
                            <MapPin className="w-3 h-3 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                            <input
                              type="text"
                              value={walkinAddress}
                              onChange={(e) => setWalkinAddress(e.target.value)}
                              placeholder="Area / Street (Optional)"
                              className={`w-full bg-slate-900 border border-slate-700/80 rounded-lg pl-7 pr-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none ${
                                isCreditCashBucket ? 'focus:border-amber-400' : 'focus:border-emerald-400'
                              }`}
                            />
                          </div>
                        </div>

                        {/* Live Combined Autocomplete Dropdown (Matches Phone, Name, or Area across Cash + Cash Credit) */}
                        {walkinDropdownOpen && walkinSuggestions.length > 0 && (
                          <div className="absolute left-2 right-2 top-[calc(100%-4px)] mt-1 z-40 bg-slate-900/98 backdrop-blur-md border border-slate-700 rounded-xl shadow-2xl overflow-hidden">
                            <div className="px-3 py-1.5 bg-slate-950/90 border-b border-slate-800 flex items-center justify-between text-[10px]">
                              <span className="font-bold uppercase tracking-wider text-slate-400">
                                Recognized Walk-In & Cash Credit Buyers (Tap to Auto-Fill)
                              </span>
                              <button
                                type="button"
                                onMouseDown={(e) => { e.preventDefault(); setWalkinDropdownOpen(false); }}
                                className="text-slate-400 hover:text-white font-bold"
                              >
                                Close
                              </button>
                            </div>
                            <div className="max-h-56 overflow-y-auto divide-y divide-slate-800/70">
                              {walkinSuggestions.map((b) => (
                                <button
                                  key={b.key}
                                  type="button"
                                  onMouseDown={(e) => {
                                    e.preventDefault();
                                    selectSuggestedBuyer(b);
                                  }}
                                  className="w-full px-3 py-2 text-left hover:bg-slate-800/80 transition-colors flex items-center justify-between gap-2"
                                >
                                  <div className="min-w-0 flex-1">
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                      <span className="font-bold text-xs text-white truncate">{b.name}</span>
                                      {b.phone && (
                                        <span className="text-[11px] font-mono text-emerald-300 bg-emerald-500/10 px-1.5 py-0.5 rounded border border-emerald-500/20">
                                          {b.phone}
                                        </span>
                                      )}
                                      {Array.isArray(b.account_modes) && b.account_modes.length > 0 && (
                                        <span className="text-[9px] font-bold uppercase px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 border border-slate-700">
                                          {b.account_modes.join(' + ')}
                                        </span>
                                      )}
                                    </div>
                                    <div className="text-[10px] text-slate-400 truncate mt-0.5">
                                      {b.address ? `${b.address} • ` : ''}Last: {b.last_visit_date || '—'} ({b.last_invoice_number})
                                    </div>
                                  </div>
                                  <div className="text-right shrink-0 flex flex-col items-end gap-0.5">
                                    <span className="text-[10px] font-mono font-bold text-amber-300">
                                      {b.visits} {b.visits === 1 ? 'visit' : 'visits'} • ₹{Number(b.total_spent || 0).toLocaleString('en-IN')}
                                    </span>
                                    {Number(b.credit_due || 0) > 0 && (
                                      <span className="text-[10px] font-mono font-black text-rose-300 bg-rose-500/15 px-1.5 py-0.5 rounded border border-rose-500/35">
                                        Due ₹{Number(b.credit_due).toLocaleString('en-IN')}
                                      </span>
                                    )}
                                  </div>
                                </button>
                              ))}
                            </div>
                          </div>
                        )}

                        {/* Repeat Buyer History Strip OR Recommended Cash Credit Warning Strip */}
                        {matchedBuyer ? (
                          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-[11px]">
                            <span className="text-slate-300">
                              Last bill: <strong className="text-white font-mono">₹{Number(matchedBuyer.last_amount || 0).toLocaleString('en-IN')}</strong> ({matchedBuyer.last_invoice_number}) on {matchedBuyer.last_visit_date || '—'}
                            </span>
                            <div className="flex items-center gap-2">
                              {matchedBuyer.address && !walkinAddress.trim() && (
                                <button
                                  type="button"
                                  onClick={() => setWalkinAddress(matchedBuyer.address)}
                                  className="text-[10px] font-bold text-emerald-300 hover:text-emerald-200 underline"
                                >
                                  Fill Area: {matchedBuyer.address}
                                </button>
                              )}
                              {Number(matchedBuyer.credit_due || 0) > 0 && (
                                <span className="text-[10px] font-bold text-rose-300">
                                  ⚠️ {matchedBuyer.open_credit_count} open credit bill{matchedBuyer.open_credit_count === 1 ? '' : 's'} ({matchedBuyer.last_credit_invoice})
                                </span>
                              )}
                            </div>
                          </div>
                        ) : showEmptyCreditWarning ? (
                          <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-amber-500/15 border border-amber-500/35 text-[11px] text-amber-200">
                            <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                            <span>
                              <strong>Recommended:</strong> Enter Buyer / Shop Name or Phone so this credit due stays tracked separately from other CASH Account - Credit parties.
                            </span>
                          </div>
                        ) : null}
                      </div>
                    );
                  })()}

                  {/* High Overdue Credit Warning Banner */}
                  {selectedCustomerObj && parseFloat(selectedCustomerObj.outstanding_balance || 0) > 5000 && (
                    <div className="mt-2 p-2.5 rounded-xl bg-rose-500/15 border border-rose-500/40 flex items-center justify-between gap-2 text-xs animate-in fade-in duration-200">
                      <div className="flex items-center gap-2 min-w-0">
                        <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 animate-pulse" />
                        <div className="truncate">
                          <span className="font-black text-rose-300 uppercase tracking-wide">Overdue Exposure: </span>
                          <span className="text-white font-mono font-bold">₹{parseFloat(selectedCustomerObj.outstanding_balance || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })} Due</span>
                          <span className="text-slate-300 hidden sm:inline ml-1.5">• High overdue exposure! Prioritize collecting past dues.</span>
                        </div>
                      </div>
                      <span className="text-[10px] font-black uppercase text-amber-300 bg-amber-500/20 px-2 py-0.5 rounded border border-amber-500/30 shrink-0">
                        Credit Risk
                      </span>
                    </div>
                  )}
                </div>

                {/* Date, Due Date & Terms Row - Compact 3-col grid on mobile, flex row on tablet/desktop */}
                <div className="grid grid-cols-3 gap-1.5 sm:flex sm:items-center sm:gap-2 shrink-0">
                  <div className="min-w-0 sm:w-36 shrink-0">
                    <div className="flex items-center justify-between mb-0.5">
                      <label className="block text-[9px] sm:text-[10px] font-bold uppercase tracking-wider text-slate-700 dark:text-slate-400 truncate">
                        Date
                      </label>
                      <div className="flex items-center gap-1 text-[9px]">
                        <button
                          type="button"
                          onClick={() => {
                            const y = new Date();
                            y.setDate(y.getDate() - 1);
                            const yStr = `${y.getFullYear()}-${String(y.getMonth() + 1).padStart(2, '0')}-${String(y.getDate()).padStart(2, '0')}`;
                            handleInvoiceDateChange(yStr);
                          }}
                          className="text-amber-400 hover:text-amber-300 font-bold px-1 rounded bg-slate-800 border border-slate-700/60"
                          title="Set to Yesterday"
                        >
                          Y'day
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const tStr = getLocalDateString();
                            handleInvoiceDateChange(tStr);
                          }}
                          className="text-slate-300 hover:text-white font-bold px-1 rounded bg-slate-800 border border-slate-700/60"
                          title="Set to Today"
                        >
                          Today
                        </button>
                      </div>
                    </div>
                    <input
                      type="date"
                      value={invoiceDate}
                      onChange={(e) => handleInvoiceDateChange(e.target.value)}
                      required
                      className="w-full bg-slate-900 border border-slate-700/80 rounded-lg px-1.5 sm:px-2 py-1 sm:py-1.5 text-[11px] sm:text-xs text-slate-200 focus:outline-none focus:border-amber-500 font-mono shadow-inner"
                    />
                  </div>

                  <div className="min-w-0 sm:w-32 shrink-0">
                    <label className="block text-[9px] sm:text-[10px] font-bold uppercase tracking-wider text-slate-700 dark:text-slate-400 mb-0.5 truncate">
                      Due Date
                    </label>
                    <input
                      type="date"
                      value={dueDate}
                      onChange={(e) => setDueDate(e.target.value)}
                      required
                      className="w-full bg-slate-900 border border-slate-700/80 rounded-lg px-1.5 sm:px-2 py-1 sm:py-1.5 text-[11px] sm:text-xs text-slate-200 focus:outline-none focus:border-amber-500 font-mono shadow-inner"
                    />
                  </div>

                  <div className="min-w-0 sm:w-28 shrink-0">
                    <label className="block text-[9px] sm:text-[10px] font-bold uppercase tracking-wider text-slate-700 dark:text-slate-400 mb-0.5 truncate">
                      Terms
                    </label>
                    <select
                      value={paymentTerms}
                      onChange={(e) => setPaymentTerms(e.target.value)}
                      className="w-full bg-slate-900 border border-slate-700/80 rounded-lg px-1.5 sm:px-2 py-1 sm:py-1.5 text-[11px] sm:text-xs text-white focus:outline-none focus:border-amber-500 font-medium shadow-inner"
                    >
                      <option value="Cash on Delivery / Immediate Settlement" className="bg-slate-900 text-white">COD</option>
                      <option value="Immediate UPI / Online Settlement" className="bg-slate-900 text-white">UPI</option>
                      <option value="Net 7 Days" className="bg-slate-900 text-white">Net 7d</option>
                      <option value="Net 15 Days" className="bg-slate-900 text-white">Net 15d</option>
                    </select>
                  </div>
                </div>
              </div>
            </div>

            {/* Scrollable Form Body */}
            <div className="p-2 sm:p-3 pb-8 sm:pb-1.5 space-y-1.5 sm:space-y-2 overflow-y-auto flex-1 custom-scrollbar">
              {voiceNotification && (
                <div className="p-2.5 bg-amber-500/15 border border-amber-500/40 rounded-xl text-amber-300 text-xs font-bold flex items-center justify-between animate-in fade-in duration-200">
                  <div className="flex items-center gap-2">
                    <Mic className="w-4 h-4 text-amber-400 shrink-0 animate-pulse" />
                    <span>{voiceNotification}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setVoiceNotification(null)}
                    className="text-amber-400 hover:text-amber-200 p-1"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {error && !successInvoice && (
                <div className="p-3 bg-rose-500/10 border border-rose-500/30 rounded-xl text-rose-400 text-xs font-semibold flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse"></span>
                  {error}
                </div>
              )}

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 sm:gap-4 items-start">
                {/* ─── LEFT COLUMN: Touch Product Catalogue & Quick Stepper Picker (5 cols) ─── */}
                <div className="lg:col-span-5 flex flex-col space-y-2">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-amber-400 flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>Catalogue Quick Picker</span>
                    </h3>
                    <span className="text-[10px] text-slate-400 font-mono">
                      Tap + / - to build bill
                    </span>
                  </div>
                  <SmartProductSearchPicker
                    products={products}
                    categories={categories}
                    onSelectProduct={handleQuickAddProduct}
                    onDecrementProduct={handleDecrementProduct}
                    onQuickStock={(prod) => handleOpenQuickStockModal(prod, 1, -1)}
                    quantitiesByProductId={quantitiesByProductId}
                    customerPricingHistory={customerPricingHistory}
                  />
                </div>

                {/* ─── RIGHT COLUMN: Active Bill Builder & Items (7 cols) ─── */}
                <div className="lg:col-span-7 flex flex-col space-y-2 sm:space-y-2.5 bg-slate-950/40 border border-slate-800/80 rounded-2xl p-2.5 sm:p-3.5 shadow-xl">
                  {/* Clean Line Items Header Bar */}
                  <div className="flex items-center justify-between pb-1.5 border-b border-slate-800/60">
                    <div className="flex items-center gap-2">
                      <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300">
                        Line Items
                      </h3>
                      <span className="text-[11px] font-mono text-slate-500">
                        ({items.filter(i => Boolean(i.product_id)).length})
                      </span>
                      {selectedCustomerObj && (
                        <span className="hidden sm:inline text-xs font-bold text-amber-400 truncate max-w-[280px]">
                          • {selectedCustomerObj.business_name}
                          {selectedCustomerObj.contact_person ? ` (${selectedCustomerObj.contact_person})` : ''}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      {!showNotes && !notes && (
                        <button
                          type="button"
                          onClick={() => setShowNotes(true)}
                          className="text-[11px] font-medium text-slate-400 hover:text-amber-400 transition-colors"
                        >
                          {(isCreditCashAccount(selectedCustomerObj) || isWalkInCashCustomer(selectedCustomerObj)) ? '+ Party Name / Note' : '+ Delivery Note'}
                        </button>
                      )}
                      {items.some(i => i.product_id) && (
                        <button
                          type="button"
                          onClick={() => {
                            try {
                              sessionStorage.removeItem('rais_invoice_draft_session_v1');
                              localStorage.removeItem('rais_invoice_draft_session_v1');
                            } catch {}
                            setItems([{ product_id: '', quantity: 1, unit_price: 0, discount_rate: 0, packaging_unit: 'PKT' }]);
                          }}
                          className="flex items-center gap-1 text-[11px] font-bold text-rose-400 hover:text-rose-300 bg-rose-500/10 hover:bg-rose-500/20 px-2 py-0.5 rounded-lg border border-rose-500/20 transition-colors"
                          title="Clear all line items"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>Clear Items</span>
                        </button>
                      )}
                      {items.filter((i) => !i.is_return && i.product_id).length >= 2 && (
                        <button
                          type="button"
                          onClick={() => (comboPanelOpen ? setComboPanelOpen(false) : openComboPanel())}
                          className="flex items-center gap-1 text-[11px] font-bold text-purple-600 dark:text-purple-300 hover:text-purple-500 bg-purple-500/10 hover:bg-purple-500/20 px-2 py-0.5 rounded-lg border border-purple-500/30 transition-colors"
                          title="Bundle selected items into a single combo rate (hides individual rates from customer)"
                        >
                          <Package className="w-3 h-3" />
                          <span>Bundle Combo</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={addReturnRow}
                        className="flex items-center gap-1 text-[11px] font-bold text-rose-600 dark:text-rose-400 hover:text-rose-500 bg-rose-500/10 hover:bg-rose-500/20 px-2 py-0.5 rounded-lg border border-rose-500/25 transition-colors"
                        title="Add a returned item credit line to this invoice"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>Return Item</span>
                      </button>
                      <button
                        type="button"
                        onClick={addItemRow}
                        className="flex items-center gap-1 text-[11px] font-bold text-amber-700 dark:text-amber-400 hover:text-amber-600 dark:hover:text-amber-300 bg-amber-500/10 hover:bg-amber-500/20 px-2 py-0.5 rounded-lg border border-amber-500/25 transition-colors"
                      >
                        <Plus className="w-3 h-3" />
                        <span>Add Row</span>
                      </button>
                    </div>
                  </div>

                  {/* Inline Bundle as Combo Panel (hides individual item rates on customer bill) */}
                  {comboPanelOpen && (() => {
                    const eligibleRows = (items || [])
                      .map((itm, idx) => ({ itm, idx }))
                      .filter(({ itm }) => !itm?.is_return && itm?.product_id);
                    const targetTotal = Math.round(((parseFloat(comboQtyInput) || 1) * (parseFloat(comboPriceInput) || 0)) * 100) / 100;
                    const previewStats = summarizeComboStats(items, comboSelectedIndices, targetTotal > 0 ? targetTotal : null, products);
                    return (
                      <div className="p-3 bg-purple-950/30 border border-purple-500/40 rounded-xl space-y-2.5 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <div>
                            <span className="font-black text-purple-300 uppercase tracking-wider text-[11px]">Bundle Items as Combo</span>
                            <span className="text-[10px] text-slate-400 ml-2">Customer sees 1 combo price (no individual rates). Admin keeps full profit margin.</span>
                          </div>
                          <button type="button" onClick={() => setComboPanelOpen(false)} className="text-slate-400 hover:text-white text-xs font-bold px-1">✕</button>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {eligibleRows.map(({ itm, idx }) => {
                            const prod = (products || []).find((p) => p.id === itm.product_id);
                            const checked = comboSelectedIndices.includes(idx);
                            return (
                              <button
                                key={idx}
                                type="button"
                                onClick={() => toggleComboIndex(idx)}
                                className={`px-2 py-1 rounded-lg border text-[11px] font-semibold flex items-center gap-1.5 transition-colors ${
                                  checked
                                    ? 'bg-purple-500/25 border-purple-400 text-purple-100'
                                    : 'bg-slate-900/70 border-slate-700 text-slate-400 hover:text-slate-200'
                                }`}
                              >
                                <span>{checked ? '✓' : '+'}</span>
                                <span>{prod?.name || 'Item'}</span>
                                <span className="font-mono text-[10px] opacity-80">×{itm.quantity}</span>
                              </button>
                            );
                          })}
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
                          <div className="sm:col-span-5">
                            <label className="text-[10px] font-bold text-slate-400 uppercase block mb-0.5">Combo Name *</label>
                            <input
                              type="text"
                              value={comboLabelInput}
                              onChange={(e) => setComboLabelInput(e.target.value)}
                              placeholder="e.g. New Year Cafe Combo"
                              className="w-full bg-slate-950 border border-purple-500/40 rounded-lg px-2.5 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-purple-400"
                            />
                          </div>
                          <div className="sm:col-span-2">
                            <label className="text-[10px] font-bold text-slate-400 uppercase block mb-0.5">Combo Qty</label>
                            <input
                              type="number"
                              min="1"
                              step="1"
                              value={comboQtyInput}
                              onChange={(e) => setComboQtyInput(e.target.value)}
                              className="w-full bg-slate-950 border border-purple-500/40 rounded-lg px-2.5 py-1.5 text-xs text-center font-mono font-bold text-slate-100 focus:outline-none focus:border-purple-400"
                            />
                          </div>
                          <div className="sm:col-span-3">
                            <label className="text-[10px] font-bold text-slate-400 uppercase block mb-0.5">Price / Combo (₹) *</label>
                            <input
                              type="number"
                              min="1"
                              step="any"
                              value={comboPriceInput}
                              onChange={(e) => setComboPriceInput(e.target.value)}
                              placeholder={previewStats.regularSum > 0 ? `Reg ₹${previewStats.regularSum}` : 'e.g. 999'}
                              className="w-full bg-slate-950 border border-purple-500/40 rounded-lg px-2.5 py-1.5 text-xs text-right font-mono font-bold text-amber-300 focus:outline-none focus:border-purple-400"
                            />
                          </div>
                          <div className="sm:col-span-2">
                            <button
                              type="button"
                              onClick={handleApplyCombo}
                              className="w-full py-1.5 rounded-lg bg-purple-600 hover:bg-purple-500 text-white font-bold text-xs shadow-sm transition-colors"
                            >
                              Apply Combo
                            </button>
                          </div>
                        </div>
                        {comboSelectedIndices.length > 0 && (
                          <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono pt-1 border-t border-purple-500/20">
                            <span className="text-slate-400">Regular: <strong className="text-slate-200">₹{previewStats.regularSum.toFixed(2)}</strong></span>
                            <span className="text-slate-400">Combo Total: <strong className="text-purple-200">₹{previewStats.totalRevenue.toFixed(2)}</strong></span>
                            <span className="text-slate-400">Cost: <strong className="text-slate-200">{previewStats.hasMissingCost ? 'Missing' : `₹${previewStats.totalCost.toFixed(2)}`}</strong></span>
                            {!previewStats.hasMissingCost && (
                              <span className={previewStats.profit < 0 ? 'text-rose-400 font-bold' : previewStats.marginPct < 10 ? 'text-amber-300 font-bold' : 'text-emerald-400 font-bold'}>
                                Profit: ₹{previewStats.profit.toFixed(2)} ({previewStats.marginPct?.toFixed(1) ?? '0.0'}%)
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  {/* Optional Notes / Party Name Row */}
                  {(showNotes || notes) && (
                    <div className="relative animate-in fade-in duration-150">
                      <input
                        type="text"
                        value={notes}
                        onChange={(e) => setNotes(e.target.value)}
                        placeholder={isCreditCashAccount(selectedCustomerObj)
                          ? "Enter Customer / Party Name & Phone (e.g. Raju Fast Food - 9848012345) — shown on bill & WhatsApp"
                          : "Party / Customer name, delivery notes, or reference..."}
                        className={`w-full rounded-xl pl-3 pr-8 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-amber-500 shadow-inner ${
                          isCreditCashAccount(selectedCustomerObj) && !notes.trim()
                            ? 'bg-amber-950/30 border border-amber-500/60 placeholder:text-amber-300/70'
                            : 'bg-slate-950 border border-slate-800 placeholder:text-slate-500'
                        }`}
                      />
                      <button
                        type="button"
                        onClick={() => { setShowNotes(false); setNotes(''); }}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300 text-xs font-bold"
                        title="Remove note"
                      >
                        ✕
                      </button>
                    </div>
                  )}

                  {/* Line Items Section */}
                  <div>
                    {/* Table Header (Desktop Only) */}
                    <div className="hidden sm:grid grid-cols-12 gap-2 px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-500 items-center">
                      <div className="col-span-4">Catalogue Product SKU</div>
                      <div className="col-span-2 text-center">Quantity</div>
                      <div className="col-span-2 text-right">Unit Price (₹)</div>
                      <div className="col-span-1 text-center">Disc %</div>
                      <div className="col-span-2 text-right text-emerald-400 font-black">Total (₹)</div>
                      <div className="col-span-1 text-right">Action</div>
                    </div>

                    <div className="space-y-2.5">
                      {(items || []).map((item, index) => {
                        const selProd = (products || []).find(p => p?.id === item?.product_id);
                        const isRet = Boolean(item.is_return);
                        const curStock = parseFloat(selProd?.current_stock ?? 0);
                        const qtyVal = parseFloat(item.quantity) || 0;
                        const isExceedingStock = !isRet && selProd && qtyVal > curStock;
                        const isZeroStock = !isRet && selProd && curStock <= 0;
                        const isLowStock = !isRet && selProd && curStock > 0 && curStock <= parseFloat(selProd.min_stock_alert || 10);
                        const rawLineTotal = qtyVal * parseFloat(item.unit_price || 0) * (1 - ((isRet ? 0 : parseFloat(item.discount_rate || 0)) / 100));
                        const lineTotal = (isRet ? -rawLineTotal : rawLineTotal).toFixed(2);
                        const landedCost = selProd ? parseFloat(selProd.landed_cost || selProd.purchase_cost || 0) : 0;
                        const unitPriceVal = parseFloat(item.unit_price || 0);
                        const isBelowCost = !isRet && selProd && unitPriceVal > 0 && landedCost > 0 && unitPriceVal < landedCost;
                        const isCostMissing = !isRet && selProd && landedCost <= 0;

                        const isComboFirst = Boolean(
                          item.combo_group_id &&
                          items.findIndex((other) => other.combo_group_id === item.combo_group_id) === index
                        );
                        const comboBannerStats = isComboFirst
                          ? summarizeComboStats(
                              items,
                              items.map((m, mi) => (m.combo_group_id === item.combo_group_id ? mi : -1)).filter((mi) => mi >= 0),
                              null,
                              products
                            )
                          : null;

                        return (
                          <React.Fragment key={index}>
                            {isComboFirst && comboBannerStats && (
                              <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-purple-500/15 border border-purple-500/35 text-[11px]">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="px-1.5 py-0.5 rounded bg-purple-600 text-white font-black text-[9px] uppercase tracking-wider">COMBO</span>
                                  <span className="font-bold text-purple-200">{item.combo_label || 'Combo Offer'}</span>
                                  <span className="font-mono text-slate-300">
                                    ({item.combo_qty || 1} × ₹{(comboBannerStats.totalRevenue / Math.max(1, parseFloat(item.combo_qty || 1))).toFixed(2)} = <strong>₹{comboBannerStats.totalRevenue.toFixed(2)}</strong>)
                                  </span>
                                  {!comboBannerStats.hasMissingCost && (
                                    <span className={`font-mono font-bold px-1.5 py-0.2 rounded ${comboBannerStats.profit < 0 ? 'bg-rose-500/20 text-rose-300' : 'bg-emerald-500/15 text-emerald-300'}`}>
                                      Cost ₹{comboBannerStats.totalCost.toFixed(0)} · Profit ₹{comboBannerStats.profit.toFixed(0)} ({comboBannerStats.marginPct?.toFixed(1) ?? '0.0'}%)
                                    </span>
                                  )}
                                  <span className="text-[10px] text-purple-300/80 italic">Hidden rates on customer bill</span>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => handleUnbundleCombo(item.combo_group_id)}
                                  className="text-[10px] font-bold text-purple-200 hover:text-white underline"
                                >
                                  Unbundle
                                </button>
                              </div>
                            )}
                            {/* ─── DESKTOP TABLE ROW (sm and up) ─── */}
                            <div className={`hidden sm:grid grid-cols-12 gap-2 p-2 rounded-xl border transition-colors items-center ${
                              isRet
                                ? 'bg-rose-500/5 border-rose-500/40 border-l-4 border-l-rose-500'
                                : item.combo_group_id
                                  ? 'bg-purple-500/5 border-purple-500/35 border-l-4 border-l-purple-500'
                                  : 'bg-slate-950/70 border-slate-800 hover:border-slate-700'
                            }`}>
                              <div className="col-span-4">
                                <SearchableProductDropdown
                                  products={products}
                                  value={item.product_id}
                                  dataAttr={index}
                                  placeholder="-- Search & Choose SKU --"
                                  onChange={(prodId) => {
                                    handleProductChange(index, prodId);
                                    if (prodId) {
                                      setTimeout(() => {
                                        const qEl = document.querySelector(`[data-billing-qty="${index}"]`);
                                        if (qEl) { qEl.focus(); qEl.select?.(); }
                                      }, 50);
                                    }
                                  }}
                                />
                                {(selProd || isRet) && (
                                  <div className="flex items-center gap-1.5 mt-1 px-0.5 text-[10px] flex-wrap">
                                    {isRet && (
                                      <>
                                        <span className="px-1.5 py-0.5 rounded text-[9px] font-black bg-rose-500/20 text-rose-600 dark:text-rose-300 border border-rose-500/40">
                                          RETURN (CREDIT)
                                        </span>
                                        <button
                                          type="button"
                                          onClick={() => handleItemFieldChange(index, 'return_condition', item.return_condition === 'DAMAGED' ? 'GOOD' : 'DAMAGED')}
                                          className={`px-1.5 py-0.5 rounded text-[9px] font-bold border ${
                                            item.return_condition === 'DAMAGED'
                                              ? 'bg-amber-500/20 text-amber-700 dark:text-amber-300 border-amber-500/40'
                                              : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                                          }`}
                                          title="Click to toggle Good (Restock) vs Damaged"
                                        >
                                          {item.return_condition === 'DAMAGED' ? 'Damaged (No Restock)' : 'Good (Restock)'}
                                        </button>
                                      </>
                                    )}
                                    {item.combo_group_id && (
                                      <span className="px-1.5 py-0.5 rounded text-[9px] font-black bg-purple-500/20 text-purple-300 border border-purple-500/40">
                                        COMBO: {item.combo_label || 'Combo'}
                                      </span>
                                    )}
                                    {selProd && (
                                      <span className="font-mono text-slate-500">SKU: {selProd.sku}</span>
                                    )}
                                    {!isRet && selProd && (isZeroStock ? (
                                      <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-rose-500/15 text-rose-600 dark:text-rose-400 border border-rose-500/30">
                                        Out of Stock ({selProd.packaging_unit || 'PKT'})
                                      </span>
                                    ) : isLowStock ? (
                                      <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-amber-500/15 text-amber-700 dark:text-amber-400 border border-amber-500/30">
                                        Low Stock: {curStock} ({selProd.packaging_unit || 'PKT'})
                                      </span>
                                    ) : (
                                      <span className="px-1.5 py-0.5 rounded text-[9px] font-semibold bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border border-emerald-500/25">
                                        In Stock: {curStock} ({selProd.packaging_unit || 'PKT'})
                                      </span>
                                    ))}
                                    {isBelowCost && (
                                      <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-rose-500/20 text-rose-600 dark:text-rose-300 border border-rose-500/40 flex items-center gap-1" title={`Landed cost is ₹${landedCost.toFixed(2)}. Selling at ₹${unitPriceVal.toFixed(2)}`}>
                                        <AlertTriangle className="w-2.5 h-2.5 shrink-0" />
                                        <span>Below Cost (-₹{(landedCost - unitPriceVal).toFixed(1)}/unit)</span>
                                      </span>
                                    )}
                                    {isCostMissing && (
                                      <span className="px-1.5 py-0.5 rounded text-[9px] font-normal bg-slate-800/10 dark:bg-slate-800/80 text-slate-500 dark:text-slate-400 border border-slate-300 dark:border-slate-700/60" title="No purchase cost recorded in catalogue">
                                        Cost: N/A
                                      </span>
                                    )}
                                    {!isRet && selProd && (isZeroStock || isLowStock || isExceedingStock) && (
                                      <button
                                        type="button"
                                        onClick={() => handleOpenQuickStockModal(selProd, qtyVal, index)}
                                        className="px-1.5 py-0.5 rounded text-[9px] font-black bg-amber-500/20 hover:bg-amber-500/30 text-amber-700 dark:text-amber-400 border border-amber-500/40 flex items-center gap-1 transition-colors active:scale-95 cursor-pointer"
                                        title="Quick Inward Stock without losing this bill"
                                      >
                                        <Zap className="w-2.5 h-2.5 fill-current" />
                                        <span>+Stock</span>
                                      </button>
                                    )}
                                  </div>
                                )}
                              </div>

                              <div className="col-span-2">
                                <div className="flex items-center justify-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => handleAdjustQuantity(index, -1)}
                                    className="w-6 h-6 sm:w-6.5 sm:h-6.5 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-300 flex items-center justify-center shrink-0 active:scale-95 border border-slate-700"
                                    title="Decrease quantity"
                                  >
                                    <Minus className="w-3 h-3" />
                                  </button>
                                  <input
                                    type="number"
                                    min="0.1"
                                    step="any"
                                    value={item.quantity}
                                    data-billing-qty={index}
                                    onChange={(e) => handleItemFieldChange(index, 'quantity', e.target.value)}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter') {
                                        e.preventDefault();
                                        const pEl = document.querySelector(`[data-billing-price="${index}"]`);
                                        if (pEl) { pEl.focus(); pEl.select?.(); }
                                      }
                                    }}
                                    placeholder="Qty"
                                    required
                                    className={`w-full min-w-[32px] bg-slate-900 border rounded-md py-1 text-xs text-center font-bold font-mono focus:outline-none ${
                                      isExceedingStock
                                        ? 'border-rose-500/80 text-rose-400 focus:border-rose-400'
                                        : 'border-slate-800 text-amber-400 focus:border-amber-500'
                                    }`}
                                  />
                                  <button
                                    type="button"
                                    onClick={() => handleAdjustQuantity(index, 1)}
                                    className="w-6 h-6 sm:w-6.5 sm:h-6.5 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-300 flex items-center justify-center shrink-0 active:scale-95 border border-slate-700"
                                    title="Increase quantity"
                                  >
                                    <Plus className="w-3 h-3" />
                                  </button>
                                </div>
                                {isExceedingStock && (
                                  <button
                                    type="button"
                                    onClick={() => handleOpenQuickStockModal(selProd, qtyVal, index)}
                                    className="mt-0.5 w-full px-1.5 py-0.5 rounded bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-rose-300 hover:text-white text-[9px] font-black text-center flex items-center justify-center gap-1 transition-all active:scale-95 group shadow-xs cursor-pointer"
                                    title="Forgot stock inward? Click to quickly inward stock now"
                                  >
                                    <AlertTriangle className="w-2.5 h-2.5 text-rose-400 shrink-0 group-hover:animate-bounce" />
                                    <span>Exceeds ({curStock} avail)</span>
                                    <span className="px-1 py-0.2 rounded bg-amber-500 text-slate-950 font-black ml-0.5 flex items-center gap-0.5">
                                      <Zap className="w-2 h-2 fill-current" />
                                      +Stock
                                    </span>
                                  </button>
                                )}
                              </div>

                              <div className="col-span-2">
                                <div className="relative">
                                  <span className="absolute left-2 top-1.5 text-xs text-slate-500 font-mono">₹</span>
                                  <input
                                    type="number"
                                    step="1"
                                    min="0"
                                    value={item.unit_price}
                                    data-billing-price={index}
                                    onChange={(e) => handleItemFieldChange(index, 'unit_price', e.target.value)}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter') {
                                        e.preventDefault();
                                        if (index === items.length - 1) {
                                          addItemRow();
                                        }
                                      }
                                    }}
                                    placeholder="0"
                                    required
                                    className={`w-full bg-slate-900 border rounded-lg pl-5 pr-2 py-1.5 text-xs text-right font-mono font-bold focus:outline-none transition-colors ${
                                      isBelowCost
                                        ? 'border-rose-500 text-rose-300 focus:border-rose-400 bg-rose-950/20'
                                        : 'border-slate-800 text-slate-200 focus:border-amber-500'
                                    }`}
                                  />
                                </div>
                                {isBelowCost && (
                                  <div className="text-[9px] text-rose-400 font-bold flex items-center justify-end gap-1 mt-0.5" title={`Landed cost is ₹${landedCost.toFixed(2)}. Loss of ₹${(landedCost - unitPriceVal).toFixed(2)} per unit.`}>
                                    <AlertTriangle className="w-2.5 h-2.5 shrink-0" />
                                    <span>Cost: ₹{Math.round(landedCost)} (-₹{(landedCost - unitPriceVal).toFixed(0)} loss)</span>
                                  </div>
                                )}
                                {isCostMissing && unitPriceVal > 0 && (
                                  <div className="text-[9px] text-slate-500 font-normal flex items-center justify-end gap-1 mt-0.5" title="No purchase cost recorded in catalogue">
                                    <span>Cost: --</span>
                                  </div>
                                )}
                                {/* Customer Previous Invoiced Rate - 1-Click Pill */}
                                {selProd && customerPricingHistory && customerPricingHistory[item.product_id] && (
                                  <div className="flex items-center justify-end mt-1">
                                    {Math.abs(parseFloat(item.unit_price || 0) - customerPricingHistory[item.product_id].last_price) < 0.01 ? (
                                      <span 
                                        className="text-[9px] font-mono font-bold text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-1.5 py-0.5 rounded flex items-center gap-1 cursor-default shadow-xs"
                                        title={`Matches customer's last invoice ${customerPricingHistory[item.product_id].invoice_number} on ${customerPricingHistory[item.product_id].invoice_date} by ${customerPricingHistory[item.product_id].billed_by}`}
                                      >
                                        <Check className="w-2.5 h-2.5 text-emerald-400" />
                                        <span>Last Rate (₹{customerPricingHistory[item.product_id].last_price})</span>
                                      </span>
                                    ) : (
                                      <button
                                        type="button"
                                        onClick={() => handleItemFieldChange(index, 'unit_price', customerPricingHistory[item.product_id].last_price)}
                                        className={`text-[9px] font-bold px-1.5 py-0.5 rounded-md flex items-center gap-1 transition-all active:scale-95 cursor-pointer shadow-xs ${
                                          landedCost > 0 && customerPricingHistory[item.product_id].last_price < landedCost
                                            ? 'bg-rose-500/20 text-rose-300 border border-rose-500/40 hover:bg-rose-500/30'
                                            : 'bg-blue-500/20 text-blue-300 border border-blue-500/40 hover:bg-blue-500/30'
                                        }`}
                                        title={`Previous rate for this customer: ₹${customerPricingHistory[item.product_id].last_price} on ${customerPricingHistory[item.product_id].invoice_date} (${customerPricingHistory[item.product_id].invoice_number} by ${customerPricingHistory[item.product_id].billed_by}). Click to apply.`}
                                      >
                                        <span>🏷️ Last: ₹{customerPricingHistory[item.product_id].last_price}</span>
                                        <span className="underline font-normal text-[8px]">Use</span>
                                      </button>
                                    )}
                                  </div>
                                )}
                                {selProd && (!customerPricingHistory || !customerPricingHistory[item.product_id]) && customerId && (
                                  <div className="flex items-center justify-end mt-1">
                                    {pricingHistoryLoading ? (
                                      <span className="text-[9px] text-slate-400 font-sans">Loading last rate...</span>
                                    ) : pricingHistoryError ? (
                                      <button
                                        type="button"
                                        onClick={() => fetchCustomerPricingHistory(customerId)}
                                        className="text-[9px] text-amber-400 hover:text-amber-300 underline font-sans cursor-pointer"
                                        title="Could not load previous rates. Click to retry."
                                      >
                                        ⚠️ Retry last rate
                                      </button>
                                    ) : (
                                      <span className="text-[9px] text-slate-500 font-sans cursor-default" title="This customer has never purchased this SKU previously">
                                        ⭐ First time item
                                      </span>
                                    )}
                                  </div>
                                )}
                              </div>

                              <div className="col-span-1">
                                <div className="relative">
                                  <input
                                    type="number"
                                    step="0.1"
                                    min="0"
                                    max="100"
                                    value={item.discount_rate}
                                    onChange={(e) => handleItemFieldChange(index, 'discount_rate', e.target.value)}
                                    placeholder="0"
                                    className="w-full bg-slate-900 border border-slate-800 rounded-lg px-1.5 py-1.5 text-xs text-center font-mono text-slate-200 focus:outline-none focus:border-amber-500"
                                  />
                                  <span className="absolute right-1 top-1.5 text-[9px] text-slate-500 pointer-events-none">%</span>
                                </div>
                              </div>

                              {/* Col 5: Total Amount (₹) Beside Product */}
                              <div className="col-span-2 text-right flex flex-col justify-center pr-1">
                                <span className={`font-mono font-black text-xs sm:text-sm ${
                                  isRet ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'
                                }`}>
                                  {isRet ? '-' : ''}₹{Math.abs(parseFloat(lineTotal)).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                </span>
                                {isRet && (
                                  <span className="text-[9px] font-bold text-rose-500 uppercase">Credit</span>
                                )}
                                {!isRet && parseFloat(item.discount_rate || 0) > 0 && (
                                  <span className="text-[9px] font-mono text-slate-500 line-through">
                                    ₹{(qtyVal * unitPriceVal).toFixed(2)}
                                  </span>
                                )}
                              </div>

                              <div className="col-span-1 flex items-center justify-end gap-1">
                                <button
                                  type="button"
                                  onClick={() => removeItemRow(index)}
                                  disabled={items.length === 1}
                                  className="p-1.5 text-slate-500 hover:text-rose-400 hover:bg-rose-500/10 rounded-lg disabled:opacity-20 disabled:pointer-events-none transition-colors"
                                  title="Delete Line Item"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>

                        {/* ─── MOBILE CARD ROW (< sm) ─── */}
                        <div className={`sm:hidden p-3 rounded-xl border space-y-2.5 shadow-sm ${item.combo_group_id ? 'bg-purple-950/20 border-purple-500/40' : 'bg-slate-950/85 border-slate-800'}`}>
                          {/* Row 1: Product Dropdown + Delete */}
                          <div className="flex items-center gap-2">
                            <div className="flex-1 min-w-0">
                              <SearchableProductDropdown
                                products={products}
                                value={item.product_id}
                                placeholder="-- Search & Choose SKU --"
                                className="py-2"
                                onChange={(prodId) => handleProductChange(index, prodId)}
                              />
                            </div>
                            <button
                              type="button"
                              onClick={() => removeItemRow(index)}
                              disabled={items.length === 1}
                              className="p-2 text-slate-400 hover:text-rose-400 bg-slate-900 border border-slate-800 rounded-lg disabled:opacity-20 disabled:pointer-events-none transition-colors shrink-0"
                              title="Delete Line Item"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>

                          {/* Row 2: SKU & Stock Info */}
                          {selProd && (
                            <div className="flex items-center justify-between text-[10px] px-1 flex-wrap gap-1">
                              <span className="font-mono text-slate-400 truncate max-w-[150px]">SKU: {selProd.sku}</span>
                              <div className="flex items-center gap-1.5 flex-wrap">
                                {isZeroStock ? (
                                  <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-rose-500/20 text-rose-400 border border-rose-500/30">
                                    Out of Stock (0 {selProd.packaging_unit})
                                  </span>
                                ) : isLowStock ? (
                                  <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-amber-500/20 text-amber-400 border border-amber-500/30">
                                    Low Stock: {curStock} {selProd.packaging_unit}
                                  </span>
                                ) : (
                                  <span className="px-1.5 py-0.5 rounded text-[9px] font-semibold bg-emerald-500/15 text-emerald-400 border border-emerald-500/20">
                                    In Stock: {curStock} {selProd.packaging_unit}
                                  </span>
                                )}
                                {isBelowCost && (
                                  <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-rose-500/25 text-rose-300 border border-rose-500/40 flex items-center gap-0.5">
                                    <AlertTriangle className="w-2.5 h-2.5 text-rose-400 shrink-0" />
                                    <span>Below Cost (-₹{(landedCost - unitPriceVal).toFixed(0)})</span>
                                  </span>
                                )}
                                {isCostMissing && (
                                  <span className="px-1.5 py-0.5 rounded text-[9px] font-normal bg-slate-800 text-slate-400 border border-slate-700">
                                    Cost: N/A
                                  </span>
                                )}
                              </div>
                            </div>
                          )}

                          {/* Row 3: Touch Stepper, Unit Price, Disc %, and Line Total */}
                          <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-800/80">
                            {/* Stepper */}
                            <div className="flex items-center bg-slate-900 rounded-lg border border-slate-800 p-0.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => handleAdjustQuantity(index, -1)}
                                className="w-7 h-7 flex items-center justify-center text-slate-300 hover:text-white active:scale-90"
                              >
                                <Minus className="w-3 h-3" />
                              </button>
                              <input
                                type="number"
                                min="0.1"
                                step="any"
                                value={item.quantity}
                                onChange={(e) => handleItemFieldChange(index, 'quantity', e.target.value)}
                                className={`w-9 text-center text-xs font-mono font-bold bg-transparent focus:outline-none ${
                                  isExceedingStock ? 'text-rose-400' : 'text-amber-400'
                                }`}
                              />
                              <button
                                type="button"
                                onClick={() => handleAdjustQuantity(index, 1)}
                                className="w-7 h-7 flex items-center justify-center text-slate-300 hover:text-white active:scale-90"
                              >
                                <Plus className="w-3 h-3" />
                              </button>
                            </div>

                            {/* Unit Price */}
                            <div className="flex flex-col items-end shrink-0">
                              <div className={`flex items-center bg-slate-900 rounded-lg border px-2 py-1 ${
                                isBelowCost ? 'border-rose-500 bg-rose-950/20' : 'border-slate-800'
                              }`}>
                                <span className="text-[11px] text-slate-500 font-mono mr-1">₹</span>
                                <input
                                  type="number"
                                  step="1"
                                  min="0"
                                  value={item.unit_price}
                                  onChange={(e) => handleItemFieldChange(index, 'unit_price', e.target.value)}
                                  className={`w-14 text-xs font-mono font-bold bg-transparent focus:outline-none ${
                                    isBelowCost ? 'text-rose-300' : 'text-slate-200'
                                  }`}
                                />
                              </div>
                              {isBelowCost && (
                                <span className="text-[9px] text-rose-400 font-bold mt-0.5 flex items-center gap-0.5">
                                  <AlertTriangle className="w-2 h-2 shrink-0" />
                                  Cost: ₹{Math.round(landedCost)} (-₹{(landedCost - unitPriceVal).toFixed(0)})
                                </span>
                              )}
                              {isCostMissing && unitPriceVal > 0 && (
                                <span className="text-[9px] text-slate-500 font-normal mt-0.5">
                                  Cost: N/A
                                </span>
                              )}
                              {/* Customer Previous Invoiced Rate - 1-Click Pill (Mobile) */}
                              {selProd && customerPricingHistory && customerPricingHistory[item.product_id] && (
                                <div className="mt-1">
                                  {Math.abs(parseFloat(item.unit_price || 0) - customerPricingHistory[item.product_id].last_price) < 0.01 ? (
                                    <span className="text-[9px] font-mono text-emerald-400 flex items-center gap-0.5" title={`Matches last invoice ${customerPricingHistory[item.product_id].invoice_number}`}>
                                      <Check className="w-2.5 h-2.5 text-emerald-400" />
                                      <span>Last Billed</span>
                                    </span>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => handleItemFieldChange(index, 'unit_price', customerPricingHistory[item.product_id].last_price)}
                                      className={`text-[9px] font-bold px-1.5 py-0.5 rounded flex items-center gap-1 active:scale-95 transition shadow-xs ${
                                        landedCost > 0 && customerPricingHistory[item.product_id].last_price < landedCost
                                          ? 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
                                          : 'bg-blue-500/20 text-blue-300 border border-blue-500/40'
                                      }`}
                                      title={`Customer's last rate: ₹${customerPricingHistory[item.product_id].last_price} on ${customerPricingHistory[item.product_id].invoice_date}. Tap to apply.`}
                                    >
                                      <span>🏷️ ₹{customerPricingHistory[item.product_id].last_price}</span>
                                      <span className="underline text-[8px]">Use</span>
                                    </button>
                                  )}
                                </div>
                              )}
                              {selProd && (!customerPricingHistory || !customerPricingHistory[item.product_id]) && customerId && (
                                <div className="mt-1">
                                  {pricingHistoryLoading ? (
                                    <span className="text-[9px] text-slate-400 font-sans">Loading rate...</span>
                                  ) : pricingHistoryError ? (
                                    <button
                                      type="button"
                                      onClick={() => fetchCustomerPricingHistory(customerId)}
                                      className="text-[9px] text-amber-400 underline font-sans"
                                    >
                                      ⚠️ Retry rate
                                    </button>
                                  ) : (
                                    <span className="text-[9px] text-slate-500 font-sans">⭐ First time</span>
                                  )}
                                </div>
                              )}
                            </div>

                            {/* Disc % */}
                            <div className="flex items-center bg-slate-900 rounded-lg border border-slate-800 px-1.5 py-1 shrink-0">
                              <input
                                type="number"
                                step="0.1"
                                min="0"
                                max="100"
                                value={item.discount_rate}
                                onChange={(e) => handleItemFieldChange(index, 'discount_rate', e.target.value)}
                                className="w-8 text-xs font-mono text-center text-slate-200 bg-transparent focus:outline-none"
                              />
                              <span className="text-[10px] text-slate-500">%</span>
                            </div>

                            {/* Line Total */}
                            <div className="text-right shrink-0">
                              <span className="text-[9px] uppercase text-slate-500 block font-semibold">Total</span>
                              <span className="text-xs font-mono font-bold text-emerald-400">₹{lineTotal}</span>
                            </div>
                          </div>

                          {isExceedingStock && (
                            <button
                              type="button"
                              onClick={() => handleOpenQuickStockModal(selProd, qtyVal, index)}
                              className="w-full px-2 py-1 rounded bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-rose-300 text-[10px] font-bold flex items-center justify-between gap-1.5 transition-all cursor-pointer shadow-2xs active:scale-95"
                              title="Forgot stock inward? Click to quickly inward stock now"
                            >
                              <div className="flex items-center gap-1.5">
                                <AlertTriangle className="w-3 h-3 text-rose-400 shrink-0" />
                                <span>Exceeds stock ({curStock} {selProd?.packaging_unit || 'PKT'} avail)</span>
                              </div>
                              <span className="px-2 py-0.5 rounded bg-amber-500 text-slate-950 text-[9px] font-black flex items-center gap-1 shadow-2xs">
                                <Zap className="w-2.5 h-2.5 fill-current" />
                                Quick Inward
                              </span>
                            </button>
                          )}
                        </div>

                        {/* ─── DISAMBIGUATION VARIANT CHIPS ─── */}
                        {item.isAmbiguous && item.alternatives && item.alternatives.length > 0 && (
                          <div className="p-2.5 sm:p-3 bg-amber-500/10 border border-amber-500/30 rounded-xl flex flex-wrap items-center gap-2 animate-in fade-in duration-200">
                            <div className="flex items-center gap-1.5 text-[11px] font-bold text-amber-400 shrink-0">
                              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                              <span>Multiple matches:</span>
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5 flex-1 min-w-0">
                              {item.alternatives.map((alt) => {
                                const { cleanName, brandName } = formatProductDisplay(alt);
                                return (
                                  <button
                                    key={alt.id}
                                    type="button"
                                    onClick={() => handleResolveDisambiguation(index, alt)}
                                    className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-slate-900 hover:bg-amber-500 hover:text-slate-950 text-slate-200 border border-amber-500/30 transition-all flex items-center gap-1 active:scale-95 cursor-pointer shadow-sm"
                                    title={`Switch to ${alt.name} (₹${parseFloat(alt.base_price || 0).toFixed(2)})`}
                                  >
                                    <span>{cleanName}{brandName ? ` (${brandName})` : ''}</span>
                                    <span className="font-mono text-[10px] opacity-80">₹{parseFloat(alt.base_price || 0).toFixed(2)}</span>
                                  </button>
                                );
                              })}
                            </div>
                            <button
                              type="button"
                              onClick={() => handleDismissDisambiguation(index)}
                              className="text-[10px] font-medium text-slate-400 hover:text-slate-200 px-2 py-1 rounded bg-slate-900/60 hover:bg-slate-800 border border-slate-700/50 transition-colors shrink-0 ml-auto"
                            >
                              Keep current ✓
                            </button>
                          </div>
                        )}
                      </React.Fragment>
                    );
                  })}
                </div>
              </div>

              {/* ─── COUNTER COLLECTION & SETTLEMENT CONTROLS ─── */}
              <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-2.5 sm:p-3 space-y-2">
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-start">
                  {/* Bill-Level Cash Discount (₹) */}
                  <div className="sm:col-span-4">
                    <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400 mb-1.5">
                      Cash Discount (₹)
                    </label>
                    <div className="relative">
                      <span className="absolute left-2.5 top-2 text-xs text-slate-500 font-mono">₹</span>
                      <input
                        type="number"
                        step="1"
                        min="0"
                        value={invoiceDiscount}
                        onChange={(e) => setInvoiceDiscount(e.target.value)}
                        placeholder="0"
                        className="w-full bg-slate-900 border border-slate-800 rounded-lg pl-6 pr-2 py-1.5 text-xs font-mono font-bold text-slate-200 focus:outline-none focus:border-amber-500 transition-colors shadow-inner"
                      />
                    </div>
                  </div>

                  {/* Counter Amount Received Now (₹) */}
                  <div className="sm:col-span-8">
                    <div className="flex items-center justify-between mb-1.5 flex-wrap gap-1.5">
                      <label className="block text-[10px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400 shrink-0">
                        Received Now (₹)
                      </label>
                      {/* Quick Chips */}
                      <div className="flex items-center gap-1 flex-wrap">
                        <button
                          type="button"
                          onClick={() => {
                            setCollectedAmount('');
                            setCollectionLockMode('none');
                            setMarkAsPaid(false);
                            setIsSplitPayment(false);
                            setUpiSplitAmount('');
                            setCashSplitAmount('');
                            switchToCreditBucketIfWalkInCash();
                          }}
                          className={`px-2 py-0.5 rounded-lg text-[10px] font-bold border whitespace-nowrap transition-all active:scale-95 cursor-pointer ${
                            (!collectedAmount || parseFloat(collectedAmount) === 0) && !markAsPaid && !isSplitPayment
                              ? 'bg-slate-700 text-white border-slate-500'
                              : 'bg-slate-900/90 hover:bg-slate-800 text-slate-600 dark:text-slate-400 border-slate-700/80'
                          }`}
                        >
                          Credit (₹0)
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setCollectedAmount(String(parseFloat(totals.total)));
                            setCollectionLockMode('exact');
                            setMarkAsPaid(true);
                            setIsSplitPayment(false);
                            setUpiSplitAmount('');
                            setCashSplitAmount('');
                          }}
                          className={`px-2 py-0.5 rounded-lg text-[10px] font-bold border whitespace-nowrap transition-all active:scale-95 cursor-pointer ${
                            parseFloat(collectedAmount) === parseFloat(totals.total) && !isSplitPayment
                              ? 'bg-emerald-500/25 text-emerald-700 dark:text-emerald-300 border-emerald-500/70 font-black'
                              : 'bg-emerald-950/40 hover:bg-emerald-900/50 text-emerald-700 dark:text-emerald-400 border-emerald-800/60'
                          }`}
                        >
                          Exact (₹{parseFloat(totals.total).toFixed(0)})
                        </button>
                        {custLedgerDue > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              const fullClear = Math.max(0, parseFloat(totals.total) + rawCustLedgerBal).toFixed(2);
                              setCollectedAmount(String(fullClear));
                              setCollectionLockMode('full_clear');
                              setMarkAsPaid(true);
                              setIsSplitPayment(false);
                              setUpiSplitAmount('');
                              setCashSplitAmount('');
                            }}
                            className={`px-2 py-0.5 rounded-lg text-[10px] font-bold border whitespace-nowrap transition-all active:scale-95 cursor-pointer ${
                              parseFloat(collectedAmount) === (parseFloat(totals.total) + custLedgerDue) && !isSplitPayment
                                ? 'bg-amber-500/25 text-amber-800 dark:text-amber-200 border-amber-500/70 font-black'
                                : 'bg-amber-950/40 hover:bg-amber-900/50 text-amber-700 dark:text-amber-400 border-amber-800/60'
                            }`}
                            title={`Pay current bill (₹${totals.total}) + past balance (₹${custLedgerDue.toFixed(2)})`}
                          >
                            Bill+Due (₹{(parseFloat(totals.total) + custLedgerDue).toFixed(0)})
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            const next = !isSplitPayment;
                            setIsSplitPayment(next);
                            if (next) {
                              setMarkAsPaid(true);
                            }
                          }}
                          className={`px-2 py-0.5 rounded-lg text-[10px] font-bold border whitespace-nowrap transition-all active:scale-95 cursor-pointer ${
                            isSplitPayment
                              ? 'bg-amber-500/30 text-amber-800 dark:text-amber-300 border-amber-500 font-black'
                              : 'bg-amber-950/40 hover:bg-amber-900/50 text-amber-700 dark:text-amber-400 border-amber-800/60'
                          }`}
                          title="Split payment between Cash and UPI"
                        >
                          ⚡ Split
                        </button>
                      </div>
                    </div>

                    {isSplitPayment ? (
                      <div className="p-2 rounded-xl bg-slate-900/90 border border-amber-500/40 space-y-2 mt-1">
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="block text-[10px] font-bold uppercase tracking-wider text-cyan-400 mb-0.5">
                              📱 UPI (₹)
                            </label>
                            <input
                              type="number"
                              step="1"
                              min="0"
                              value={upiSplitAmount}
                              onChange={(e) => {
                                const val = e.target.value;
                                setUpiSplitAmount(val);
                                const u = parseFloat(val) || 0;
                                const c = parseFloat(cashSplitAmount) || 0;
                                setCollectedAmount(String(u + c));
                                setMarkAsPaid((u + c) >= parseFloat(totals.total) && parseFloat(totals.total) > 0);
                              }}
                              placeholder="e.g. 1500"
                              className="w-full bg-slate-950 border border-cyan-500/50 rounded-lg px-2 py-1.5 text-xs font-mono font-black text-cyan-300 focus:outline-none focus:border-cyan-400"
                            />
                          </div>
                          <div>
                            <div className="flex items-center justify-between mb-0.5">
                              <label className="block text-[10px] font-bold uppercase tracking-wider text-emerald-400">
                                💵 Cash (₹)
                              </label>
                              {parseFloat(totals.total) > (parseFloat(upiSplitAmount) || 0) && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const rem = Math.max(0, parseFloat(totals.total) - (parseFloat(upiSplitAmount) || 0));
                                    setCashSplitAmount(String(rem));
                                    const u = parseFloat(upiSplitAmount) || 0;
                                    setCollectedAmount(String(u + rem));
                                    setMarkAsPaid((u + rem) >= parseFloat(totals.total) && parseFloat(totals.total) > 0);
                                  }}
                                  className="text-[9px] text-amber-400 hover:text-amber-300 underline font-bold"
                                  title="Fill remaining balance into Cash"
                                >
                                  Rem: ₹{Math.max(0, parseFloat(totals.total) - (parseFloat(upiSplitAmount) || 0))}
                                </button>
                              )}
                            </div>
                            <input
                              type="number"
                              step="1"
                              min="0"
                              value={cashSplitAmount}
                              onChange={(e) => {
                                const val = e.target.value;
                                setCashSplitAmount(val);
                                const c = parseFloat(val) || 0;
                                const u = parseFloat(upiSplitAmount) || 0;
                                setCollectedAmount(String(u + c));
                                setMarkAsPaid((u + c) >= parseFloat(totals.total) && parseFloat(totals.total) > 0);
                              }}
                              placeholder="e.g. 200"
                              className="w-full bg-slate-950 border border-emerald-500/50 rounded-lg px-2 py-1.5 text-xs font-mono font-black text-emerald-300 focus:outline-none focus:border-emerald-400"
                            />
                          </div>
                        </div>
                        <div className="flex items-center justify-between text-[11px] pt-1 border-t border-slate-800">
                          <span className="text-slate-400">
                            Split Paid: <strong className="text-white font-mono">₹{((parseFloat(upiSplitAmount) || 0) + (parseFloat(cashSplitAmount) || 0)).toFixed(2)}</strong>
                          </span>
                          {parseFloat(totals.total) > ((parseFloat(upiSplitAmount) || 0) + (parseFloat(cashSplitAmount) || 0)) ? (
                            <span className="text-rose-400 font-bold">
                              Due: ₹{(parseFloat(totals.total) - ((parseFloat(upiSplitAmount) || 0) + (parseFloat(cashSplitAmount) || 0))).toFixed(2)}
                            </span>
                          ) : (
                            <span className="text-emerald-400 font-bold">
                              ✓ Fully Settled
                            </span>
                          )}
                        </div>
                      </div>
                    ) : (
                      <div className="relative">
                        <span className="absolute left-2.5 top-2 text-xs text-emerald-500 font-mono font-bold">₹</span>
                        <input
                          type="number"
                          step="1"
                          min="0"
                          value={collectedAmount}
                          onChange={(e) => {
                            const val = e.target.value;
                            setCollectedAmount(val);
                            setCollectionLockMode(val ? 'manual' : 'none');
                            const num = parseFloat(val) || 0;
                            if (num >= parseFloat(totals.total) && parseFloat(totals.total) > 0) {
                              setMarkAsPaid(true);
                            } else if (num < parseFloat(totals.total)) {
                              setMarkAsPaid(false);
                            }
                          }}
                          placeholder={`Enter cash/UPI received (e.g. ${totals.total})`}
                          className="w-full bg-slate-900 border border-emerald-500/40 rounded-lg pl-6 pr-2 py-1.5 text-xs font-mono font-black text-emerald-300 focus:outline-none focus:border-emerald-400 transition-colors shadow-inner placeholder:text-slate-600"
                        />
                      </div>
                    )}
                  </div>
                </div>

                {/* Checkbox Options */}
                <div className="flex items-center justify-between pt-1 border-t border-slate-800/60">
                  <label className="flex items-center gap-1.5 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      id="autoIssue"
                      checked={autoIssue}
                      onChange={(e) => setAutoIssue(e.target.checked)}
                      className="w-3.5 h-3.5 rounded border-slate-700 bg-slate-900 text-amber-500 focus:ring-0 cursor-pointer"
                    />
                    <span className="text-[11px] font-semibold text-slate-300">
                      Issue Immediately
                    </span>
                  </label>

                  <label className="flex items-center gap-1.5 cursor-pointer select-none" title="Immediately records cash settlement into ledger and zeroes invoice balance">
                    <input
                      type="checkbox"
                      id="markAsPaid"
                      checked={markAsPaid}
                      onChange={(e) => {
                        const chk = e.target.checked;
                        setMarkAsPaid(chk);
                        if (chk && (!collectedAmount || parseFloat(collectedAmount) < parseFloat(totals.total))) {
                          setCollectedAmount(String(parseFloat(totals.total)));
                          setCollectionLockMode('exact');
                          setAutoCreditSwitchNotice('');
                        } else if (!chk) {
                          if (!collectedAmount || parseFloat(collectedAmount) === parseFloat(totals.total) || parseFloat(collectedAmount) === 0) {
                            setCollectedAmount('');
                            setCollectionLockMode('none');
                            switchToCreditBucketIfWalkInCash();
                          }
                        }
                      }}
                      className="w-3.5 h-3.5 rounded border-slate-700 bg-slate-900 text-emerald-500 focus:ring-0 cursor-pointer"
                    />
                    <span className="text-[11px] font-bold text-emerald-400">
                      Paid in Full (Cash)
                    </span>
                  </label>
                </div>

                {autoCreditSwitchNotice && (
                  <div className="px-2.5 py-1.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-[11px] font-semibold text-amber-300 flex items-center justify-between gap-2">
                    <span>🔄 {autoCreditSwitchNotice}</span>
                    <button
                      type="button"
                      onClick={() => setAutoCreditSwitchNotice('')}
                      className="text-amber-400/80 hover:text-amber-200 font-bold text-xs shrink-0"
                    >
                      ✕
                    </button>
                  </div>
                )}

                {/* Live Counter Collection Breakdown Ribbon */}
                {numCollected > 0 && (
                  <div className="p-1.5 sm:p-2 rounded-lg bg-emerald-500/10 border border-emerald-500/25 text-xs font-medium space-y-1 animate-in fade-in duration-150">
                    <div className="flex items-center justify-between text-[11px] flex-wrap gap-1">
                      <span className="text-slate-300">
                        Received: <strong className="text-white font-mono">₹{numCollected.toFixed(2)}</strong>
                      </span>
                      <span className={`font-bold font-mono px-1.5 py-0.2 rounded text-[10px] ${
                        numCollected >= billTotal
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : 'bg-amber-500/20 text-amber-300'
                      }`}>
                        {numCollected >= billTotal ? '✓ INVOICE SETTLED IN FULL' : `PARTIAL (₹${remainingBillDue.toFixed(2)} REMAINING)`}
                      </span>
                    </div>

                    {surplusAmount > 0 && (
                      <div className="flex items-center justify-between text-[11px] pt-1 border-t border-emerald-500/20 text-emerald-300">
                        <span>
                          Surplus Applied to Past Dues (FIFO):
                        </span>
                        <strong className="font-mono">
                          +₹{appliedToPastDues.toFixed(2)}
                        </strong>
                      </div>
                    )}

                    {selectedCustomerObj && (
                      <div className="flex items-center justify-between text-[11px] pt-1 border-t border-emerald-500/20">
                        <span className="text-slate-400 font-medium">
                          Updated Ledger Due:
                        </span>
                        <div className="text-right font-mono font-bold">
                          <span className={projectedLedgerDue > 0 ? 'text-rose-400' : 'text-emerald-400'}>
                            ₹{projectedLedgerDue.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                          </span>
                          {custLedgerDue > 0 && (
                            <span className="text-[10px] text-slate-500 ml-1 font-normal">
                              (was ₹{custLedgerDue.toLocaleString('en-IN', { minimumFractionDigits: 2 })})
                            </span>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Over-Stock Warning Alert */}
              {overStockItems.length > 0 && (
                <div className="p-3 bg-amber-500/10 border border-amber-500/30 rounded-xl flex items-center justify-between gap-3 text-amber-300 text-xs">
                  <div className="flex items-center gap-2.5">
                    <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                    <div>
                      <span className="font-bold">Notice: </span>
                      <span>{overStockItems.length} billed item(s) exceed current stock.</span>
                    </div>
                  </div>
                </div>
              )}

              {/* Excessive Discount Alert */}
              {parseFloat(totals.discount) > parseFloat(totals.subtotal) && (
                <div className="p-3 bg-rose-500/15 border border-rose-500/30 rounded-xl flex items-center gap-2.5 text-rose-400 text-xs font-bold animate-in fade-in duration-200">
                  <AlertTriangle className="w-4 h-4 shrink-0 text-rose-400" />
                  <span>Total discount (₹{totals.discount}) exceeds subtotal (₹{totals.subtotal}). Excessive discounts resulting in negative balances are strictly prohibited.</span>
                </div>
              )}

              {/* Totals Summary Card */}
              <div className="p-2 sm:p-2.5 bg-slate-950/70 border border-slate-800 rounded-xl flex flex-col md:flex-row items-center justify-between gap-2.5 shadow-lg">
                <div className="flex items-center gap-2 text-xs text-slate-400">
                  <div className="w-5 h-5 rounded-md bg-amber-500/10 border border-amber-500/20 flex items-center justify-center text-amber-400">
                    <Calculator className="w-3 h-3" />
                  </div>
                  <div>
                    <span className="text-slate-200 font-semibold text-xs">Invoice Summary</span>
                  </div>
                </div>

                <div className="flex items-center gap-3 sm:gap-5 font-mono text-xs flex-wrap justify-end">
                  <div>
                    <span className="text-slate-500 block text-[9px] uppercase font-sans">Dispatch Weight</span>
                    <span className="text-amber-300 font-bold text-xs sm:text-sm">⚖️ {totals.weightKg} KG</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block text-[9px] uppercase font-sans">Est. Margin</span>
                    {totals.hasMissingCost ? (
                      <span className="font-bold text-xs sm:text-sm text-slate-400 flex items-center gap-1" title="Landed cost missing for 1 or more items in catalogue">
                        <span>--</span>
                        <span className="text-[9px] font-normal text-amber-400/90 bg-amber-500/10 px-1 py-0.2 rounded border border-amber-500/20">Cost Missing</span>
                      </span>
                    ) : totals.estMarginPct === '--' ? (
                      <span className="font-bold text-xs sm:text-sm text-slate-400">--</span>
                    ) : (
                      <span className={`font-bold text-xs sm:text-sm ${
                        parseFloat(totals.estMarginPct) >= 15
                          ? 'text-emerald-400'
                          : parseFloat(totals.estMarginPct) >= 8
                            ? 'text-amber-400'
                            : parseFloat(totals.estMarginPct) >= 0
                              ? 'text-rose-400'
                              : 'text-rose-300 bg-rose-950/60 px-1.5 py-0.5 rounded border border-rose-500/50'
                      }`}>
                        {totals.estMarginPct}%
                      </span>
                    )}
                  </div>
                  <div>
                    <span className="text-slate-500 block text-[9px] uppercase font-sans">Subtotal</span>
                    <span className="text-slate-300 font-bold text-xs sm:text-sm">₹{totals.subtotal}</span>
                  </div>
                  {parseFloat(totals.discount) > 0 && (
                    <div>
                      <span className="text-slate-500 block text-[9px] uppercase font-sans">Total Discount</span>
                      <span className={`font-bold text-xs sm:text-sm ${parseFloat(totals.discount) > parseFloat(totals.subtotal) ? 'text-rose-400' : 'text-emerald-400'}`}>
                        -₹{totals.discount}
                      </span>
                    </div>
                  )}
                  <div className="text-right pl-3 border-l border-slate-800">
                    {effectivePaid >= billTotal && billTotal > 0 ? (
                      <div>
                        <span className="text-emerald-400 block text-[9px] uppercase font-bold font-sans">
                          Paid in Full (₹0 Due)
                        </span>
                        <div className="flex items-center justify-end gap-1.5">
                          <span className="text-emerald-400 font-black text-base sm:text-lg">₹{totals.total}</span>
                          <span className="text-[9px] font-sans font-bold px-1.5 py-0.2 rounded bg-emerald-500/20 text-emerald-300">
                            ✓ SETTLED
                          </span>
                        </div>
                      </div>
                    ) : effectivePaid > 0 && effectivePaid < billTotal ? (
                      <div>
                        <span className="text-amber-400 block text-[9px] uppercase font-bold font-sans">
                          Remaining Bill Due
                        </span>
                        <span className="text-amber-400 font-black text-base sm:text-lg">
                          ₹{remainingBillDue.toFixed(2)}
                        </span>
                      </div>
                    ) : (
                      <div>
                        <span className="text-amber-400 block text-[9px] uppercase font-bold font-sans">
                          Grand Total Due
                        </span>
                        <span className="text-amber-400 font-black text-base sm:text-lg">
                          ₹{totals.total}
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
            {/* Closes lg:col-span-7 */}
          </div>
          {/* Closes grid-cols-12 */}
        </div>
        {/* Closes scrollable container */}

            {/* Footer Actions */}
            <div className="p-2.5 sm:p-3.5 border-t border-slate-800 bg-slate-950 flex items-center justify-between gap-2 sm:gap-3 shrink-0">
              <span className="hidden sm:inline-block text-[11px] text-slate-500 font-mono">
                Press <kbd className="px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-slate-300 text-[10px]">Esc</kbd> to exit
              </span>
              <div className="flex items-center gap-2 sm:gap-3 w-full sm:w-auto justify-between sm:justify-end">
                <button
                  type="button"
                  onClick={handleCloseModal}
                  className="px-3 sm:px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold text-xs rounded-xl uppercase tracking-wider transition-colors shrink-0"
                >
                  Cancel
                </button>

                {/* Preview Button */}
                <button
                  type="button"
                  onClick={handleOpenPreview}
                  disabled={parseFloat(totals.discount) > parseFloat(totals.subtotal)}
                  className="px-3 sm:px-4 py-2 bg-slate-900 hover:bg-slate-800 text-slate-200 hover:text-white border border-slate-700/80 font-bold text-xs rounded-xl uppercase tracking-wider flex items-center gap-1.5 transition-all hover:scale-105 shrink-0 shadow-sm disabled:opacity-30 disabled:pointer-events-none"
                >
                  <Eye className="w-3.5 h-3.5 text-amber-400" />
                  <span className="text-[11px] sm:text-xs">Preview</span>
                </button>

                <button
                  type="submit"
                  disabled={submitting || parseFloat(totals.discount) > parseFloat(totals.subtotal)}
                  className="flex-1 sm:flex-initial px-4 sm:px-6 py-2.5 bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-slate-950 font-black text-xs rounded-xl shadow-lg shadow-amber-500/20 uppercase tracking-wider flex items-center justify-center gap-1.5 sm:gap-2 transition-all transform active:scale-95 truncate disabled:opacity-40 disabled:pointer-events-none"
                >
                  {submitting 
                    ? (isEditMode ? 'Updating...' : 'Generating...') 
                    : isEditMode 
                      ? `Update Invoice` 
                      : numCollected > 0
                        ? `Issue & Collect ₹${numCollected.toFixed(0)}`
                        : autoIssue ? 'Issue Invoice' : 'Save Draft'}
                  <kbd className="hidden sm:inline-block ml-1 px-1.5 py-0.5 text-[9px] bg-slate-950/20 text-slate-950 font-mono rounded">Ctrl+↵</kbd>
                </button>
              </div>
            </div>
          </form>
        )}
      </div>

      {/* Voice Dictation Modal */}
      <VoiceDictationModal
        isOpen={voiceModalOpen}
        onClose={() => setVoiceModalOpen(false)}
        mode="INVOICE"
        customers={customers}
        products={products}
        onApplyParsedData={handleApplyVoiceData}
      />

      {/* Voice Items Append vs Replace Conflict Modal */}
      {voiceConflictPrompt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm animate-in fade-in duration-150">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 max-w-md w-full shadow-2xl space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-500/20 text-amber-400 border border-amber-500/30 flex items-center justify-center shrink-0">
                <Mic className="w-5 h-5 animate-pulse" />
              </div>
              <div>
                <h4 className="text-sm font-bold text-white">Apply Voice Items</h4>
                <p className="text-xs text-slate-400">
                  This bill already has {items.filter(i => Boolean(i.product_id)).length} line item(s).
                </p>
              </div>
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">
              You spoke <strong className="text-amber-400 font-bold">{voiceConflictPrompt.pendingData.items?.length || 0} new item(s)</strong>. How would you like to stage them onto this invoice?
            </p>
            <div className="flex flex-col sm:flex-row gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  applyStagedVoiceData(voiceConflictPrompt.pendingData, 'APPEND');
                  setVoiceConflictPrompt(null);
                }}
                className="flex-1 px-4 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 rounded-xl text-xs font-bold transition-all shadow-sm active:scale-95"
              >
                Append to Existing
              </button>
              <button
                type="button"
                onClick={() => {
                  applyStagedVoiceData(voiceConflictPrompt.pendingData, 'REPLACE');
                  setVoiceConflictPrompt(null);
                }}
                className="flex-1 px-4 py-2.5 bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-slate-950 font-black rounded-xl text-xs transition-all shadow-md active:scale-95"
              >
                Replace All Items
              </button>
            </div>
            <div className="text-center pt-1">
              <button
                type="button"
                onClick={() => setVoiceConflictPrompt(null)}
                className="text-xs text-slate-400 hover:text-white transition-colors"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Below-Cost Pricing Confirmation Modal */}
      {priceWarningModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm animate-in fade-in duration-150">
          <div className="bg-slate-900 border border-rose-500/50 rounded-2xl p-5 max-w-md w-full shadow-2xl space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-rose-500/20 text-rose-400 border border-rose-500/30 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5 text-rose-400 animate-pulse" />
              </div>
              <div>
                <h4 className="text-sm font-bold text-white">Low Price Warning</h4>
                <p className="text-xs text-rose-300">
                  {belowCostWarningItems.length} item(s) entered below landed purchase cost
                </p>
              </div>
            </div>

            <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-3 space-y-2 max-h-48 overflow-y-auto">
              {belowCostWarningItems.map((outlier, i) => (
                <div key={i} className="flex items-center justify-between text-xs border-b border-slate-800/60 pb-2 last:border-b-0 last:pb-0">
                  <div className="min-w-0 pr-2">
                    <p className="font-bold text-white truncate">{outlier.name}</p>
                    <p className="text-[10px] font-mono text-slate-400">
                      SKU: {outlier.sku} • Qty: {outlier.qty}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <span className="font-mono font-bold text-rose-400">
                      ₹{outlier.unitPrice.toFixed(2)}
                    </span>
                    <span className="text-[10px] text-slate-500 block">
                      Cost: ₹{outlier.landedCost.toFixed(2)}
                    </span>
                  </div>
                </div>
              ))}
            </div>

            <p className="text-xs text-slate-300 leading-relaxed">
              Selling below cost creates a net loss on these items. Did you mean to enter these rates, or was this a typing error?
            </p>

            <div className="flex flex-col sm:flex-row gap-2 pt-2">
              <button
                type="button"
                onClick={handleCancelPriceWarning}
                className="flex-1 px-4 py-2.5 bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-slate-950 font-black rounded-xl text-xs transition-all shadow-md active:scale-95"
              >
                ✏️ Re-Enter Price
              </button>
              <button
                type="button"
                onClick={handleConfirmBelowCostSubmit}
                className="flex-1 px-4 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white border border-slate-700 rounded-xl text-xs font-bold transition-all shadow-sm active:scale-95"
              >
                Proceed Anyway
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ─── QUICK STOCK INWARD MODAL (COUNTER ENTRY) ─── */}
      <QuickStockInwardModal
        isOpen={Boolean(quickStockTarget)}
        target={quickStockTarget}
        onClose={() => setQuickStockTarget(null)}
        onStockUpdated={handleStockUpdated}
      />

      {/* ─── AUTO-INWARD SHORTFALL CONFIRMATION MODAL ─── */}
      {autoInwardShortfallItems && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/85 backdrop-blur-sm animate-in fade-in duration-150">
          <div className="bg-slate-900 border border-amber-500/50 rounded-2xl p-5 max-w-lg w-full shadow-2xl space-y-4 animate-in zoom-in-95">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-500/20 text-amber-400 border border-amber-500/30 flex items-center justify-center shrink-0">
                <Zap className="w-5 h-5 fill-amber-400" />
              </div>
              <div>
                <h4 className="text-sm font-bold text-white flex items-center gap-2">
                  <span>Insufficient Stock Detected</span>
                  <span className="whitespace-nowrap shrink-0 text-[10px] px-2.5 py-0.5 rounded-full bg-rose-500/20 text-rose-300 border border-rose-500/30 font-mono">
                    {autoInwardShortfallItems.length} ITEM(S)
                  </span>
                </h4>
                <p className="text-xs text-slate-400">
                  Forgot to inward stock before starting this bill?
                </p>
              </div>
            </div>

            <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-3 space-y-2 max-h-52 overflow-y-auto no-scrollbar">
              {autoInwardShortfallItems.map((item, i) => (
                <div key={i} className="flex items-center justify-between text-xs border-b border-slate-800/60 pb-2 last:border-b-0 last:pb-0">
                  <div className="min-w-0 pr-2">
                    <p className="font-bold text-white truncate">{item.product.name}</p>
                    <p className="text-[10px] font-mono text-slate-400">
                      SKU: {item.product.sku} • System Stock: <span className="text-rose-400 font-bold">{item.currentStock} {item.product.packaging_unit || 'PKT'}</span>
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <span className="text-[10px] text-slate-400 block font-mono">
                      Bill Qty: <strong className="text-white">{item.billedQty}</strong>
                    </span>
                    <span className="text-[11px] font-mono font-black text-amber-400 bg-amber-500/10 px-1.5 py-0.5 rounded border border-amber-500/30">
                      +{item.shortfall} Needed
                    </span>
                  </div>
                </div>
              ))}
            </div>

            <p className="text-xs text-slate-300 leading-relaxed">
              Did you receive this stock at the depot but haven't entered the supplier purchase yet? You can auto-inward the shortfall right now and issue the invoice immediately.
            </p>

            <div className="flex flex-col sm:flex-row gap-2 pt-1">
              <button
                type="button"
                onClick={handleAutoInwardAllAndIssue}
                disabled={autoInwardSubmitting}
                className="flex-1 px-4 py-2.5 bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-slate-950 font-black rounded-xl text-xs uppercase tracking-wider transition-all shadow-md active:scale-95 flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {autoInwardSubmitting ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    <span>Inwarding Stock & Issuing...</span>
                  </>
                ) : (
                  <>
                    <Zap className="w-4 h-4 fill-current" />
                    <span>⚡ Auto-Inward & Issue Invoice</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  const firstItem = autoInwardShortfallItems[0];
                  setAutoInwardShortfallItems(null);
                  if (firstItem) {
                    handleOpenQuickStockModal(firstItem.product, firstItem.billedQty, firstItem.index);
                  }
                }}
                disabled={autoInwardSubmitting}
                className="px-4 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white border border-slate-700 rounded-xl text-xs font-bold transition-all shadow-sm active:scale-95 cursor-pointer"
              >
                Inward Manually
              </button>
            </div>

            <div className="text-center pt-0.5">
              <button
                type="button"
                onClick={() => setAutoInwardShortfallItems(null)}
                className="text-xs text-slate-400 hover:text-white transition-colors cursor-pointer"
              >
                Back to Invoice Review
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};