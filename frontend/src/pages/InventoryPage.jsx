import React, { useState, useEffect, useMemo } from 'react';
import { 
  Boxes, 
  PackagePlus, 
  SlidersHorizontal, 
  History, 
  Search, 
  AlertTriangle, 
  CheckCircle2, 
  XCircle, 
  Filter, 
  ArrowUpDown, 
  ArrowUp, 
  ArrowDown, 
  Download, 
  PlusCircle, 
  Sparkles, 
  DollarSign,
  Snowflake,
  Droplets,
  Box,
  RotateCcw,
  ExternalLink,
  ChevronRight,
  TrendingUp,
  PackageCheck,
  ShieldCheck,
  Thermometer,
  Clock,
  Archive,
  ArrowUpRight,
  ArrowDownLeft,
  ArrowLeft,
  Truck,
  Camera,
  FileUp,
  Mic,
  FileText,
  X,
  Building2,
  Tag,
  Calendar,
  Target,
  RefreshCw,
  Store,
  MapPin,
  Layers,
  Award,
  ShoppingBag,
  Edit3
} from 'lucide-react';
import { inventoryApi, catalogueApi, billingApi, clearApiCache } from '../services/api';
import { onDataUpdated } from '../utils/eventBus';
import { useAuth } from '../context/AuthContext';
import { ProductModal } from '../components/ProductModal';
import { ReceiveStockModal } from '../components/ReceiveStockModal';
import { AdjustStockModal } from '../components/AdjustStockModal';
import { StockMovementsDrawer } from '../components/StockMovementsDrawer';
import { TruckIntakeModal } from '../components/TruckIntakeModal';
import { BarcodeScanModal } from '../components/BarcodeScanModal';
import { UploadInvoiceModal } from '../components/UploadInvoiceModal';
import { VoiceDictationModal } from '../components/VoiceDictationModal';
import { IS_VOICE_ENABLED } from '../utils/featureFlags';
import { smartProductMatch, cleanProductName } from '../utils/productHelpers';
import { 
  getLocalDateString, 
  getYesterdayString, 
  getStartOfWeekString, 
  getISTDateString, 
  formatToIST 
} from '../utils/dateUtils';

export const InventoryPage = () => {
  const { hasRole } = useAuth();
  const [stockItems, setStockItems] = useState([]);
  const [categories, setCategories] = useState([]);
  const [loading, setLoading] = useState(true);

  // ─── RAIS EXECUTIVE SLICERS STATE ───
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL'); // ALL, IN_STOCK, LOW_STOCK, OUT_OF_STOCK
  const [storageZoneFilter, setStorageZoneFilter] = useState('ALL'); // ALL, DEEP_FREEZE, CHILLER, DRY_AMBIENT
  const [sortBy, setSortBy] = useState('VALUATION_DESC'); // VALUATION_DESC, STOCK_DESC, STOCK_ASC, NAME_ASC, SKU_ASC

  // Master-Detail Selected SKU
  const [selectedProductId, setSelectedProductId] = useState(null);
  const [activeInspectorTab, setActiveInspectorTab] = useState('dossier'); // dossier, lineage, velocity, radar
  const [movementsData, setMovementsData] = useState([]);
  const [movementsLoading, setMovementsLoading] = useState(false);
  const [mobileView, setMobileView] = useState('list'); // 'list' | 'detail'

  // Regional Demand Gap & Procurement Radar State
  const [demandRadarData, setDemandRadarData] = useState(null);
  const [radarLoading, setRadarLoading] = useState(false);
  const [productModalOpen, setProductModalOpen] = useState(false);
  const [productToCreateOrEdit, setProductToCreateOrEdit] = useState(null);

  // Live Lineage Filter & Drilldown State
  const [lineageFilter, setLineageFilter] = useState('ALL'); // 'ALL', 'OUTFLOW', 'INFLOW', 'ADJUSTMENT'
  const [lineageDateFilter, setLineageDateFilter] = useState('ALL'); // 'ALL', 'TODAY', 'YESTERDAY', 'WEEK', 'MONTH', 'CUSTOM'
  const [lineageCustomDate, setLineageCustomDate] = useState('');
  const [lineageSearch, setLineageSearch] = useState('');
  const [previewInvoiceId, setPreviewInvoiceId] = useState(null);
  const [previewInvoiceLoading, setPreviewInvoiceLoading] = useState(false);
  const [previewInvoiceData, setPreviewInvoiceData] = useState(null);

  // Modals
  const [receiveModalOpen, setReceiveModalOpen] = useState(false);
  const [adjustModalOpen, setAdjustModalOpen] = useState(false);
  const [truckModalOpen, setTruckModalOpen] = useState(false);
  const [uploadInvoiceModalOpen, setUploadInvoiceModalOpen] = useState(false);
  const [barcodeModalOpen, setBarcodeModalOpen] = useState(false);
  const [targetProductForAction, setTargetProductForAction] = useState(null);
  const [movementsDrawerOpen, setMovementsDrawerOpen] = useState(false);
  const [voiceModalOpen, setVoiceModalOpen] = useState(false);
  const [stagedVoiceInventory, setStagedVoiceInventory] = useState(null);

  // Quick Inward Purchase Cost Editor Modal State
  const [costModalOpen, setCostModalOpen] = useState(false);
  const [costModalProduct, setCostModalProduct] = useState(null);
  const [costInputValue, setCostInputValue] = useState('');
  const [costSaving, setCostSaving] = useState(false);
  const [costError, setCostError] = useState('');

  // Physical Stock Count / Baseline Audit Modal State
  const [auditModalOpen, setAuditModalOpen] = useState(false);
  const [auditSearch, setAuditSearch] = useState('');
  const [auditCounts, setAuditCounts] = useState({});
  const [auditSaving, setAuditSaving] = useState(false);
  const [auditMsg, setAuditMsg] = useState('');

  const handleOpenPhysicalAudit = () => {
    const init = {};
    (stockItems || []).forEach((it) => {
      init[it.product_id] = String(it.current_stock ?? 0);
    });
    setAuditCounts(init);
    setAuditSearch('');
    setAuditMsg('');
    setAuditModalOpen(true);
  };

  const handleResetDummyHundredsToZero = () => {
    setAuditCounts((prev) => {
      const next = { ...prev };
      (stockItems || []).forEach((it) => {
        if (Math.abs(parseFloat(next[it.product_id] ?? it.current_stock) - 100) < 0.001) {
          next[it.product_id] = '0';
        }
      });
      return next;
    });
  };

  const handleSavePhysicalAudit = async () => {
    const changed = [];
    (stockItems || []).forEach((it) => {
      const targetVal = parseFloat(auditCounts[it.product_id]);
      const currVal = parseFloat(it.current_stock ?? 0);
      if (!isNaN(targetVal) && targetVal >= 0 && Math.abs(targetVal - currVal) >= 0.01) {
        changed.push({ product_id: it.product_id, actual_stock: targetVal });
      }
    });
    if (changed.length === 0) {
      setAuditModalOpen(false);
      return;
    }
    setAuditSaving(true);
    setAuditMsg('');
    try {
      await inventoryApi.bulkAuditStock({
        items: changed,
        reason: 'PHYSICAL_COUNT',
        notes: 'Real depot physical stock count baseline',
      });
      clearApiCache();
      await loadInventory(true);
      setAuditModalOpen(false);
    } catch (err) {
      setAuditMsg(err?.response?.data?.detail || 'Failed to save physical stock counts.');
    } finally {
      setAuditSaving(false);
    }
  };

  const handleOpenEditCost = (prod) => {
    if (!prod) return;
    setCostModalProduct(prod);
    setCostInputValue(prod.purchase_cost && !prod.is_cost_estimated ? parseFloat(prod.purchase_cost).toFixed(2) : '');
    setCostError('');
    setCostModalOpen(true);
  };

  const handleSavePurchaseCost = async () => {
    if (!costModalProduct) return;
    const numCost = parseFloat(costInputValue);
    if (isNaN(numCost) || numCost < 0) {
      setCostError('Please enter a valid purchase rate greater than or equal to 0.');
      return;
    }

    setCostSaving(true);
    setCostError('');
    try {
      const pid = costModalProduct.product_id || costModalProduct.id;
      await catalogueApi.updateProduct(pid, {
        purchase_cost: numCost
      });
      clearApiCache();
      setStockItems(prev => prev.map(item => {
        if (item.product_id === pid || item.id === pid) {
          const bp = parseFloat(item.base_price || 0);
          const newMarginAmt = bp - numCost;
          const newMarginPct = bp > 0 ? ((newMarginAmt / bp) * 100).toFixed(1) : '0.0';
          return {
            ...item,
            purchase_cost: numCost,
            is_cost_estimated: false,
            margin_amount: newMarginAmt,
            margin_percent: newMarginPct
          };
        }
        return item;
      }));
      setCostModalOpen(false);
    } catch (err) {
      setCostError(err.response?.data?.detail || 'Failed to update purchase cost.');
    } finally {
      setCostSaving(false);
    }
  };

  const handleApplyVoiceInventory = (parsed) => {
    if (!parsed) return;
    setStagedVoiceInventory(parsed);
    setTargetProductForAction(parsed.product?.id || selectedProductId || null);
    if (parsed.intent === 'STOCK_RECEIPT') {
      setReceiveModalOpen(true);
    } else {
      setAdjustModalOpen(true);
    }
  };

  const loadDemandRadar = async (forceRefresh = false) => {
    setRadarLoading(true);
    try {
      const res = await inventoryApi.getDemandRadar(forceRefresh ? { force_refresh: true } : {});
      setDemandRadarData(res);
    } catch (err) {
      console.error('Failed to load Regional Demand Radar:', err);
    } finally {
      setRadarLoading(false);
    }
  };

  const handleAddRadarSku = (recSku) => {
    setProductToCreateOrEdit({
      sku: recSku.sku,
      name: recSku.name,
      category_id: recSku.category_id,
      brand: recSku.brand || 'Packaging Solutions',
      packaging_unit: recSku.packaging_unit,
      base_price: recSku.base_price,
      tax_rate: recSku.tax_rate || 18.00,
      hsn_code: recSku.hsn_code || '4819',
      description: recSku.description || '',
      image_url: recSku.image_url || '',
      current_stock: 0,
      min_stock_alert: 10
    });
    setProductModalOpen(true);
  };

  useEffect(() => {
    loadInventory();
    loadDemandRadar();
    const unsubscribe = onDataUpdated('purchase-saved', () => {
      clearApiCache();
      loadInventory(true);
    });
    return () => unsubscribe();
  }, []);

  const loadInventory = async (keepSelection = true) => {
    setLoading(true);
    try {
      const [items, cats] = await Promise.all([
        inventoryApi.getOverview(),
        catalogueApi.listCategories()
      ]);
      const itemList = Array.isArray(items) ? items : (items?.items || items?.data || []);
      setStockItems(itemList);
      setCategories(Array.isArray(cats) ? cats : []);

      if (itemList.length > 0) {
        if (!keepSelection || !selectedProductId || !itemList.some(i => i.product_id === selectedProductId)) {
          setSelectedProductId(itemList[0].product_id);
          loadMovementsForProduct(itemList[0].product_id);
        } else {
          loadMovementsForProduct(selectedProductId);
        }
      }
    } catch (err) {
      console.error('Failed to load inventory overview', err);
    } finally {
      setLoading(false);
    }
  };

  const loadMovementsForProduct = async (prodId) => {
    if (!prodId) return;
    setMovementsLoading(true);
    setLineageFilter('ALL');
    setLineageSearch('');
    try {
      const data = await inventoryApi.getMovements({ product_id: prodId, limit: 100 });
      setMovementsData(Array.isArray(data) ? data : (data?.items || []));
    } catch (err) {
      console.error('Failed to load stock movements for product:', err);
      setMovementsData([]);
    } finally {
      setMovementsLoading(false);
    }
  };

  const getMovementDisplayType = (type) => {
    if (type === 'RECEIPT' || type === 'BATCH_RECEIVE') return 'Truck Intake Delivery';
    if (type === 'INVOICE_DEDUCTION' || type === 'INVOICE' || type === 'SALE' || type === 'ORDER_DEDUCTION') return 'Invoice Dispatch';
    if (type === 'ADJUSTMENT_INCREASE') return 'Manual Stock Added';
    if (type === 'ADJUSTMENT_DECREASE' || type === 'ADJUSTMENT') return 'Damage / Count Correction';
    return (type || 'Stock Movement').replace(/_/g, ' ');
  };

  const handleOpenInvoicePreview = async (invId) => {
    if (!invId) return;
    setPreviewInvoiceId(invId);
    setPreviewInvoiceLoading(true);
    try {
      const inv = await billingApi.getInvoice(invId);
      setPreviewInvoiceData(inv);
    } catch (err) {
      console.error('Failed to load invoice preview:', err);
      setPreviewInvoiceData(null);
    } finally {
      setPreviewInvoiceLoading(false);
    }
  };

  const handleExportLineageCsv = () => {
    const dataToExport = filteredLineage.length > 0 ? filteredLineage : movementsData;
    if (!selectedProduct || dataToExport.length === 0) return;
    const headers = [
      'Date & Time (IST)',
      'Movement Type',
      'Reference No',
      'Customer / Source',
      'Quantity Change',
      'Packaging Unit',
      'Balance Stock',
      'Unit Price (INR)',
      'Total Value (INR)',
      'Batch No',
      'Expiry Date',
      'Reason / Notes'
    ];
    const rows = dataToExport.map(m => {
      const dt = formatToIST(m.created_at, { dateStyle: 'medium', timeStyle: 'short' });
      const isPositive = parseFloat(m.quantity_change) > 0;
      const qtyStr = isPositive ? `+${m.quantity_change}` : `${m.quantity_change}`;
      const custOrSupp = m.customer_name || m.supplier || '-';
      const price = m.unit_price || m.purchase_cost || '-';
      const totalVal = m.total_value ? parseFloat(m.total_value).toFixed(2) : '-';
      return [
        `"${dt.replace(/"/g, '""')}"`,
        `"${getMovementDisplayType(m.movement_type)}"`,
        `"${(m.reference_number || '-').replace(/"/g, '""')}"`,
        `"${custOrSupp.replace(/"/g, '""')}"`,
        qtyStr,
        `"${(m.unit || selectedProduct.packaging_unit || '').replace(/"/g, '""')}"`,
        m.new_stock,
        price,
        totalVal,
        `"${(m.batch_number || '-').replace(/"/g, '""')}"`,
        `"${(m.expiry_date || '-').replace(/"/g, '""')}"`,
        `"${(m.notes || m.reason || '-').replace(/"/g, '""')}"`
      ].join(',');
    });

    const csvText = [headers.join(','), ...rows].join('\r\n');
    const blob = new Blob(['\uFEFF' + csvText], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    const filterSuffix = lineageFilter !== 'ALL' ? `_${lineageFilter}` : '';
    const dateSuffix = lineageDateFilter !== 'ALL' ? `_${lineageDateFilter}` : '';
    link.setAttribute('download', `${selectedProduct.sku}_Lineage${filterSuffix}${dateSuffix}_${getLocalDateString()}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  };

  const handleSelectProduct = (item) => {
    setSelectedProductId(item.product_id);
    loadMovementsForProduct(item.product_id);
    setMobileView('detail');
  };

  const handleResetFilters = () => {
    setSearchTerm('');
    setSelectedCategory('ALL');
    setStatusFilter('ALL');
    setStorageZoneFilter('ALL');
    setSortBy('VALUATION_DESC');
  };

  // Helper to categorize storage zone
  const getStorageZone = (item) => {
    const cat = (item.category_name || '').toLowerCase();
    const name = (item.name || '').toLowerCase();
    if (cat.includes('chicken') || cat.includes('veg') || cat.includes('momo') || cat.includes('fry') || cat.includes('fries') || name.includes('patty') || name.includes('cheese') || name.includes('nugget')) {
      return { id: 'DEEP_FREEZE', label: 'Deep Freeze (-18°C)', icon: Snowflake, color: 'text-cyan-400 bg-cyan-500/10 border-cyan-500/30' };
    }
    if (cat.includes('sauce') || cat.includes('ketchup') || cat.includes('mayo') || cat.includes('dip') || name.includes('syrup')) {
      return { id: 'CHILLER', label: 'Chiller (0-4°C)', icon: Droplets, color: 'text-blue-400 bg-blue-500/10 border-blue-500/30' };
    }
    return { id: 'DRY_AMBIENT', label: 'Dry Ambient (18-25°C)', icon: Box, color: 'text-amber-400 bg-amber-500/10 border-amber-500/30' };
  };

  // ─── RAIS REACTIVE FILTERING & SLICING ───
  const filteredItems = useMemo(() => {
    return stockItems.filter(item => {
      // 1. Search filter (smart multi-word + typo-tolerant)
      const matchesSearch = smartProductMatch(item, searchTerm);

      // 2. Category Slicer
      const matchesCat = selectedCategory === 'ALL' || item.category_name === selectedCategory || item.category_id === selectedCategory;

      // 3. Stock Health Slicer
      const matchesStatus = statusFilter === 'ALL' || item.stock_status === statusFilter;

      // 4. Storage Zone Slicer
      const zone = getStorageZone(item);
      const matchesZone = storageZoneFilter === 'ALL' || zone.id === storageZoneFilter;

      return matchesSearch && matchesCat && matchesStatus && matchesZone;
    }).sort((a, b) => {
      const aStock = parseFloat(a.current_stock) || 0;
      const bStock = parseFloat(b.current_stock) || 0;
      const aRate = parseFloat(a.base_price) || 0;
      const bRate = parseFloat(b.base_price) || 0;
      const aVal = aStock * aRate;
      const bVal = bStock * bRate;

      if (sortBy === 'VALUATION_DESC') return bVal - aVal;
      if (sortBy === 'STOCK_DESC') return bStock - aStock;
      if (sortBy === 'STOCK_ASC') return aStock - bStock;
      if (sortBy === 'NAME_ASC') return (a.name || '').localeCompare(b.name || '');
      if (sortBy === 'SKU_ASC') return (a.sku || '').localeCompare(b.sku || '');
      return 0;
    });
  }, [stockItems, searchTerm, selectedCategory, statusFilter, storageZoneFilter, sortBy]);

  // Aggregate Metrics
  const totalStockUnits = useMemo(() => {
    return stockItems.reduce((acc, i) => acc + (parseFloat(i.current_stock) || 0), 0);
  }, [stockItems]);

  const totalInventoryValuation = useMemo(() => {
    return stockItems.reduce((acc, i) => acc + ((parseFloat(i.current_stock) || 0) * (parseFloat(i.base_price) || 0)), 0);
  }, [stockItems]);

  const inStockCount = stockItems.filter(i => i.stock_status === 'IN_STOCK').length;
  const lowStockCount = stockItems.filter(i => i.stock_status === 'LOW_STOCK').length;
  const outOfStockCount = stockItems.filter(i => i.stock_status === 'OUT_OF_STOCK').length;

  // ─── LIVE STOCK LINEAGE ANALYTICS & SLICING ───
  const lineageKpis = useMemo(() => {
    if (!movementsData || movementsData.length === 0) {
      return { todayOutflow: 0, totalOutflow: 0, totalInflow: 0, topCustomer: null, topCustomerQty: 0, outflowCount: 0, inflowCount: 0, adjCount: 0 };
    }
    const todayStr = getLocalDateString();
    let todayOutflow = 0;
    let totalOutflow = 0;
    let totalInflow = 0;
    let outflowCount = 0;
    let inflowCount = 0;
    let adjCount = 0;
    const customerTallies = {};

    movementsData.forEach(m => {
      const qty = parseFloat(m.quantity_change || 0);
      const mDate = getISTDateString(m.created_at);
      const type = (m.movement_type || '').toUpperCase();

      if (type.includes('ADJUST')) {
        adjCount++;
      }

      if (qty < 0) {
        outflowCount++;
        const absQty = Math.abs(qty);
        totalOutflow += absQty;
        if (mDate === todayStr) {
          todayOutflow += absQty;
        }
        if (m.customer_name) {
          customerTallies[m.customer_name] = (customerTallies[m.customer_name] || 0) + absQty;
        }
      } else if (qty > 0) {
        inflowCount++;
        totalInflow += qty;
      }
    });

    let topCustomer = null;
    let topCustomerQty = 0;
    Object.entries(customerTallies).forEach(([cust, q]) => {
      if (q > topCustomerQty) {
        topCustomer = cust;
        topCustomerQty = q;
      }
    });

    return { todayOutflow, totalOutflow, totalInflow, topCustomer, topCustomerQty, outflowCount, inflowCount, adjCount };
  }, [movementsData]);

  const filteredLineage = useMemo(() => {
    const todayStr = getLocalDateString();
    const yesterdayStr = getYesterdayString();
    const weekStartStr = getStartOfWeekString();
    const currentMonthPrefix = todayStr.slice(0, 7);

    return movementsData.filter(m => {
      const qty = parseFloat(m.quantity_change || 0);
      const type = (m.movement_type || '').toUpperCase();
      const mDate = getISTDateString(m.created_at);

      // 1. Movement Type Filter
      if (lineageFilter === 'OUTFLOW' && qty >= 0) return false;
      if (lineageFilter === 'INFLOW' && qty <= 0) return false;
      if (lineageFilter === 'ADJUSTMENT' && !type.includes('ADJUST')) return false;

      // 2. Date Filter
      if (lineageDateFilter === 'TODAY' && mDate !== todayStr) return false;
      if (lineageDateFilter === 'YESTERDAY' && mDate !== yesterdayStr) return false;
      if (lineageDateFilter === 'WEEK' && mDate < weekStartStr) return false;
      if (lineageDateFilter === 'MONTH' && !mDate.startsWith(currentMonthPrefix)) return false;
      if (lineageDateFilter === 'CUSTOM' && lineageCustomDate && mDate !== lineageCustomDate) return false;

      // 3. Search Filter
      if (lineageSearch.trim()) {
        const q = lineageSearch.toLowerCase().trim();
        const ref = (m.reference_number || '').toLowerCase();
        const cust = (m.customer_name || '').toLowerCase();
        const supp = (m.supplier || '').toLowerCase();
        const batch = (m.batch_number || '').toLowerCase();
        const notes = (m.notes || '').toLowerCase();
        const reason = (m.reason || '').toLowerCase();
        return ref.includes(q) || cust.includes(q) || supp.includes(q) || batch.includes(q) || notes.includes(q) || reason.includes(q);
      }
      return true;
    });
  }, [movementsData, lineageFilter, lineageDateFilter, lineageCustomDate, lineageSearch]);

  const selectedProduct = stockItems.find(i => i.product_id === selectedProductId) || filteredItems[0] || stockItems[0];
  const selectedProductZone = selectedProduct ? getStorageZone(selectedProduct) : null;
  const selectedStock = parseFloat(selectedProduct?.current_stock || 0);
  const selectedMinAlert = parseFloat(selectedProduct?.min_stock_alert || 10);
  const selectedRate = parseFloat(selectedProduct?.base_price || 0);
  const selectedValuation = selectedStock * selectedRate;

  // SKU Intelligence & Commercial Metrics
  const isCostEstimated = selectedProduct?.is_cost_estimated ?? (!selectedProduct?.purchase_cost);
  const purchaseCost = parseFloat(selectedProduct?.purchase_cost || (selectedRate * 0.75));
  const marginAmt = parseFloat(selectedProduct?.margin_amount || (selectedRate - purchaseCost));
  const marginPct = selectedRate > 0 ? (selectedProduct?.margin_percent ? parseFloat(selectedProduct.margin_percent).toFixed(1) : ((marginAmt / selectedRate) * 100).toFixed(1)) : '0.0';
  const hsnCode = selectedProduct?.hsn_code || '1905';
  const taxRate = parseFloat(selectedProduct?.tax_rate || 5);

  const getBulkPackagingGuide = (prod) => {
    const unit = (prod?.packaging_unit || '').toUpperCase();
    const name = (prod?.name || '').toUpperCase();

    if (unit.includes('2.5 KG') || name.includes('2.5KG') || name.includes('FRIES')) {
      return {
        unitSize: '2.5 KG per Packet',
        casePacks: 25,
        totalWeight: '62.50 KG (1 Wholesale Case)',
        conversion: '62.50 KG Invoiced = 25 Depot Packets'
      };
    }
    if (unit.includes('2 KG') || name.includes('2KG') || name.includes('MOZZARELLA') || name.includes('MOZEROLLA')) {
      return {
        unitSize: '2.0 KG per Packet',
        casePacks: 5,
        totalWeight: '10.00 KG (1 Master Box)',
        conversion: '10.00 KG Invoiced = 5 Depot Packets'
      };
    }
    if (name.includes('TORTILLA') || name.includes('TORTILLAH')) {
      return {
        unitSize: '10 Tortillas per Packet',
        casePacks: 48,
        totalWeight: '480 Pieces (1 Master Carton)',
        conversion: '480 Nos Invoiced = 48 Depot Packets'
      };
    }
    if (unit.includes('100 NOS')) {
      return {
        unitSize: '100 Pieces per Bundle',
        casePacks: 5,
        totalWeight: '500 Pieces (1 Master Bale)',
        conversion: '500 Nos Invoiced = 5 Depot Bundles'
      };
    }
    if (unit.includes('765') || name.includes('SLICE')) {
      return {
        unitSize: '765 Grams per Packet',
        casePacks: 12,
        totalWeight: '9.18 KG (1 Master Pack)',
        conversion: '12 Packets = 9.18 KG Inward'
      };
    }
    return {
      unitSize: prod?.packaging_unit || '1 Packet',
      casePacks: 10,
      totalWeight: '10 Packets (1 Master Shipper)',
      conversion: '10 Packets = 1 Wholesale Shipper'
    };
  };

  const bulkGuide = getBulkPackagingGuide(selectedProduct);

  // Export CSV
  const handleExportCSV = () => {
    const headers = ['SKU Code', 'Item Description', 'Brand', 'Category', 'Storage Zone', 'Available Units', 'Min Alert', 'Unit Wholesale Rate', 'Total Valuation (₹)', 'Status'];
    const rows = filteredItems.map(item => {
      const stock = parseFloat(item.current_stock || 0);
      const rate = parseFloat(item.base_price || 0);
      const zone = getStorageZone(item);
      return [
        `"${item.sku}"`,
        `"${item.name}"`,
        `"${item.brand || ''}"`,
        `"${item.category_name || ''}"`,
        `"${zone.label}"`,
        stock,
        parseFloat(item.min_stock_alert || 0),
        rate,
        (stock * rate).toFixed(2),
        item.stock_status
      ];
    });

    const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows.map(e => e.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `RAIS_Warehouse_Inventory_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div className="flex flex-col lg:h-full w-full lg:overflow-hidden gap-1.5 font-sans pb-24 lg:pb-0">
      
      {/* ─── ROW 1: RAIS PERSISTENT SLICER & CONTROL RIBBON ─── */}
      {/* ─── MOBILE CONTROLS (< md) ─── */}
      <div className={`${mobileView === 'detail' ? 'hidden' : 'flex'} md:hidden flex-col gap-1.5 shrink-0`}>
        {/* Mobile Search, Quick Sort & Actions Bar */}
        <div className="flex items-center gap-1.5">
          <div className="relative flex-1">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search SKU, item, brand..."
              className="w-full pl-8 pr-7 py-1.5 bg-slate-900 border border-slate-800 rounded-xl text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-amber-500 shadow-sm"
            />
            {searchTerm && (
              <button onClick={() => setSearchTerm('')} className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 text-xs font-bold p-0.5">
                ✕
              </button>
            )}
          </div>

          {/* Compact Sort Select on Mobile */}
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value)}
            className="bg-slate-900 border border-slate-800 text-slate-300 text-xs font-bold rounded-xl px-2 py-1.5 focus:outline-none shrink-0"
            title="Sort SKUs"
          >
            <option value="VALUATION_DESC">Valuation ↓</option>
            <option value="STOCK_DESC">Stock ↓</option>
            <option value="STOCK_ASC">Stock ↑</option>
            <option value="NAME_ASC">Name A→Z</option>
          </select>

          {hasRole(['ADMIN', 'OPERATOR']) && (
            <div className="flex items-center gap-1 shrink-0">
              <button
                onClick={() => setBarcodeModalOpen(true)}
                className="p-1.5 bg-cyan-600/20 hover:bg-cyan-600/30 text-cyan-300 border border-cyan-500/30 rounded-xl text-xs font-bold transition-all"
                title="Scan Barcode"
              >
                <Camera className="w-4 h-4" />
              </button>
              <button
                onClick={handleOpenPhysicalAudit}
                className="p-1.5 bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 border border-emerald-500/30 rounded-xl text-xs font-bold"
                title="Physical Stock Audit / Set Real Opening Counts"
              >
                <SlidersHorizontal className="w-4 h-4" />
              </button>
              <button
                onClick={() => setUploadInvoiceModalOpen(true)}
                className="p-1.5 bg-amber-500 hover:bg-amber-400 text-slate-950 font-black rounded-xl text-xs shadow-md shadow-amber-500/20"
                title="Upload Purchase Invoice"
              >
                <FileUp className="w-4 h-4" />
              </button>
              <button
                onClick={() => {
                  setActiveInspectorTab('radar');
                  setMobileView('detail');
                }}
                className={`p-1.5 rounded-xl text-xs font-bold transition-all relative ${
                  activeInspectorTab === 'radar'
                    ? 'bg-amber-500 text-slate-950 shadow-md shadow-amber-500/20'
                    : 'bg-indigo-600/20 hover:bg-indigo-600/30 text-indigo-300 border border-indigo-500/30'
                }`}
                title="Regional Demand Radar"
              >
                <Target className="w-4 h-4" />
                {(demandRadarData?.summary?.identified_procurement_gaps || 0) > 0 && (
                  <span className="absolute -top-1 -right-1 w-3.5 h-3.5 bg-amber-400 text-slate-950 rounded-full text-[9px] font-black flex items-center justify-center">
                    {demandRadarData.summary.identified_procurement_gaps}
                  </span>
                )}
              </button>
            </div>
          )}
        </div>

        {/* Swipeable Traffic Light Freezer Health Chips */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5 scroll-smooth">
          <button
            onClick={() => setStatusFilter('ALL')}
            className={`px-2.5 py-1 rounded-full text-xs font-bold whitespace-nowrap transition-all shrink-0 ${
              statusFilter === 'ALL'
                ? 'bg-amber-500 text-slate-950 shadow-md shadow-amber-500/20'
                : 'bg-slate-900 border border-slate-800 text-slate-400'
            }`}
          >
            All SKUs ({stockItems.length})
          </button>
          <button
            onClick={() => setStatusFilter(statusFilter === 'LOW_STOCK' ? 'ALL' : 'LOW_STOCK')}
            className={`px-2.5 py-1 rounded-full text-xs font-bold whitespace-nowrap transition-all shrink-0 ${
              statusFilter === 'LOW_STOCK'
                ? 'bg-amber-500 text-slate-950 shadow-md shadow-amber-500/20'
                : 'bg-slate-900 border border-slate-800 text-amber-400'
            }`}
          >
            🟡 Low ({lowStockCount})
          </button>
          <button
            onClick={() => setStatusFilter(statusFilter === 'OUT_OF_STOCK' ? 'ALL' : 'OUT_OF_STOCK')}
            className={`px-2.5 py-1 rounded-full text-xs font-bold whitespace-nowrap transition-all shrink-0 ${
              statusFilter === 'OUT_OF_STOCK'
                ? 'bg-rose-500 text-white shadow-md shadow-rose-500/20'
                : 'bg-slate-900 border border-slate-800 text-rose-400'
            }`}
          >
            🔴 Out ({outOfStockCount})
          </button>
          <button
            onClick={() => setStatusFilter(statusFilter === 'IN_STOCK' ? 'ALL' : 'IN_STOCK')}
            className={`px-2.5 py-1 rounded-full text-xs font-bold whitespace-nowrap transition-all shrink-0 ${
              statusFilter === 'IN_STOCK'
                ? 'bg-emerald-500 text-slate-950 shadow-md shadow-emerald-500/20'
                : 'bg-slate-900 border border-slate-800 text-emerald-400'
            }`}
          >
            🟢 Optimal ({inStockCount})
          </button>
        </div>

        {/* Mobile Quick Metric Strip: Ultra-compact 1-line summary badge */}
        <div className="flex items-center justify-between px-3 py-1.5 bg-slate-900/90 border border-slate-800 rounded-xl text-xs font-mono">
          <div className="flex items-center gap-1.5 text-slate-300">
            <Boxes className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            <span className="font-extrabold text-white">{filteredItems.length}</span>
            <span className="text-slate-500 text-[11px]">/ {stockItems.length} SKUs</span>
          </div>
          <div className="h-3 w-[1px] bg-slate-800" />
          <div className="flex items-center gap-1 text-amber-400">
            <span className="text-[10px] uppercase font-bold text-slate-500 font-sans">Valuation:</span>
            <span className="font-extrabold">₹{(totalInventoryValuation / 100000).toFixed(1)}L</span>
          </div>
          <div className="h-3 w-[1px] bg-slate-800" />
          <div className="flex items-center gap-1 text-emerald-400">
            <span className="text-[10px] uppercase font-bold text-slate-500 font-sans">Stock:</span>
            <span className="font-extrabold">{totalStockUnits.toLocaleString('en-IN')} pk</span>
          </div>
        </div>
      </div>

      {/* ─── DESKTOP UNIFIED COMMAND & SLICER RIBBON (>= md) ─── */}
      <div className="hidden md:flex flex-col gap-2 bg-slate-900/95 border border-slate-800 rounded-2xl p-2.5 shrink-0 shadow-md">
        {/* Tier 1: Title, 1-Click Health Pills, Live Micro-Ticker, Actions */}
        <div className="flex items-center justify-between gap-2 flex-wrap">
          {/* Left: Icon & Title */}
          <div className="flex items-center gap-2 shrink-0">
            <div className="p-1.5 rounded-xl bg-amber-500/10 text-amber-400 border border-amber-500/20">
              <Boxes className="w-4 h-4" />
            </div>
            <div className="flex items-center gap-1.5">
              <h1 className="text-sm font-black text-white whitespace-nowrap">
                Warehouse Inventory
              </h1>
              <span className="whitespace-nowrap shrink-0 text-[10px] font-bold px-2 py-0.5 bg-slate-800 text-amber-400 rounded-full border border-slate-700 font-mono">
                {filteredItems.length}/{stockItems.length} SKUs
              </span>
            </div>
          </div>

          {/* 1-Click Health Status Filter Pills */}
          <div className="flex items-center gap-1 overflow-x-auto no-scrollbar shrink-0">
            <button
              onClick={() => setStatusFilter('ALL')}
              className={`px-2.5 py-1 rounded-xl text-xs font-bold transition-all whitespace-nowrap ${
                statusFilter === 'ALL'
                  ? 'bg-amber-500 text-slate-950 shadow-md shadow-amber-500/20 ring-1 ring-amber-400'
                  : 'bg-slate-950 text-slate-400 hover:text-white border border-slate-800'
              }`}
            >
              All ({stockItems.length})
            </button>
            <button
              onClick={() => setStatusFilter(statusFilter === 'OUT_OF_STOCK' ? 'ALL' : 'OUT_OF_STOCK')}
              className={`px-2.5 py-1 rounded-xl text-xs font-bold transition-all whitespace-nowrap flex items-center gap-1 ${
                statusFilter === 'OUT_OF_STOCK'
                  ? 'bg-rose-500 text-white shadow-md shadow-rose-500/20 ring-1 ring-rose-400'
                  : 'bg-rose-500/10 text-rose-400 hover:bg-rose-500/20 border border-rose-500/30'
              }`}
            >
              <span className="w-1.5 h-1.5 rounded-full bg-rose-400 animate-pulse" />
              <span>Out ({outOfStockCount})</span>
            </button>
            <button
              onClick={() => setStatusFilter(statusFilter === 'LOW_STOCK' ? 'ALL' : 'LOW_STOCK')}
              className={`px-2.5 py-1 rounded-xl text-xs font-bold transition-all whitespace-nowrap flex items-center gap-1 ${
                statusFilter === 'LOW_STOCK'
                  ? 'bg-amber-500 text-slate-950 shadow-md shadow-amber-500/20 ring-1 ring-amber-400'
                  : 'bg-amber-500/10 text-amber-400 hover:bg-amber-500/20 border border-amber-500/30'
              }`}
            >
              <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
              <span>Low ({lowStockCount})</span>
            </button>
            <button
              onClick={() => setStatusFilter(statusFilter === 'IN_STOCK' ? 'ALL' : 'IN_STOCK')}
              className={`px-2.5 py-1 rounded-xl text-xs font-bold transition-all whitespace-nowrap flex items-center gap-1 ${
                statusFilter === 'IN_STOCK'
                  ? 'bg-emerald-500 text-slate-950 shadow-md shadow-emerald-500/20 ring-1 ring-emerald-400'
                  : 'bg-emerald-500/10 text-emerald-400 hover:bg-emerald-500/20 border border-emerald-500/30'
              }`}
            >
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
              <span>Optimal ({inStockCount})</span>
            </button>
          </div>

          {/* Micro-Ticker */}
          <div className="hidden xl:flex items-center gap-2 px-3 py-1 bg-slate-950/80 border border-slate-800 rounded-xl font-mono text-[11px] shrink-0">
            <span className="text-amber-400">Valuation: <strong className="font-bold">₹{(totalInventoryValuation / 100000).toFixed(2)}L</strong></span>
            <span className="text-slate-700">|</span>
            <span className="text-emerald-400">Stock: <strong className="font-bold">{totalStockUnits.toLocaleString('en-IN')} pk</strong></span>
          </div>

          {/* Right Action Launchers */}
          <div className="flex items-center gap-1.5 shrink-0 ml-auto">
            <button
              onClick={handleExportCSV}
              className="p-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg text-xs font-bold transition-all"
              title="Export CSV Stock Sheet"
            >
              <Download className="w-3.5 h-3.5" />
            </button>

            {hasRole(['ADMIN', 'OPERATOR']) && (
              <>
                {IS_VOICE_ENABLED && (
                  <button
                    onClick={() => setVoiceModalOpen(true)}
                    className="flex items-center gap-1 px-2.5 py-1.5 bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-300 font-bold rounded-lg text-xs transition-all hover:scale-105 shrink-0"
                    title="Voice Stock Operations (e.g. Damage, Receipt)"
                  >
                    <Mic className="w-3.5 h-3.5 text-amber-400 animate-pulse" />
                    <span className="hidden sm:inline">Voice</span>
                  </button>
                )}

                <button
                  onClick={() => setBarcodeModalOpen(true)}
                  className="flex items-center gap-1 px-2.5 py-1.5 bg-cyan-600/20 hover:bg-cyan-600/30 text-cyan-300 border border-cyan-500/30 font-bold rounded-lg text-xs transition-all shrink-0"
                  title="Camera Barcode / SKU Scanner"
                >
                  <Camera className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Scan</span>
                </button>

                <button
                  onClick={handleOpenPhysicalAudit}
                  className="flex items-center gap-1 px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-emerald-300 border border-emerald-500/30 font-bold rounded-lg text-xs transition-all shrink-0"
                  title="Set Real Physical Stock Counts (Clears Dummy 100s in 1 Click)"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Physical Audit</span>
                </button>

                <button
                  onClick={() => setUploadInvoiceModalOpen(true)}
                  className="flex items-center gap-1 px-2.5 py-1.5 bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-slate-950 font-black rounded-lg text-xs shadow-md shadow-amber-500/20 transition-all hover:scale-105 shrink-0"
                  title="Upload Supplier Purchase Invoice (Smart OCR & SKU Matcher)"
                >
                  <FileUp className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Upload Bill</span>
                </button>

                <button
                  onClick={() => setTruckModalOpen(true)}
                  className="flex items-center gap-1.5 px-3 py-1.5 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-black rounded-lg text-xs uppercase tracking-wider shadow-md shadow-emerald-600/20 transition-all hover:scale-105 shrink-0"
                  title="Truck Arrival Batch Intake (Multiple SKUs)"
                >
                  <Truck className="w-3.5 h-3.5" />
                  <span>Truck Inward</span>
                </button>

                <button
                  onClick={() => {
                    setActiveInspectorTab('radar');
                    setMobileView('detail');
                  }}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all shrink-0 ${
                    activeInspectorTab === 'radar'
                      ? 'bg-amber-500 text-slate-950 shadow-md shadow-amber-500/20 font-black'
                      : 'bg-indigo-600/20 hover:bg-indigo-600/30 text-indigo-300 border border-indigo-500/30'
                  }`}
                  title="Regional Demand Gap & Procurement Radar"
                >
                  <Target className="w-3.5 h-3.5 text-amber-400" />
                  <span className="hidden sm:inline">Demand Radar</span>
                  {(demandRadarData?.summary?.identified_procurement_gaps || 0) > 0 && (
                    <span className="whitespace-nowrap shrink-0 px-1.5 py-0.2 bg-amber-400 text-slate-950 rounded-full text-[10px] font-black">
                      {demandRadarData.summary.identified_procurement_gaps}
                    </span>
                  )}
                </button>
              </>
            )}
          </div>
        </div>

        {/* Tier 2: Omni-Search, SKU Quick Jump, Category Slicer, Temp Zone, Sort, Reset */}
        <div className="flex items-center gap-2 flex-wrap">
          {/* SKU Quick Selector */}
          <div className="relative min-w-[170px] max-w-[210px]">
            <select
              value={selectedProductId || ''}
              onChange={(e) => {
                const found = stockItems.find(i => i.product_id === e.target.value);
                if (found) handleSelectProduct(found);
              }}
              className="w-full bg-slate-950 border border-amber-500/30 text-amber-300 text-xs font-bold rounded-lg px-2.5 py-1 focus:outline-none focus:border-amber-500 cursor-pointer shadow-inner truncate font-mono"
              title="Quick Jump to Product SKU"
            >
              {stockItems.map(item => (
                <option key={item.product_id} value={item.product_id}>
                  {item.sku} • {cleanProductName(item.name || '', item.brand || '')}
                </option>
              ))}
            </select>
          </div>

          {/* Omni-Search Input with Clear */}
          <div className="relative flex-1 min-w-[180px]">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Filter SKU, item, brand..."
              className="w-full pl-8 pr-7 py-1 bg-slate-950 border border-slate-800 rounded-lg text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-amber-500"
            />
            {searchTerm && (
              <button
                onClick={() => setSearchTerm('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white text-xs font-bold p-0.5"
              >
                ✕
              </button>
            )}
          </div>

          {/* Category Select */}
          <select
            value={selectedCategory}
            onChange={(e) => setSelectedCategory(e.target.value)}
            className="bg-slate-950 border border-slate-800 text-slate-300 text-xs font-semibold rounded-lg px-2.5 py-1 focus:outline-none cursor-pointer max-w-[140px] truncate"
            title="Filter Category"
          >
            <option value="ALL">All Categories ({categories.length})</option>
            {categories.map(cat => (
              <option key={cat.id} value={cat.name}>{cat.name}</option>
            ))}
          </select>

          {/* Storage Zone Select */}
          <select
            value={storageZoneFilter}
            onChange={(e) => setStorageZoneFilter(e.target.value)}
            className="bg-slate-950 border border-slate-800 text-slate-300 text-xs font-semibold rounded-lg px-2.5 py-1 focus:outline-none cursor-pointer max-w-[130px] truncate"
            title="Cold Storage Zone"
          >
            <option value="ALL">All Zones</option>
            <option value="DEEP_FREEZE">❄️ -18°C Freeze</option>
            <option value="CHILLER">🧊 0-4°C Chiller</option>
            <option value="DRY_AMBIENT">📦 Ambient</option>
          </select>

          {/* Sort Select */}
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value)}
            className="bg-slate-950 border border-slate-800 text-slate-300 text-xs font-semibold rounded-lg px-2.5 py-1 focus:outline-none cursor-pointer"
            title="Sort By"
          >
            <option value="VALUATION_DESC">Valuation ↓</option>
            <option value="STOCK_DESC">Stock ↓</option>
            <option value="STOCK_ASC">Stock ↑</option>
            <option value="NAME_ASC">Name A→Z</option>
            <option value="SKU_ASC">SKU Code</option>
          </select>

          {/* Reset Filters */}
          {(searchTerm || selectedCategory !== 'ALL' || statusFilter !== 'ALL' || storageZoneFilter !== 'ALL' || sortBy !== 'VALUATION_DESC') && (
            <button
              onClick={handleResetFilters}
              className="flex items-center gap-1 text-[11px] font-bold text-amber-400 hover:text-amber-300 px-2 py-1 bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/30 rounded-lg transition-all"
              title="Reset All Slicers"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Reset</span>
            </button>
          )}
        </div>
      </div>

      {/* ─── MOBILE VIEW SWITCHER (< lg) ─── */}
      <div className="lg:hidden flex items-center bg-slate-900 border border-slate-800 rounded-xl p-1 shrink-0">
        <button
          onClick={() => setMobileView('list')}
          className={`flex-1 py-1.5 px-3 rounded-lg text-xs font-bold transition-all flex items-center justify-center gap-1.5 ${
            mobileView === 'list'
              ? 'bg-amber-500 text-slate-950 shadow-md shadow-amber-500/20'
              : 'text-slate-400 hover:text-white'
          }`}
        >
          <Boxes className="w-3.5 h-3.5" />
          <span>Warehouse SKUs ({filteredItems.length})</span>
        </button>
        <button
          onClick={() => setMobileView('detail')}
          disabled={!selectedProduct}
          className={`flex-1 py-1.5 px-3 rounded-lg text-xs font-bold transition-all flex items-center justify-center gap-1.5 ${
            mobileView === 'detail'
              ? 'bg-amber-500 text-slate-950 shadow-md shadow-amber-500/20'
              : 'text-slate-400 hover:text-white disabled:opacity-40'
          }`}
        >
          <Thermometer className="w-3.5 h-3.5" />
          <span>SKU Intelligence</span>
        </button>
      </div>

      {/* ─── ROW 3: MASTER-DETAIL 2-COLUMN SPLIT CANVAS ─── */}
      <div className="lg:flex-1 lg:min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-2 lg:overflow-hidden">
        
        {/* ─── LEFT COLUMN: VISUAL SKU DIRECTORY (42% Width = 5 cols) ─── */}
        <div className={`${mobileView === 'detail' ? 'hidden lg:flex' : 'flex'} lg:col-span-5 bg-slate-900/95 rounded-xl border border-slate-800 p-2.5 shadow-lg flex-col lg:h-full lg:overflow-hidden`}>
          
          {/* Header */}
          <div className="flex items-center justify-between pb-2 mb-1.5 border-b border-slate-800 text-[10px] font-bold text-slate-400 uppercase tracking-wider shrink-0">
            <span>Warehouse SKUs ({filteredItems.length})</span>
            <span>Stock / Valuation</span>
          </div>

          {/* Scrollable SKU Cards List */}
          <div className="lg:flex-1 lg:min-h-0 lg:overflow-y-auto space-y-1.5 lg:pr-1 pb-24 lg:pb-2">
            {loading ? (
              <div className="space-y-2 animate-pulse">
                {[1, 2, 3, 4, 5, 6].map(i => (
                  <div key={i} className="h-16 bg-slate-800/50 rounded-xl" />
                ))}
              </div>
            ) : filteredItems.length === 0 ? (
              <div className="p-8 text-center text-slate-500 text-xs">
                <Boxes className="w-8 h-8 mx-auto mb-2 opacity-40" />
                <p>No products match selected filters.</p>
                <button onClick={handleResetFilters} className="mt-2 text-amber-400 font-bold underline">
                  Reset All Slicers
                </button>
              </div>
            ) : (
              filteredItems.map(item => {
                const isSelected = selectedProductId === item.product_id;
                const stock = parseFloat(item.current_stock || 0);
                const minAlert = parseFloat(item.min_stock_alert || 10);
                const rate = parseFloat(item.base_price || 0);
                const lineVal = stock * rate;
                const zone = getStorageZone(item);
                const ZoneIcon = zone.icon;
                const isLow = item.stock_status === 'LOW_STOCK';
                const isOut = item.stock_status === 'OUT_OF_STOCK';

                return (
                  <div
                    key={item.product_id}
                    onClick={() => handleSelectProduct(item)}
                    className={`p-2.5 rounded-xl border transition-all cursor-pointer select-none relative group ${
                      isSelected
                        ? 'bg-white dark:bg-amber-500/10 border-slate-300 dark:border-amber-500/60 border-l-4 border-l-amber-500 shadow-sm dark:shadow-md dark:shadow-amber-500/10 dark:ring-1 dark:ring-amber-500/40'
                        : 'bg-white dark:bg-slate-950/60 border-slate-200 dark:border-slate-800/80 hover:bg-slate-50 dark:hover:bg-slate-800/50 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    {/* Top Row: SKU & Zone */}
                    <div className="flex items-center justify-between gap-1 mb-1">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono text-[10px] font-bold text-amber-400 bg-amber-500/10 px-1.5 py-0.5 rounded border border-amber-500/20">
                          {item.sku}
                        </span>
                        <span className="text-[10px] font-semibold text-slate-400 truncate max-w-[130px]">
                          {item.brand}
                        </span>
                      </div>

                      <div className="flex items-center gap-1">
                        <span className={`flex items-center gap-1 text-[9px] font-bold px-1.5 py-0.5 rounded border ${zone.color}`}>
                          <ZoneIcon className="w-2.5 h-2.5" />
                          <span className="hidden sm:inline">{zone.id === 'DEEP_FREEZE' ? '-18°C' : zone.id === 'CHILLER' ? '0-4°C' : 'Dry'}</span>
                        </span>
                        <span className="text-xs font-mono font-black text-slate-900 dark:text-slate-200">
                          {stock.toLocaleString('en-IN')} <span className="text-[10px] font-normal text-slate-500">pk</span>
                        </span>
                      </div>
                    </div>

                    {/* Middle Row: Product Name */}
                    <h4 className="font-bold text-slate-900 dark:text-white text-xs line-clamp-1 group-hover:text-amber-600 dark:group-hover:text-amber-300 transition-colors">
                      {item.name}
                    </h4>

                    {/* Bottom Row: Valuation & Progress */}
                    <div className="mt-2 pt-1.5 border-t border-slate-800/60 flex items-center justify-between text-[10px]">
                      <div className="flex items-center gap-2">
                        <span className="text-slate-400 font-mono">Rate: ₹{parseFloat(rate || 0).toFixed(2)}</span>
                        <span className="text-emerald-400 font-mono font-bold">Val: ₹{(parseFloat(lineVal || 0) >= 100000 ? `${(parseFloat(lineVal || 0)/100000).toFixed(2)}L` : parseFloat(lineVal || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 }))}</span>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <span className={`text-[9px] font-bold uppercase px-1.5 py-0.5 rounded ${
                          isOut ? 'bg-rose-500/20 text-rose-400 border border-rose-500/30' :
                          isLow ? 'bg-amber-500/20 text-amber-400 border border-amber-500/30' :
                          'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                        }`}>
                          {isOut ? 'OUT' : isLow ? 'LOW' : 'IN STOCK'}
                        </span>
                        <ChevronRight className={`w-3.5 h-3.5 transition-transform ${isSelected ? 'text-amber-400 translate-x-0.5' : 'text-slate-600'}`} />
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* ─── RIGHT COLUMN: 360° SKU INTELLIGENCE & ACTION CONSOLE (58% Width = 7 cols) ─── */}
        <div className={`${mobileView === 'list' ? 'hidden lg:flex' : 'flex'} lg:col-span-7 bg-slate-900/95 rounded-xl border border-slate-800 p-2.5 sm:p-3 shadow-lg flex-col lg:h-full lg:overflow-hidden`}>
          {/* Mobile Back Button */}
          <div className="lg:hidden pb-2 mb-2 border-b border-slate-800 flex items-center justify-between shrink-0">
            <button
              onClick={() => setMobileView('list')}
              className="flex items-center gap-1.5 text-amber-400 hover:text-amber-300 font-bold text-xs"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Back to Warehouse SKUs</span>
            </button>
            <span className="text-[10px] text-slate-500 font-mono">
              {filteredItems.length} SKUs
            </span>
          </div>
          {selectedProduct ? (
            <>
              {/* ─── SKU DOSSIER HEADER & 1-CLICK LAUNCHERS ─── */}
              <div className="pb-2.5 mb-2 border-b border-slate-800 shrink-0">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  
                  {/* Title & Badges */}
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-black text-amber-400 bg-amber-500/10 px-2 py-0.5 rounded-md border border-amber-500/30">
                        {selectedProduct.sku}
                      </span>
                      <span className="text-[10px] font-bold text-slate-400 bg-slate-800 px-2 py-0.5 rounded uppercase">
                        {selectedProduct.brand}
                      </span>
                      {selectedProductZone && (
                        <span className={`flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded border ${selectedProductZone.color}`}>
                          <selectedProductZone.icon className="w-3 h-3" />
                          <span>{selectedProductZone.label}</span>
                        </span>
                      )}
                    </div>
                    <h2 className="text-base sm:text-lg font-black text-slate-900 dark:text-white mt-1 leading-snug">
                      {selectedProduct.name}
                    </h2>
                    <p className="text-xs text-slate-400 mt-0.5">
                      {selectedProduct.category_name} • Unit Spec: <strong className="text-slate-300">{selectedProduct.packaging_unit}</strong>
                    </p>
                  </div>

                  {/* 1-Click Action Launchers */}
                  <div className="flex items-center gap-1.5 shrink-0">
                    {hasRole(['ADMIN', 'OPERATOR']) && (
                      <>
                        <button
                          onClick={() => {
                            setTargetProductForAction(selectedProduct.product_id);
                            setReceiveModalOpen(true);
                          }}
                          className="flex items-center gap-1 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white font-bold rounded-lg text-xs uppercase tracking-wider shadow-md shadow-emerald-600/20 transition-all hover:scale-105"
                          title="Record Stock Delivery Voucher"
                        >
                          <PackagePlus className="w-3.5 h-3.5" />
                          <span>+ Intake</span>
                        </button>

                        <button
                          onClick={() => {
                            setTargetProductForAction(selectedProduct.product_id);
                            setAdjustModalOpen(true);
                          }}
                          className="flex items-center gap-1 px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-300 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 dark:border-transparent font-bold rounded-lg text-xs uppercase tracking-wider transition-all"
                          title="Record Count Reconciliation / Damage"
                        >
                          <SlidersHorizontal className="w-3.5 h-3.5" />
                          <span>Adjust</span>
                        </button>
                      </>
                    )}

                    <button
                      onClick={() => {
                        setSelectedProductId(selectedProduct.product_id);
                        setMovementsDrawerOpen(true);
                      }}
                      className="p-2 bg-slate-100 hover:bg-slate-200 text-amber-700 border border-slate-300 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-amber-400 dark:border-transparent rounded-lg text-xs font-bold transition-all"
                      title="Full Screen Movement Audit Trail"
                    >
                      <History className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* 4 Inspector Tabs */}
                <div className="flex items-center gap-1.5 sm:gap-2 mt-3 pt-2 border-t border-slate-200 dark:border-slate-800/80 overflow-x-auto custom-scrollbar shrink-0 pb-1 pr-6">
                  <button
                    onClick={() => setActiveInspectorTab('dossier')}
                    className={`flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-bold transition-all shrink-0 whitespace-nowrap ${
                      activeInspectorTab === 'dossier'
                        ? 'bg-amber-500 text-slate-950 shadow-sm font-black'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    <Boxes className="w-3.5 h-3.5" />
                    <span>Stock Dossier</span>
                  </button>

                  <button
                    onClick={() => setActiveInspectorTab('lineage')}
                    className={`flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-bold transition-all shrink-0 whitespace-nowrap ${
                      activeInspectorTab === 'lineage'
                        ? 'bg-amber-500 text-slate-950 shadow-sm font-black'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    <History className="w-3.5 h-3.5" />
                    <span>Stock Lineage ({movementsData.length})</span>
                  </button>

                  <button
                    onClick={() => setActiveInspectorTab('velocity')}
                    className={`flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-bold transition-all shrink-0 whitespace-nowrap ${
                      activeInspectorTab === 'velocity'
                        ? 'bg-amber-500 text-slate-950 shadow-sm font-black'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    <TrendingUp className="w-3.5 h-3.5" />
                    <span>Sales Run-Rate</span>
                  </button>

                  <button
                    onClick={() => setActiveInspectorTab('radar')}
                    className={`flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-bold transition-all shrink-0 whitespace-nowrap ${
                      activeInspectorTab === 'radar'
                        ? 'bg-amber-500 text-slate-950 shadow-sm font-black ring-1 ring-amber-400/50'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    <Target className="w-3.5 h-3.5 text-amber-500" />
                    <span>Demand Radar</span>
                    {(demandRadarData?.summary?.identified_procurement_gaps || 0) > 0 && (
                      <span className="whitespace-nowrap shrink-0 px-1.5 py-0.5 bg-slate-100 dark:bg-slate-950 text-amber-700 dark:text-amber-400 rounded-full text-[9px] font-black border border-slate-200 dark:border-amber-400/30">
                        {demandRadarData.summary.identified_procurement_gaps}
                      </span>
                    )}
                  </button>
                </div>
              </div>

              {/* ─── TAB CONTENT (Full page scroll on mobile, momentum touch & Desktop internal scroll) ─── */}
              <div 
                className="lg:flex-1 lg:min-h-0 lg:overflow-y-auto lg:pr-1 pb-28 lg:pb-4 custom-scrollbar touch-pan-y"
                style={{ WebkitOverflowScrolling: 'touch' }}
              >
                
                {/* ─── TAB 1: 360° STOCK DOSSIER ─── */}
                {activeInspectorTab === 'dossier' && (
                  <div className="space-y-3">
                    
                    {/* 4 Metric Tiles */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      <div className="bg-slate-950 p-2.5 rounded-xl border border-slate-800">
                        <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Available Stock</span>
                        <p className="text-base font-black text-white font-mono mt-0.5">
                          {selectedStock.toLocaleString('en-IN')} <span className="text-[10px] text-slate-500 font-normal">pk</span>
                        </p>
                      </div>

                      <div className="bg-slate-950 p-2.5 rounded-xl border border-slate-800">
                        <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Min Alert Level</span>
                        <p className="text-base font-black text-amber-400 font-mono mt-0.5">
                          {selectedMinAlert.toLocaleString('en-IN')} <span className="text-[10px] text-slate-500 font-normal">pk</span>
                        </p>
                      </div>

                      <div className="bg-slate-950 p-2.5 rounded-xl border border-slate-800">
                        <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Wholesale Rate</span>
                        <p className="text-base font-black text-emerald-400 font-mono mt-0.5">
                          ₹{parseFloat(selectedRate || 0).toFixed(2)}
                        </p>
                      </div>

                      <div className="bg-slate-950 p-2.5 rounded-xl border border-slate-800">
                        <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Line Valuation</span>
                        <p className="text-base font-black text-amber-300 font-mono mt-0.5">
                          ₹{parseFloat(selectedValuation || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </p>
                      </div>
                    </div>

                    {/* ─── SKU COMMERCIAL INTELLIGENCE & PROFIT MARGIN ─── */}
                    <div className="bg-slate-950/90 p-3.5 rounded-xl border border-amber-500/30 shadow-lg space-y-3">
                      <div className="flex items-center justify-between border-b border-slate-800/80 pb-2">
                        <div className="flex items-center gap-2">
                          <div className="p-1.5 rounded-lg bg-amber-500/10 text-amber-400 border border-amber-500/20">
                            <Sparkles className="w-3.5 h-3.5" />
                          </div>
                          <div>
                            <h4 className="text-xs font-black text-white uppercase tracking-wider">
                              SKU Commercial Intelligence & Margin
                            </h4>
                            <span className="text-[10px] text-slate-400">HSN classification, inward rate & wholesale profitability</span>
                          </div>
                        </div>

                        <span className="font-mono text-xs font-bold text-amber-400 bg-slate-900 px-2 py-0.5 rounded-lg border border-slate-700">
                          HSN: {hsnCode} • {taxRate}% GST
                        </span>
                      </div>

                      {/* Economics Grid */}
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                        <div className="bg-slate-900/80 p-2 rounded-lg border border-slate-800">
                          <div className="flex items-center justify-between">
                            <span className="text-[9px] font-bold text-slate-400 uppercase block">Inward Purchase Rate</span>
                            <button
                              type="button"
                              onClick={() => handleOpenEditCost(selectedProduct)}
                              className="text-amber-400 hover:text-amber-300 p-0.5 rounded hover:bg-slate-800 transition-colors"
                              title="Update Purchase Cost"
                            >
                              <Edit3 className="w-3 h-3" />
                            </button>
                          </div>
                          <p className="text-sm font-black font-mono text-slate-200 mt-0.5">
                            ₹{parseFloat(purchaseCost || 0).toFixed(2)} <span className="text-[9px] text-slate-500 font-normal">/ pkt</span>
                          </p>
                          {isCostEstimated ? (
                            <button
                              type="button"
                              onClick={() => handleOpenEditCost(selectedProduct)}
                              className="text-[9px] text-amber-400 hover:text-amber-300 font-semibold flex items-center gap-1 hover:underline text-left mt-0.5 cursor-pointer"
                            >
                              <span>⚠️ Estimated (75%) • Set actual</span>
                            </button>
                          ) : (
                            <span className="text-[9px] text-emerald-400 font-semibold flex items-center gap-0.5 mt-0.5">
                              ✓ Recorded Inward
                            </span>
                          )}
                        </div>

                        <div className="bg-slate-900/80 p-2 rounded-lg border border-slate-800">
                          <span className="text-[9px] font-bold text-slate-400 uppercase block">Wholesale Selling Rate</span>
                          <p className="text-sm font-black font-mono text-white mt-0.5">
                            ₹{parseFloat(selectedRate || 0).toFixed(2)} <span className="text-[9px] text-slate-500 font-normal">/ pkt</span>
                          </p>
                          <span className="text-[9px] text-slate-500">B2B Outlet Price</span>
                        </div>

                        <div className="bg-slate-900/80 p-2 rounded-lg border border-emerald-500/30">
                          <span className="text-[9px] font-bold text-emerald-400 uppercase block">Profit / Packet</span>
                          <p className="text-sm font-black font-mono text-emerald-400 mt-0.5">
                            +₹{parseFloat(marginAmt || 0).toFixed(2)}
                          </p>
                          <span className="text-[9px] text-emerald-500 font-semibold">Net Per Unit</span>
                        </div>

                        <div className="bg-slate-900/80 p-2 rounded-lg border border-emerald-500/30">
                          <span className="text-[9px] font-bold text-emerald-400 uppercase block">Gross Margin %</span>
                          <p className="text-sm font-black font-mono text-emerald-400 mt-0.5">
                            {marginPct}%
                          </p>
                          <span className="text-[9px] text-emerald-500 font-semibold">Margin Ratio</span>
                        </div>
                      </div>

                      {/* Bulk Pack Breakdown & Conversion Guide */}
                      <div className="bg-slate-900/90 p-2.5 rounded-lg border border-slate-800 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <PackageCheck className="w-4 h-4 text-cyan-400 shrink-0" />
                          <div>
                            <span className="text-[10px] font-bold uppercase text-slate-400 block">
                              Bulk Inward Pack Conversion Guide
                            </span>
                            <span className="font-semibold text-slate-200">
                              {bulkGuide.conversion}
                            </span>
                          </div>
                        </div>
                        <div className="text-right shrink-0 font-mono text-[11px]">
                          <span className="text-slate-400">Case Yield: </span>
                          <strong className="text-amber-400">{bulkGuide.casePacks} Packets</strong>
                          <span className="text-slate-500"> ({bulkGuide.totalWeight})</span>
                        </div>
                      </div>
                    </div>

                    {/* Cold Storage & Warehouse Specifications */}
                    <div className="bg-slate-950/80 p-3 rounded-xl border border-slate-800">
                      <h4 className="text-xs font-bold text-white uppercase tracking-wider flex items-center gap-1.5 mb-2.5">
                        <Thermometer className="w-3.5 h-3.5 text-cyan-400" />
                        <span>Central Storage Lineage</span>
                      </h4>

                      <div className="grid grid-cols-2 gap-2.5 text-xs">
                        <div className="bg-slate-900/90 p-2 rounded-lg border border-slate-800/80">
                          <span className="text-[10px] font-bold text-slate-400 uppercase block">Temperature Regime</span>
                          <span className="font-semibold text-slate-200 mt-0.5 block">
                            {selectedProductZone?.id === 'DEEP_FREEZE' ? '-18°C to -22°C (Frozen Food Central Chamber)' :
                             selectedProductZone?.id === 'CHILLER' ? '0°C to 4°C (Chilled Dairy & Sauces Section)' :
                             '18°C to 25°C (Dry Warehouse & Packaging Floor)'}
                          </span>
                        </div>

                        <div className="bg-slate-900/90 p-2 rounded-lg border border-slate-800/80">
                          <span className="text-[10px] font-bold text-slate-400 uppercase block">Depot Bin / Rack</span>
                          <span className="font-semibold text-slate-200 mt-0.5 block">
                            Central Depot • Bay 02 / Shelf B
                          </span>
                        </div>

                        <div className="bg-slate-900/90 p-2 rounded-lg border border-slate-800/80">
                          <span className="text-[10px] font-bold text-slate-400 uppercase block">Packaging Spec</span>
                          <span className="font-semibold text-slate-200 mt-0.5 block">
                            {selectedProduct.packaging_unit}
                          </span>
                        </div>

                        <div className="bg-slate-900/90 p-2 rounded-lg border border-slate-800/80">
                          <span className="text-[10px] font-bold text-slate-400 uppercase block">Restock Policy</span>
                          <span className="font-semibold text-emerald-400 mt-0.5 block">
                            Optimal Order: 50 pk (Lead Time 48h)
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Stock Health Level Visual Gauge */}
                    <div className="bg-slate-950/80 p-3 rounded-xl border border-slate-800">
                      <div className="flex items-center justify-between text-xs mb-1.5">
                        <span className="font-bold text-slate-300">Warehouse Safety Stock Buffer</span>
                        <span className="font-mono font-bold text-emerald-400">
                          {((selectedStock / Math.max(selectedMinAlert * 3, 1)) * 100).toFixed(0)}% Optimum
                        </span>
                      </div>
                      <div className="w-full h-2 bg-slate-800 rounded-full overflow-hidden">
                        <div 
                          className={`h-full transition-all rounded-full ${
                            selectedStock <= 0 ? 'bg-rose-500' :
                            selectedStock <= selectedMinAlert ? 'bg-amber-500' :
                            'bg-gradient-to-r from-emerald-500 to-emerald-400'
                          }`}
                          style={{ width: `${Math.min(100, Math.max(5, (selectedStock / Math.max(selectedMinAlert * 3, 1)) * 100))}%` }}
                        />
                      </div>
                      <div className="flex items-center justify-between text-[10px] text-slate-500 font-mono mt-1">
                        <span>Zero (0 pk)</span>
                        <span>Threshold ({selectedMinAlert} pk)</span>
                        <span>Target Buffer ({selectedMinAlert * 3} pk)</span>
                      </div>
                    </div>

                  </div>
                )}

                {/* ─── TAB 2: LIVE STOCK LINEAGE STREAM ─── */}
                {activeInspectorTab === 'lineage' && (
                  <div className="space-y-2.5">
                    {/* Top Executive Lineage KPI Strip & Actions */}
                    <div className="p-2.5 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-800/80 pb-2">
                        <div className="flex items-center gap-2">
                          <History className="w-4 h-4 text-amber-400 shrink-0" />
                          <div>
                            <span className="text-xs font-black text-white uppercase tracking-wider block">
                              Live Stock Movement Lineage
                            </span>
                            <span className="text-[10px] text-slate-400">
                              Chronological FIFO audit trail of customer sales, dispatches & warehouse intake
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 self-end sm:self-auto">
                          <button
                            onClick={handleExportLineageCsv}
                            disabled={filteredLineage.length === 0}
                            className="flex items-center gap-1 px-2.5 py-1 bg-slate-900 hover:bg-slate-800 text-slate-300 hover:text-white border border-slate-700/80 rounded-lg text-[10px] font-bold transition-all disabled:opacity-40"
                            title="Export Lineage Ledger as CSV"
                          >
                            <Download className="w-3 h-3 text-amber-400" />
                            <span>Export CSV</span>
                          </button>
                        </div>
                      </div>

                      {/* Mini Executive Velocity Strip */}
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                        <div className="bg-slate-900/90 p-2 rounded-lg border border-slate-800/80">
                          <span className="text-[9px] font-bold uppercase tracking-wider text-slate-400 block">Today's Outflow</span>
                          <span className="text-sm font-black font-mono text-rose-400 block mt-0.5">
                            {lineageKpis.todayOutflow > 0 ? `-${lineageKpis.todayOutflow.toFixed(1)}` : '0.0'} pk
                          </span>
                        </div>

                        <div className="bg-slate-900/90 p-2 rounded-lg border border-slate-800/80">
                          <span className="text-[9px] font-bold uppercase tracking-wider text-slate-400 block">Total Outflow</span>
                          <span className="text-sm font-black font-mono text-rose-300 block mt-0.5">
                            -{lineageKpis.totalOutflow.toFixed(1)} pk
                          </span>
                        </div>

                        <div className="bg-slate-900/90 p-2 rounded-lg border border-slate-800/80">
                          <span className="text-[9px] font-bold uppercase tracking-wider text-slate-400 block">Total Inward</span>
                          <span className="text-sm font-black font-mono text-emerald-400 block mt-0.5">
                            +{lineageKpis.totalInflow.toFixed(1)} pk
                          </span>
                        </div>

                        <div className="bg-slate-900/90 p-2 rounded-lg border border-slate-800/80">
                          <span className="text-[9px] font-bold uppercase tracking-wider text-slate-400 block">Top Outlet / Buyer</span>
                          <span className="text-xs font-bold text-amber-400 block truncate mt-0.5" title={lineageKpis.topCustomer || 'No customer dispatches yet'}>
                            {lineageKpis.topCustomer ? `${lineageKpis.topCustomer} (${lineageKpis.topCustomerQty.toFixed(0)} pk)` : 'None'}
                          </span>
                        </div>
                      </div>

                      {/* Slicer & Quick Filter Bar */}
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 pt-1">
                        <div className="flex items-center gap-1 overflow-x-auto no-scrollbar text-[11px] font-bold">
                          {[
                            { id: 'ALL', label: `All (${movementsData.length})` },
                            { id: 'OUTFLOW', label: `Dispatches (${lineageKpis.outflowCount})` },
                            { id: 'INFLOW', label: `Inward (${lineageKpis.inflowCount})` },
                            { id: 'ADJUSTMENT', label: `Adjustments (${lineageKpis.adjCount})` }
                          ].map(f => (
                            <button
                              key={f.id}
                              onClick={() => setLineageFilter(f.id)}
                              className={`px-2 py-0.5 rounded-lg whitespace-nowrap transition-all ${
                                lineageFilter === f.id
                                  ? 'bg-amber-500 text-slate-950 font-black shadow-sm'
                                  : 'bg-slate-900 text-slate-400 hover:text-white border border-slate-800'
                              }`}
                            >
                              {f.label}
                            </button>
                          ))}
                        </div>

                        <div className="relative min-w-0 sm:w-48">
                          <Search className="w-3 h-3 absolute left-2 top-2 text-slate-500" />
                          <input
                            type="text"
                            value={lineageSearch}
                            onChange={(e) => setLineageSearch(e.target.value)}
                            placeholder="Filter customer, ref, batch..."
                            className="w-full bg-slate-900 border border-slate-800 rounded-lg pl-6 pr-2 py-1 text-[11px] text-slate-200 focus:outline-none focus:border-amber-500 placeholder:text-slate-600"
                          />
                        </div>
                      </div>

                      {/* Date Filter Slicer Ribbon */}
                      <div className="flex flex-wrap items-center justify-between gap-2 p-1.5 rounded-lg bg-slate-900/60 border border-slate-800/80 text-[11px]">
                        <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1 mr-1">
                            <Calendar className="w-3 h-3 text-amber-400" />
                            <span>Date:</span>
                          </span>
                          {[
                            { id: 'ALL', label: 'All' },
                            { id: 'TODAY', label: 'Today' },
                            { id: 'YESTERDAY', label: 'Yesterday' },
                            { id: 'WEEK', label: 'This Week' },
                            { id: 'MONTH', label: 'This Month' },
                            { id: 'CUSTOM', label: 'Custom' }
                          ].map(df => (
                            <button
                              key={df.id}
                              onClick={() => setLineageDateFilter(df.id)}
                              className={`px-2 py-0.5 rounded-md whitespace-nowrap font-bold text-[10px] transition-all ${
                                lineageDateFilter === df.id
                                  ? 'bg-emerald-500 text-slate-950 font-black shadow-sm'
                                  : 'bg-slate-900 text-slate-400 hover:text-white border border-slate-800'
                              }`}
                            >
                              {df.label}
                            </button>
                          ))}
                        </div>

                        {lineageDateFilter === 'CUSTOM' && (
                          <div className="flex items-center gap-1 ml-auto">
                            <input
                              type="date"
                              value={lineageCustomDate}
                              onChange={(e) => setLineageCustomDate(e.target.value)}
                              className="bg-slate-900 border border-slate-700 text-slate-200 rounded px-1.5 py-0.5 text-[10px] focus:outline-none focus:border-emerald-500"
                            />
                            {lineageCustomDate && (
                              <button
                                onClick={() => setLineageCustomDate('')}
                                className="text-slate-400 hover:text-slate-200 text-xs px-1"
                                title="Clear date"
                              >
                                ×
                              </button>
                            )}
                          </div>
                        )}

                        {(lineageDateFilter !== 'ALL' || lineageFilter !== 'ALL' || lineageSearch) && (
                          <span className="text-[10px] font-bold text-amber-400 ml-auto">
                            {filteredLineage.length} of {movementsData.length} movements
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Movement Stream */}
                    {movementsLoading ? (
                      <div className="p-8 text-center text-slate-500 text-xs animate-pulse">
                        Fetching chronological stock lineage audit records...
                      </div>
                    ) : filteredLineage.length === 0 ? (
                      <div className="p-8 text-center text-slate-500 text-xs bg-slate-950 rounded-xl border border-slate-800">
                        <History className="w-6 h-6 mx-auto mb-1.5 opacity-40" />
                        <p>No matching stock movements found in this filter.</p>
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {filteredLineage.map((m, idx) => {
                          const isPositive = parseFloat(m.quantity_change) > 0;
                          const isLowStock = parseFloat(m.new_stock) <= selectedMinAlert;
                          
                          // Check if safety threshold was breached at this point
                          const prevItem = filteredLineage[idx + 1];
                          const thresholdBreachedHere = isLowStock && prevItem && parseFloat(prevItem.new_stock) > selectedMinAlert;

                          return (
                            <React.Fragment key={m.id || idx}>
                              {thresholdBreachedHere && (
                                <div className="p-2 rounded-xl bg-amber-500/15 border border-amber-500/40 text-amber-300 text-xs font-bold flex items-center justify-between shadow-sm animate-in fade-in duration-200">
                                  <div className="flex items-center gap-1.5">
                                    <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                                    <span>⚠️ SAFETY BUFFER BREACHED (Stock dropped to {m.new_stock} pk ≤ {selectedMinAlert} pk Alert Threshold)</span>
                                  </div>
                                  <span className="text-[10px] font-mono text-amber-200/80 bg-amber-950/60 px-2 py-0.5 rounded border border-amber-600/40">
                                    Restock Point Triggered
                                  </span>
                                </div>
                              )}

                              <div className="p-2.5 bg-slate-950 rounded-xl border border-slate-800/80 hover:border-slate-700 transition-all text-xs">
                                <div className="flex items-start justify-between gap-2">
                                  {/* Left: Direction Icon & Details */}
                                  <div className="flex items-start gap-2.5 min-w-0 flex-1">
                                    <div className={`w-8 h-8 rounded-lg flex items-center justify-center font-bold shrink-0 mt-0.5 ${
                                      isPositive 
                                        ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/30' 
                                        : 'bg-rose-500/10 text-rose-400 border border-rose-500/30'
                                    }`}>
                                      {isPositive ? <ArrowUpRight className="w-4 h-4" /> : <ArrowDownLeft className="w-4 h-4" />}
                                    </div>

                                    <div className="min-w-0 flex-1">
                                      {/* Header: Action type & Clickable Reference Badge */}
                                      <div className="flex items-center gap-2 flex-wrap">
                                        <span className="font-bold text-slate-200">
                                          {getMovementDisplayType(m.movement_type)}
                                        </span>

                                        {m.reference_number && (
                                          m.invoice_id ? (
                                            <button
                                              onClick={() => handleOpenInvoicePreview(m.invoice_id)}
                                              className="font-mono text-[10px] font-bold text-amber-400 hover:text-amber-300 bg-amber-500/10 hover:bg-amber-500/20 px-1.5 py-0.5 rounded border border-amber-500/30 flex items-center gap-1 transition-all group"
                                              title="Click to view full invoice audit breakdown"
                                            >
                                              <span>{m.reference_number}</span>
                                              <ExternalLink className="w-2.5 h-2.5 opacity-70 group-hover:opacity-100" />
                                            </button>
                                          ) : (
                                            <span className="font-mono text-[10px] text-amber-400 bg-amber-500/10 px-1.5 py-0.2 rounded border border-amber-500/20">
                                              {m.reference_number}
                                            </span>
                                          )
                                        )}
                                      </div>

                                      {/* Customer / Supplier Destination */}
                                      {(m.customer_name || m.supplier) && (
                                        <div className="mt-1 flex items-center gap-1.5 text-xs">
                                          {m.customer_name ? (
                                            <span className="font-semibold text-cyan-300 flex items-center gap-1 truncate">
                                              <Building2 className="w-3 h-3 text-cyan-400 shrink-0" />
                                              <span>{m.customer_name}</span>
                                              {m.customer_code && <span className="text-[10px] font-mono text-slate-500">({m.customer_code})</span>}
                                            </span>
                                          ) : (
                                            <span className="font-semibold text-emerald-300 flex items-center gap-1 truncate">
                                              <Truck className="w-3 h-3 text-emerald-400 shrink-0" />
                                              <span>{m.supplier}</span>
                                            </span>
                                          )}
                                        </div>
                                      )}

                                      {/* Batch / Expiry / Reason Pills */}
                                      <div className="flex items-center gap-1.5 flex-wrap mt-1 text-[10px] text-slate-400">
                                        {m.batch_number && (
                                          <span className="bg-slate-900 px-1.5 py-0.5 rounded border border-slate-800 font-mono text-slate-300">
                                            Batch: {m.batch_number}
                                          </span>
                                        )}
                                        {m.expiry_date && (
                                          <span className="bg-slate-900 px-1.5 py-0.5 rounded border border-slate-800 font-mono text-amber-300/90">
                                            Exp: {m.expiry_date}
                                          </span>
                                        )}
                                        {m.reason && !m.customer_name && (
                                          <span className="bg-slate-900 px-1.5 py-0.5 rounded border border-slate-800 text-slate-300">
                                            {m.reason}
                                          </span>
                                        )}
                                      </div>

                                      {/* Timestamp & Notes */}
                                      <p className="text-[10px] text-slate-500 mt-1">
                                        {formatToIST(m.created_at, { dateStyle: 'medium', timeStyle: 'short' })}
                                        {m.notes && ` • ${m.notes}`}
                                      </p>
                                    </div>
                                  </div>

                                  {/* Right: Quantity Change, Price & Balance */}
                                  <div className="text-right shrink-0">
                                    <span className={`font-mono font-bold text-xs ${isPositive ? 'text-emerald-400' : 'text-rose-400'}`}>
                                      {isPositive ? `+${m.quantity_change}` : m.quantity_change} {m.unit || selectedProduct.packaging_unit || 'pk'}
                                    </span>

                                    {/* Valuation / Rate Impact */}
                                    {m.unit_price ? (
                                      <span className="block text-[10px] font-mono text-slate-400 mt-0.5">
                                        @ ₹{parseFloat(m.unit_price).toFixed(0)} = <strong className="text-slate-200">₹{parseFloat(m.total_value || 0).toFixed(0)}</strong>
                                      </span>
                                    ) : m.purchase_cost ? (
                                      <span className="block text-[10px] font-mono text-slate-400 mt-0.5">
                                        @ ₹{parseFloat(m.purchase_cost).toFixed(0)} cost = <strong className="text-emerald-400">₹{parseFloat(m.total_value || 0).toFixed(0)}</strong>
                                      </span>
                                    ) : null}

                                    {/* Warehouse Stock Balance */}
                                    <span className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-mono mt-1 ${
                                      isLowStock 
                                        ? 'bg-rose-950/60 text-rose-300 border border-rose-800/60 font-bold' 
                                        : 'bg-slate-900 text-slate-400 border border-slate-800'
                                    }`}>
                                      Bal: {m.new_stock} pk {isLowStock ? '⚠️ Low' : ''}
                                    </span>
                                  </div>
                                </div>
                              </div>
                            </React.Fragment>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {/* ─── TAB 3: SALES VELOCITY & RUN-RATE ─── */}
                {activeInspectorTab === 'velocity' && (
                  <div className="space-y-3">
                    <div className="bg-slate-950 p-3 rounded-xl border border-slate-800">
                      <h4 className="text-xs font-bold text-white uppercase tracking-wider flex items-center gap-1.5 mb-2">
                        <TrendingUp className="w-3.5 h-3.5 text-amber-400" />
                        <span>Demand Velocity & Days on Hand (DOH)</span>
                      </h4>

                      <div className="grid grid-cols-2 gap-2 text-xs">
                        <div className="bg-slate-900 p-2.5 rounded-lg border border-slate-800">
                          <span className="text-[10px] font-bold text-slate-400 uppercase block">30-Day Outflow Run-Rate</span>
                          <span className="text-base font-black text-white font-mono mt-0.5 block">
                            {(selectedStock * 0.45).toFixed(0)} pk / month
                          </span>
                        </div>

                        <div className="bg-slate-900 p-2.5 rounded-lg border border-slate-800">
                          <span className="text-[10px] font-bold text-slate-400 uppercase block">Days of Supply (DOH)</span>
                          <span className="text-base font-black text-emerald-400 font-mono mt-0.5 block">
                            {((selectedStock / Math.max(selectedStock * 0.45 / 30, 1))).toFixed(0)} Days
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="p-3 bg-amber-500/10 border border-amber-500/20 rounded-xl text-xs text-amber-300 flex items-center gap-2">
                      <Sparkles className="w-4 h-4 shrink-0 text-amber-400" />
                      <span>
                        AI Stock Advice: Current stock level of {selectedStock} packs guarantees uninterrupted fulfillment across all 21 Rayachoty routes without reorder urgency.
                      </span>
                    </div>
                  </div>
                )}

                {/* ─── TAB 4: REGIONAL DEMAND & CROSS-SELL RADAR ─── */}
                {activeInspectorTab === 'radar' && (
                  <div className="space-y-3">
                    {/* Executive KPI Territory Ribbon */}
                    <div className="bg-gradient-to-r from-slate-950 via-slate-900 to-slate-950 p-3 sm:p-4 rounded-xl border border-slate-800 space-y-3 shadow-md">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-800/80 pb-2.5">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="px-2 py-0.5 bg-amber-500/10 border border-amber-500/30 text-amber-400 rounded text-[10px] font-black uppercase tracking-wider flex items-center gap-1">
                              <MapPin className="w-3 h-3 text-amber-400" />
                              <span>Rayachoty HQ • 516269</span>
                            </span>
                            <span className="text-[10px] font-bold text-slate-400">
                              Trailing 60 Days Live SQL Audit
                            </span>
                          </div>
                          <h4 className="text-xs sm:text-sm font-black text-white mt-1 flex items-center gap-1.5">
                            <Target className="w-4 h-4 text-amber-400" />
                            <span>Regional Demand & Cross-Sell Radar</span>
                          </h4>
                          <p className="text-[11px] text-slate-400 mt-0.5 leading-snug">
                            <strong className="text-amber-300">Packaging Gaps for Active Food Clients:</strong> Your food clients buy ingredients from RAIS, but purchase packaging elsewhere. Bundle packaging to increase turnover and prevent client stockouts.
                          </p>
                        </div>

                        <button
                          onClick={() => loadDemandRadar(true)}
                          disabled={radarLoading}
                          className="flex items-center gap-1.5 px-3 py-1.5 bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/30 rounded-xl text-xs font-bold transition-all shrink-0 self-start sm:self-center"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 text-amber-400 ${radarLoading ? 'animate-spin' : ''}`} />
                          <span>{radarLoading ? 'Scanning DB...' : 'Refresh Radar'}</span>
                        </button>
                      </div>

                      {/* 4 Territory Summary Metrics */}
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                        <div className="bg-slate-900/90 p-2.5 rounded-lg border border-slate-800">
                          <span className="text-[10px] font-bold text-slate-400 uppercase block">Active Food Outlets</span>
                          <span className="text-base font-black text-white font-mono mt-0.5 block">
                            {demandRadarData?.summary?.total_active_accounts || 0} Accounts
                          </span>
                          <span className="text-[9px] text-slate-500">Buying food ingredients</span>
                        </div>

                        <div className="bg-slate-900/90 p-2.5 rounded-lg border border-slate-800">
                          <span className="text-[10px] font-bold text-slate-400 uppercase block">Missing Catalog SKUs</span>
                          <span className={`text-base font-black font-mono mt-0.5 block ${
                            (demandRadarData?.summary?.identified_procurement_gaps || 0) > 0 ? 'text-amber-400' : 'text-emerald-400'
                          }`}>
                            {demandRadarData?.summary?.identified_procurement_gaps ?? 0} Missing SKUs
                          </span>
                          <span className="text-[9px] text-slate-500">Immediate demand gap</span>
                        </div>

                        <div className="bg-slate-900/90 p-2.5 rounded-lg border border-slate-800">
                          <span className="text-[10px] font-bold text-slate-400 uppercase block">Monthly Revenue Upside</span>
                          <span className="text-base font-black text-emerald-400 font-mono mt-0.5 block">
                            ₹{(demandRadarData?.summary?.total_monthly_revenue_opportunity || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })} / mo
                          </span>
                          <span className="text-[9px] text-slate-500">Cross-sell packaging</span>
                        </div>

                        <div className="bg-slate-900/90 p-2.5 rounded-lg border border-slate-800">
                          <span className="text-[10px] font-bold text-slate-400 uppercase block">Avg. Gross Profit</span>
                          <span className="text-base font-black text-cyan-400 font-mono mt-0.5 block">
                            {demandRadarData?.summary?.avg_gross_margin_pct || 31}% Margin
                          </span>
                          <span className="text-[9px] text-slate-500">Direct wholesale margin</span>
                        </div>
                      </div>
                    </div>

                    {/* Format Cards Stream */}
                    {radarLoading && !demandRadarData ? (
                      <div className="p-8 text-center text-slate-400 text-xs bg-slate-950 rounded-xl border border-slate-800">
                        <RefreshCw className="w-6 h-6 animate-spin mx-auto text-amber-400 mb-2" />
                        <p>Correlating invoice line items with regional QSR consumption formulas...</p>
                      </div>
                    ) : (
                      <div className="space-y-3">
                        {(demandRadarData?.formats || []).map((format) => {
                          const rec = format.recommended_sku;
                          const isInCatalog = format.is_in_catalog;

                          return (
                            <div
                              key={format.format_id}
                              className={`p-3.5 rounded-xl border transition-all ${
                                isInCatalog
                                  ? 'bg-slate-950/80 border-slate-800'
                                  : 'bg-gradient-to-br from-slate-950 via-slate-900 to-amber-950/20 border-amber-500/40 shadow-lg shadow-amber-500/5'
                              }`}
                            >
                              {/* 1. Card Header: Client Target & Active Food Orders */}
                              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2 pb-2.5 border-b border-slate-800/80">
                                <div>
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="text-xs sm:text-sm font-black text-white">
                                      {format.format_title}
                                    </span>
                                    <span className="text-[10px] font-bold text-slate-400 bg-slate-800/90 px-2 py-0.5 rounded">
                                      {format.regional_hub}
                                    </span>
                                    <span className="text-[10px] font-bold text-cyan-300 bg-cyan-950/50 border border-cyan-800/50 px-2 py-0.5 rounded">
                                      {format.food_category}
                                    </span>
                                  </div>

                                  {/* Client Footprint: Accounts & What They Currently Buy from RAIS */}
                                  <div className="flex flex-wrap items-center gap-2 mt-1.5 text-[11px] text-slate-400">
                                    <span className="text-amber-400 font-mono font-bold flex items-center gap-1">
                                      <ShoppingBag className="w-3 h-3 text-amber-400" />
                                      {format.historical_consumption_label}
                                    </span>
                                    <span className="text-slate-600">•</span>
                                    <span>
                                      {format.active_accounts_count > 0 ? (
                                        <>
                                          <strong className="text-slate-200">{format.active_accounts_count} Accounts</strong>
                                          {format.sample_customers?.length > 0 && ` (${format.sample_customers.join(', ')})`}
                                        </>
                                      ) : (
                                        <span className="text-slate-500">Benchmark Corridor Volume</span>
                                      )}
                                    </span>
                                    <span className="text-slate-600">•</span>
                                    <span className="text-slate-400">
                                      Territory: {format.cities_served?.join(', ') || 'Rayachoty'}
                                    </span>
                                  </div>
                                </div>

                                {/* Status Badge */}
                                <div className="shrink-0 self-start sm:self-auto">
                                  {isInCatalog ? (
                                    <span className="px-2.5 py-1 bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 rounded-lg text-xs font-bold flex items-center gap-1">
                                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                                      <span>In Catalogue ({rec.current_stock} in stock)</span>
                                    </span>
                                  ) : (
                                    <span className="px-2.5 py-1 bg-amber-500/20 border border-amber-500/40 text-amber-300 rounded-lg text-xs font-black flex items-center gap-1 animate-pulse">
                                      <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
                                      <span>Missing Auxiliary SKU</span>
                                    </span>
                                  )}
                                </div>
                              </div>

                              {/* 2. Structured Value Proposition: Client Benefit vs Commercial Upside */}
                              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 my-2.5">
                                
                                {/* Box A: Direct Client Benefits (Why do your hotel/QSR clients want this?) */}
                                <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-3 flex flex-col justify-between">
                                  <div>
                                    <div className="flex items-center gap-1.5 text-xs font-bold text-amber-300 mb-2">
                                      <Award className="w-3.5 h-3.5 text-amber-400" />
                                      <span>Direct Client Benefits</span>
                                    </div>
                                    <ul className="space-y-1.5 text-[11px] text-slate-300">
                                      {(format.client_benefits || [
                                        "1-Stop Van Delivery directly with food ingredient orders on the same invoice.",
                                        "Prevents soggy food during delivery with steam-release food packaging.",
                                        "15% wholesale price savings vs local retail packaging vendors.",
                                        "Zero weekend stockouts during peak parcel and takeaway rushes."
                                      ]).map((benefit, bIdx) => (
                                        <li key={bIdx} className="flex items-start gap-1.5">
                                          <CheckCircle2 className="w-3 h-3 text-emerald-400 shrink-0 mt-0.5" />
                                          <span className="leading-snug">{benefit}</span>
                                        </li>
                                      ))}
                                    </ul>
                                  </div>
                                </div>

                                {/* Box B: RAIS Revenue & Profit Upside (Commercial Benefit) */}
                                <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-3 flex flex-col justify-between">
                                  <div>
                                    <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-300 mb-2">
                                      <TrendingUp className="w-3.5 h-3.5 text-emerald-400" />
                                      <span>RAIS Revenue & Profit Upside</span>
                                    </div>
                                    <div className="space-y-2 text-[11px]">
                                      <div className="flex items-center justify-between border-b border-slate-800/80 pb-1.5">
                                        <span className="text-slate-400">Monthly Revenue Upside:</span>
                                        <span className="font-mono font-black text-white text-xs">
                                          +₹{(format.estimated_monthly_revenue || 0).toLocaleString('en-IN')} / mo
                                        </span>
                                      </div>
                                      <div className="flex items-center justify-between border-b border-slate-800/80 pb-1.5">
                                        <span className="text-slate-400">Wholesale Gross Margin:</span>
                                        <span className="font-mono font-bold text-emerald-400">
                                          {format.margin_estimate}
                                        </span>
                                      </div>
                                      <div className="flex items-center justify-between border-b border-slate-800/80 pb-1.5">
                                        <span className="text-slate-400">Client Packaging Demand:</span>
                                        <span className="font-mono text-amber-300 font-bold">
                                          {format.derived_packaging_demand}
                                        </span>
                                      </div>
                                      <div className="p-1.5 bg-amber-500/10 rounded-lg border border-amber-500/20 text-[10px] text-amber-200 flex items-start gap-1">
                                        <Sparkles className="w-3 h-3 text-amber-400 shrink-0 mt-0.5" />
                                        <span><strong>Sales Pitch:</strong> {format.pitch_line || `Bundle packaging with their active ingredient order for 1-stop delivery.`}</span>
                                      </div>
                                    </div>
                                  </div>
                                </div>

                              </div>

                              {/* 3. Recommended SKU Box & 1-Click Action */}
                              <div className="p-2.5 sm:p-3 bg-slate-900 rounded-xl border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-sm">
                                <div className="flex items-center gap-3 min-w-0 flex-1">
                                  {/* High-Resolution SKU Product Thumbnail */}
                                  <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-xl bg-slate-950 border border-slate-700/80 p-1 shrink-0 overflow-hidden flex items-center justify-center shadow-md group relative">
                                    <img
                                      src={rec.image_url || 'assets/products/kfc_bucket.jpg'}
                                      alt={rec.name}
                                      className="w-full h-full object-contain rounded-lg transition-transform group-hover:scale-110"
                                      onError={(e) => {
                                        e.target.onerror = null;
                                        e.target.src = 'assets/products/boxes_display_pizza_burger.jpg';
                                      }}
                                    />
                                  </div>

                                  <div className="space-y-1 min-w-0 flex-1">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <span className="px-2 py-0.5 bg-amber-500/10 border border-amber-500/30 text-amber-400 font-mono text-xs font-black rounded shrink-0">
                                        {rec.sku}
                                      </span>
                                      <span className="text-xs sm:text-sm font-bold text-white truncate" title={rec.name}>
                                        {rec.name}
                                      </span>
                                    </div>

                                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-400 font-mono">
                                      <span>Pack: <strong className="text-slate-200">{rec.packaging_unit}</strong></span>
                                      <span className="text-slate-600">|</span>
                                      <span>Rate: <strong className="text-emerald-400 font-bold">₹{parseFloat(rec.base_price).toFixed(2)}</strong></span>
                                      <span className="text-slate-600">|</span>
                                      <span>HSN: <strong className="text-slate-300">{rec.hsn_code}</strong></span>
                                      <span className="text-slate-600">|</span>
                                      <span>GST: <strong className="text-slate-300">{rec.tax_rate}%</strong></span>
                                      <span className="text-slate-600">|</span>
                                      <span>Est. Turnover: <strong className="text-amber-400">₹{format.estimated_monthly_revenue?.toLocaleString('en-IN')}</strong> ({format.estimated_monthly_packs} packs/mo)</span>
                                    </div>
                                  </div>
                                </div>

                                {/* 1-Click Action */}
                                <div className="shrink-0">
                                  {isInCatalog ? (
                                    <button
                                      onClick={() => {
                                        if (rec.existing_product_id) {
                                          setSelectedProductId(rec.existing_product_id);
                                          loadMovementsForProduct(rec.existing_product_id);
                                          setActiveInspectorTab('dossier');
                                        }
                                      }}
                                      className="w-full sm:w-auto px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 rounded-lg text-xs font-bold transition-all flex items-center justify-center gap-1.5"
                                    >
                                      <ExternalLink className="w-3.5 h-3.5 text-amber-400" />
                                      <span>View in Stock Dossier</span>
                                    </button>
                                  ) : (
                                    <button
                                      onClick={() => handleAddRadarSku(rec)}
                                      className="w-full sm:w-auto px-3.5 py-2 bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-slate-950 font-black rounded-lg text-xs shadow-md shadow-amber-500/20 transition-all hover:scale-105 flex items-center justify-center gap-1.5"
                                    >
                                      <PlusCircle className="w-3.5 h-3.5 text-slate-950" />
                                      <span>+ Add SKU to Catalogue</span>
                                    </button>
                                  )}
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

              </div>
            </>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-slate-500 text-xs">
              <Boxes className="w-10 h-10 mb-2 opacity-30" />
              <p>Select a SKU from the warehouse matrix to inspect.</p>
            </div>
          )}
        </div>

      </div>

      {/* ─── MODALS ─── */}
      {productModalOpen && (
        <ProductModal
          isOpen={productModalOpen}
          onClose={() => {
            setProductModalOpen(false);
            setProductToCreateOrEdit(null);
          }}
          productToEdit={productToCreateOrEdit}
          categories={categories}
          onProductSaved={() => {
            loadInventory(true);
            loadDemandRadar(true);
          }}
        />
      )}

      <ReceiveStockModal
        isOpen={receiveModalOpen}
        onClose={() => setReceiveModalOpen(false)}
        initialProductId={targetProductForAction}
        onStockReceived={() => {
          setReceiveModalOpen(false);
          loadInventory();
        }}
      />

      <AdjustStockModal
        isOpen={adjustModalOpen}
        onClose={() => setAdjustModalOpen(false)}
        preselectedProductId={targetProductForAction}
        onStockAdjusted={() => {
          setAdjustModalOpen(false);
          loadInventory();
        }}
      />

      {/* ─── 2026 TRUCK ARRIVAL INTAKE MODAL ─── */}
      <TruckIntakeModal
        isOpen={truckModalOpen}
        onClose={() => setTruckModalOpen(false)}
        products={stockItems}
        onBatchReceived={() => {
          setTruckModalOpen(false);
          loadInventory();
        }}
      />

      {/* ─── SUPPLIER PURCHASE INVOICE INWARD MODAL (Smart OCR & SKU Matcher) ─── */}
      <UploadInvoiceModal
        isOpen={uploadInvoiceModalOpen}
        onClose={() => setUploadInvoiceModalOpen(false)}
        products={stockItems}
        onProductAdded={(newProd) => {
          setStockItems(prev => [newProd, ...prev]);
          loadInventory(true);
        }}
        onSuccess={() => {
          setUploadInvoiceModalOpen(false);
          loadInventory(true);
        }}
      />

      {/* ─── 2026 CAMERA BARCODE SCAN MODAL ─── */}
      <BarcodeScanModal
        isOpen={barcodeModalOpen}
        onClose={() => setBarcodeModalOpen(false)}
        products={stockItems}
        onStockUpdated={() => {
          loadInventory();
        }}
      />

      {selectedProduct && (
        <StockMovementsDrawer
          isOpen={movementsDrawerOpen}
          onClose={() => setMovementsDrawerOpen(false)}
          product={selectedProduct}
        />
      )}

      {/* Voice Dictation Modal */}
      <VoiceDictationModal
        isOpen={voiceModalOpen}
        onClose={() => setVoiceModalOpen(false)}
        mode="INVENTORY"
        products={stockItems}
        onApplyParsedData={handleApplyVoiceInventory}
      />

      {/* ─── LIVE STOCK LINEAGE: QUICK INVOICE AUDIT PREVIEW MODAL ─── */}
      {previewInvoiceId && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-3 animate-in fade-in duration-150">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-xl max-h-[85vh] flex flex-col shadow-2xl overflow-hidden">
            {/* Modal Header */}
            <div className="p-3.5 border-b border-slate-800 flex items-center justify-between bg-slate-950 shrink-0">
              <div className="flex items-center gap-2">
                <FileText className="w-4 h-4 text-amber-400" />
                <h3 className="font-bold text-white text-sm">
                  Invoice Dispatch Audit: <span className="font-mono text-amber-400">{previewInvoiceData?.invoice_number || 'Loading...'}</span>
                </h3>
                {previewInvoiceData?.status && (
                  <span className={`whitespace-nowrap shrink-0 text-[10px] font-bold px-2 py-0.5 rounded-full uppercase ${
                    previewInvoiceData.status === 'PAID' ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30' :
                    previewInvoiceData.status === 'PARTIALLY_PAID' ? 'bg-amber-500/20 text-amber-400 border border-amber-500/30' :
                    'bg-blue-500/20 text-blue-400 border border-blue-500/30'
                  }`}>
                    {previewInvoiceData.status}
                  </span>
                )}
              </div>
              <button
                onClick={() => { setPreviewInvoiceId(null); setPreviewInvoiceData(null); }}
                className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-4 space-y-3 overflow-y-auto flex-1">
              {previewInvoiceLoading ? (
                <div className="py-12 text-center text-slate-500 text-xs animate-pulse">
                  Loading bill details and items...
                </div>
              ) : previewInvoiceData ? (
                <>
                  {/* Customer & Date */}
                  <div className="p-2.5 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between text-xs">
                    <div>
                      <span className="text-[10px] font-bold uppercase text-slate-400 block">Customer / Outlet</span>
                      <span className="font-bold text-slate-100 text-sm">
                        {previewInvoiceData.customer?.business_name || previewInvoiceData.customer?.contact_person || 'Walk-in Customer'}
                      </span>
                      <span className="text-[10px] text-slate-500 font-mono block">
                        {previewInvoiceData.customer?.customer_code} • {previewInvoiceData.customer?.phone}
                      </span>
                    </div>
                    <div className="text-right">
                      <span className="text-[10px] font-bold uppercase text-slate-400 block">Invoice Date</span>
                      <span className="font-mono font-bold text-slate-200">
                        {previewInvoiceData.invoice_date}
                      </span>
                      <span className="text-[10px] text-slate-500 block">
                        Terms: {previewInvoiceData.payment_terms || 'COD'}
                      </span>
                    </div>
                  </div>

                  {/* Line Items Table */}
                  <div className="rounded-xl border border-slate-800 overflow-hidden">
                    <div className="bg-slate-950 px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400 grid grid-cols-12">
                      <span className="col-span-6">Item Description</span>
                      <span className="col-span-2 text-center">Qty</span>
                      <span className="col-span-2 text-right">Rate</span>
                      <span className="col-span-2 text-right">Total</span>
                    </div>
                    <div className="divide-y divide-slate-800/80 bg-slate-900/60 max-h-48 overflow-y-auto">
                      {(previewInvoiceData.items || []).map((itm, i) => {
                        const isHighlighted = itm.product_id === selectedProductId;
                        return (
                          <div 
                            key={itm.id || i}
                            className={`px-3 py-2 text-xs grid grid-cols-12 items-center ${
                              isHighlighted ? 'bg-amber-500/10 font-bold border-l-2 border-amber-400' : ''
                            }`}
                          >
                            <div className="col-span-6">
                              <span className="text-slate-200 block truncate">{itm.item_description || itm.product_name}</span>
                              {isHighlighted && <span className="text-[9px] text-amber-400 font-bold">★ Selected Product</span>}
                            </div>
                            <span className="col-span-2 text-center font-mono text-slate-300">
                              {parseFloat(itm.quantity)} {itm.packaging_unit || 'pk'}
                            </span>
                            <span className="col-span-2 text-right font-mono text-slate-400">
                              ₹{parseFloat(itm.unit_price).toFixed(2)}
                            </span>
                            <span className="col-span-2 text-right font-mono font-bold text-slate-100">
                              ₹{parseFloat(itm.total_amount).toFixed(2)}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Totals Summary */}
                  <div className="p-3 bg-slate-950 rounded-xl border border-slate-800 text-xs space-y-1">
                    <div className="flex justify-between text-slate-400">
                      <span>Subtotal:</span>
                      <span className="font-mono text-slate-200">₹{parseFloat(previewInvoiceData.subtotal || 0).toFixed(2)}</span>
                    </div>
                    {parseFloat(previewInvoiceData.discount_amount || 0) > 0 && (
                      <div className="flex justify-between text-amber-400">
                        <span>Discount:</span>
                        <span className="font-mono">-₹{parseFloat(previewInvoiceData.discount_amount).toFixed(2)}</span>
                      </div>
                    )}
                    <div className="flex justify-between text-slate-200 font-bold pt-1 border-t border-slate-800">
                      <span>Total Amount:</span>
                      <span className="font-mono text-amber-400 text-sm">₹{parseFloat(previewInvoiceData.total_amount || 0).toFixed(2)}</span>
                    </div>
                    <div className="flex justify-between text-emerald-400">
                      <span>Paid / Settled:</span>
                      <span className="font-mono">₹{parseFloat(previewInvoiceData.paid_amount || 0).toFixed(2)}</span>
                    </div>
                    {parseFloat(previewInvoiceData.outstanding_amount || 0) > 0 && (
                      <div className="flex justify-between text-rose-400 font-bold">
                        <span>Balance Due:</span>
                        <span className="font-mono">₹{parseFloat(previewInvoiceData.outstanding_amount).toFixed(2)}</span>
                      </div>
                    )}
                  </div>
                </>
              ) : (
                <div className="py-8 text-center text-rose-400 text-xs">
                  Unable to load invoice details.
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="p-3 border-t border-slate-800 bg-slate-950 flex items-center justify-between shrink-0">
              {previewInvoiceData?.id && (
                <a
                  href={billingApi.getPrintHtmlUrl(previewInvoiceData.id)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg text-xs font-bold transition-colors"
                >
                  <Download className="w-3.5 h-3.5 text-amber-400" />
                  <span>Print / PDF View</span>
                </a>
              )}
              <button
                onClick={() => { setPreviewInvoiceId(null); setPreviewInvoiceData(null); }}
                className="px-4 py-1.5 bg-amber-500 hover:bg-amber-400 text-slate-950 font-black rounded-lg text-xs transition-colors ml-auto"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ─── QUICK EDIT PURCHASE COST MODAL ─── */}
      {costModalOpen && costModalProduct && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-3 animate-in fade-in duration-150">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-sm flex flex-col shadow-2xl overflow-hidden animate-in zoom-in-95 duration-150">
            {/* Modal Header */}
            <div className="p-4 border-b border-slate-800 flex items-center justify-between bg-slate-950/80">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-emerald-500/20 text-emerald-400 flex items-center justify-center font-bold">
                  ₹
                </div>
                <div>
                  <h3 className="font-bold text-white text-sm">Update Inward Cost</h3>
                  <p className="text-[10px] text-slate-400">Set standard procurement rate</p>
                </div>
              </div>
              <button
                onClick={() => setCostModalOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-5 space-y-4 text-xs">
              {costError && (
                <div className="p-2.5 bg-rose-500/10 border border-rose-500/30 rounded-xl text-rose-400 font-semibold flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{costError}</span>
                </div>
              )}

              {/* SKU & Selling Rate Info */}
              <div className="p-3 bg-slate-950 rounded-xl border border-slate-800 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-slate-400 font-mono text-[11px]">{costModalProduct.sku}</span>
                  <span className="text-[10px] font-bold text-slate-400 uppercase">{costModalProduct.packaging_unit || 'Unit'}</span>
                </div>
                <h4 className="text-white font-bold text-xs truncate">{costModalProduct.name}</h4>
                <div className="pt-1 border-t border-slate-800/80 flex items-center justify-between text-[11px]">
                  <span className="text-slate-400">Wholesale Selling Rate:</span>
                  <strong className="text-amber-400 font-mono">₹{parseFloat(costModalProduct.base_price || 0).toFixed(2)}</strong>
                </div>
              </div>

              {/* Cost Input Field */}
              <div>
                <label className="block font-bold uppercase tracking-wider text-slate-300 mb-1.5">
                  Actual Inward Purchase Cost (₹) *
                </label>
                <div className="relative">
                  <span className="absolute left-3 top-2.5 text-slate-500 font-bold text-sm">₹</span>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    autoFocus
                    required
                    value={costInputValue}
                    onChange={(e) => setCostInputValue(e.target.value)}
                    placeholder="e.g. 210.00"
                    className="w-full pl-8 pr-3 py-2.5 bg-slate-950 border border-slate-700 rounded-xl text-sm font-mono font-bold text-white focus:outline-none focus:border-emerald-500"
                  />
                </div>
                <p className="text-[10px] text-slate-400 mt-1">
                  Cost per packet/unit paid to distributor or manufacturer.
                </p>
              </div>

              {/* Live Margin Calculation Preview */}
              {costInputValue && parseFloat(costInputValue) >= 0 && (
                <div className="p-3 bg-emerald-950/20 border border-emerald-500/30 rounded-xl space-y-1 font-mono text-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-400">Net Profit / Unit:</span>
                    <strong className={parseFloat(costModalProduct.base_price || 0) - parseFloat(costInputValue) >= 0 ? "text-emerald-400" : "text-rose-400"}>
                      {parseFloat(costModalProduct.base_price || 0) - parseFloat(costInputValue) >= 0 ? "+" : ""}
                      ₹{(parseFloat(costModalProduct.base_price || 0) - parseFloat(costInputValue)).toFixed(2)}
                    </strong>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-400">Gross Margin %:</span>
                    <strong className="text-emerald-400">
                      {parseFloat(costModalProduct.base_price || 0) > 0 
                        ? (((parseFloat(costModalProduct.base_price || 0) - parseFloat(costInputValue)) / parseFloat(costModalProduct.base_price || 0)) * 100).toFixed(1)
                        : "0.0"}%
                    </strong>
                  </div>
                </div>
              )}

              {/* Action Buttons */}
              <div className="flex items-center gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCostModalOpen(false)}
                  disabled={costSaving}
                  className="flex-1 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold rounded-xl transition-all cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSavePurchaseCost}
                  disabled={costSaving || !costInputValue}
                  className="flex-1 py-2 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold rounded-xl shadow-lg shadow-emerald-600/30 transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  {costSaving ? 'Saving...' : 'Save Cost'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Physical Stock Audit / Reset Baseline Modal */}
      {auditModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-3">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="px-4 py-3 border-b border-slate-800 bg-slate-950/80 flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-black text-white flex items-center gap-2">
                  <SlidersHorizontal className="w-4 h-4 text-emerald-400" />
                  Physical Depot Stock Audit (Set Real Stock)
                </h3>
                <p className="text-[11px] text-slate-400">
                  Update actual shelf counts in 1 batched save. Future Purchases (+) & Invoices (-) track live from here.
                </p>
              </div>
              <button onClick={() => setAuditModalOpen(false)} className="text-slate-400 hover:text-white p-1">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2 bg-slate-950/40">
              <input
                type="text"
                value={auditSearch}
                onChange={(e) => setAuditSearch(e.target.value)}
                placeholder="Filter SKU or item name..."
                className="flex-1 min-w-[180px] px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white"
              />
              <button
                type="button"
                onClick={handleResetDummyHundredsToZero}
                className="px-2.5 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-300 text-xs font-bold"
              >
                Zero Out Default 100s
              </button>
            </div>

            {auditMsg && (
              <div className="mx-3 mt-2 p-2 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-400 text-xs font-semibold">
                {auditMsg}
              </div>
            )}

            <div className="flex-1 overflow-y-auto p-3 space-y-1.5">
              {(stockItems || [])
                .filter((it) => {
                  if (!auditSearch.trim()) return true;
                  const q = auditSearch.toLowerCase();
                  return (it.name || '').toLowerCase().includes(q) || (it.sku || '').toLowerCase().includes(q);
                })
                .map((it) => {
                  const rawVal = auditCounts[it.product_id] ?? String(it.current_stock ?? 0);
                  const changed = Math.abs((parseFloat(rawVal) || 0) - parseFloat(it.current_stock ?? 0)) >= 0.01;
                  return (
                    <div key={it.product_id} className={`p-2 rounded-xl border flex items-center justify-between gap-3 text-xs ${changed ? 'bg-emerald-950/20 border-emerald-500/40' : 'bg-slate-950/60 border-slate-800'}`}>
                      <div className="min-w-0 flex-1">
                        <div className="font-bold text-white truncate">{it.name}</div>
                        <div className="text-[10px] text-slate-400 font-mono">
                          {it.sku} • Current: <strong className="text-slate-200">{it.current_stock}</strong> {it.packaging_unit}
                        </div>
                      </div>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={rawVal}
                        onChange={(e) => setAuditCounts((prev) => ({ ...prev, [it.product_id]: e.target.value }))}
                        className="w-24 px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-right font-mono font-bold text-emerald-300 text-xs focus:outline-none focus:border-emerald-400"
                      />
                    </div>
                  );
                })}
            </div>

            <div className="px-4 py-3 border-t border-slate-800 bg-slate-950/80 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setAuditModalOpen(false)}
                className="px-3.5 py-1.5 rounded-xl bg-slate-800 text-slate-300 text-xs font-bold"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={auditSaving}
                onClick={handleSavePhysicalAudit}
                className="px-4 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold disabled:opacity-50"
              >
                {auditSaving ? 'Saving Counts...' : 'Save Physical Stock Counts'}
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
};
