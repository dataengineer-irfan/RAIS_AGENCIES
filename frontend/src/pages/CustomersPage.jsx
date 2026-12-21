import React, { useState, useEffect, useMemo, useRef } from 'react';
import { 
  Users, 
  UserPlus, 
  Search, 
  Phone, 
  MapPin, 
  CreditCard, 
  FileText, 
  ArrowUpRight, 
  ArrowDownLeft, 
  Edit,
  History,
  ShoppingBag,
  MessageSquare,
  Share2,
  ShieldCheck,
  AlertTriangle,
  Copy,
  Check,
  TrendingUp,
  Clock,
  Sparkles,
  ExternalLink,
  ChevronRight,
  Filter,
  RotateCcw,
  SlidersHorizontal,
  DollarSign,
  Building2,
  ArrowLeft,
  Trash2,
  X,
  ChevronDown,
  ArrowUpDown,
  Package,
  Tag,
  CheckCircle2,
  Download
} from 'lucide-react';
import { customerApi, billingApi, getLocalCachedSnapshot } from '../services/api';
import { isWalkInCashCustomer, isAnyCashOrWalkInAccount } from '../utils/creditAccountHelpers';
import { copyToClipboard, openWhatsApp, openExternalUrl } from '../utils/mobileHelpers';
import { shareCustomerStatementOnWhatsApp, shareInvoiceOnWhatsApp, shareInvoiceImageFile } from '../utils/whatsappShare';
import { StatusBadge } from '../components/StatusBadge';
import { useAuth } from '../context/AuthContext';
import { CustomerModal } from '../components/CustomerModal';
import { ThermalReceiptModal } from '../components/ThermalReceiptModal';
import { Printer } from 'lucide-react';
import { formatPaymentDateTime } from './PaymentsPage';

export const sortCustomerItems = (list, sortKey = 'BALANCE_DESC') => {
  if (!Array.isArray(list) || list.length === 0) return [];
  return [...list].sort((a, b) => {
    if (sortKey === 'NAME_ASC') {
      return (a.business_name || '').localeCompare(b.business_name || '');
    } else if (sortKey === 'BALANCE_DESC') {
      const diff = parseFloat(b.outstanding_balance || 0) - parseFloat(a.outstanding_balance || 0);
      return Math.abs(diff) > 0.001 ? diff : (a.business_name || '').localeCompare(b.business_name || '');
    } else if (sortKey === 'REVENUE_DESC') {
      const diff = parseFloat(b.total_invoiced || 0) - parseFloat(a.total_invoiced || 0);
      return Math.abs(diff) > 0.001 ? diff : (a.business_name || '').localeCompare(b.business_name || '');
    } else if (sortKey === 'PAID_DESC') {
      const diff = parseFloat(b.total_paid || 0) - parseFloat(a.total_paid || 0);
      return Math.abs(diff) > 0.001 ? diff : (a.business_name || '').localeCompare(b.business_name || '');
    } else if (sortKey === 'PROFIT_DESC') {
      const diff = parseFloat(b.gross_profit || 0) - parseFloat(a.gross_profit || 0);
      return Math.abs(diff) > 0.001 ? diff : (a.business_name || '').localeCompare(b.business_name || '');
    } else if (sortKey === 'MARGIN_DESC') {
      const revA = parseFloat(a.total_invoiced || 0);
      const revB = parseFloat(b.total_invoiced || 0);
      const marginA = revA > 0 ? (parseFloat(a.gross_profit || 0) / revA) * 100 : -999;
      const marginB = revB > 0 ? (parseFloat(b.gross_profit || 0) / revB) * 100 : -999;
      const diff = marginB - marginA;
      return Math.abs(diff) > 0.001 ? diff : (a.business_name || '').localeCompare(b.business_name || '');
    } else if (sortKey === 'MARGIN_ASC') {
      const revA = parseFloat(a.total_invoiced || 0);
      const revB = parseFloat(b.total_invoiced || 0);
      const marginA = revA > 0 ? (parseFloat(a.gross_profit || 0) / revA) * 100 : 999;
      const marginB = revB > 0 ? (parseFloat(b.gross_profit || 0) / revB) * 100 : 999;
      const diff = marginA - marginB;
      return Math.abs(diff) > 0.001 ? diff : (a.business_name || '').localeCompare(b.business_name || '');
    } else if (sortKey === 'LIMIT_DESC') {
      return parseFloat(b.credit_limit || 0) - parseFloat(a.credit_limit || 0);
    } else if (sortKey === 'CODE_ASC') {
      return (a.customer_code || '').localeCompare(b.customer_code || '');
    }
    return 0;
  });
};

export const CustomersPage = ({ 
  initialCustomerId = null,
  onOpenCustomerModal,
  onOpenPaymentForCustomer, 
  onOpenInvoiceForCustomer,
  onOpenOrderForCustomer
}) => {
  const { hasRole } = useAuth();
  const [customers, setCustomers] = useState(() => {
    const cached = getLocalCachedSnapshot('customers_list');
    return Array.isArray(cached) ? cached : (cached?.items || cached?.data || []);
  });
  const [loading, setLoading] = useState(() => {
    const cached = getLocalCachedSnapshot('customers_list');
    const items = Array.isArray(cached) ? cached : (cached?.items || cached?.data || []);
    return items.length === 0;
  });
  
  // Slicers & Filter State (Analytics Slicers)
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL'); // ALL, ACTIVE, INACTIVE
  const [areaFilter, setAreaFilter] = useState('ALL'); // ALL, Rayachoty, Madanapalle, Kadapa, Chinnamandem
  const [balanceFilter, setBalanceFilter] = useState('ALL'); // ALL, HAS_DUE, ZERO_DUE
  const [sortBy, setSortBy] = useState('BALANCE_DESC'); // BALANCE_DESC, NAME_ASC, LIMIT_DESC, CODE_ASC
  
  // Selected Customer for Right Detail Inspector (Defaults to top-ranked customer by balance due, NEVER random alphabetical)
  const [selectedCustomerId, setSelectedCustomerId] = useState(() => {
    if (initialCustomerId) return initialCustomerId;
    const cached = getLocalCachedSnapshot('customers_list');
    const items = Array.isArray(cached) ? cached : (cached?.items || cached?.data || []);
    if (items.length > 0) {
      const sorted = sortCustomerItems(items, 'BALANCE_DESC');
      return sorted[0]?.id || items[0].id;
    }
    return null;
  });
  const activeCustomerRef = useRef(selectedCustomerId);
  activeCustomerRef.current = selectedCustomerId;

  const [ledgerData, setLedgerData] = useState(null);
  const [ledgerLoading, setLedgerLoading] = useState(false);
  const [customerInvoices, setCustomerInvoices] = useState([]);
  const [invoicesLoading, setInvoicesLoading] = useState(false);
  const [walkinBuyers, setWalkinBuyers] = useState([]);
  const [walkinBuyersLoading, setWalkinBuyersLoading] = useState(false);
  const [walkinBuyerSearch, setWalkinBuyerSearch] = useState('');
  const loadedWalkinCustRef = useRef(null);
  const [thermalModal, setThermalModal] = useState({ isOpen: false, invoiceId: null });
  const [activeInspectorTab, setActiveInspectorTab] = useState('overview'); // overview, invoices, ledger, actions
  const [copiedCode, setCopiedCode] = useState(false);
  const [mobileView, setMobileView] = useState(initialCustomerId ? 'detail' : 'list'); // 'list' | 'detail'
  const [mobileStandingExpanded, setMobileStandingExpanded] = useState(false);
  const [isDesktopViewport, setIsDesktopViewport] = useState(() => (typeof window === 'undefined' ? true : window.innerWidth >= 1024));
  const loadedInvoicesCustRef = useRef(null);
  const loadedLedgerCustRef = useRef(null);
  const rootContainerRef = useRef(null);
  const [invoiceSearch, setInvoiceSearch] = useState('');
  const [invoiceStatusFilter, setInvoiceStatusFilter] = useState('ALL'); // ALL, UNPAID, PAID, OVERDUE
  const [invoiceSortOrder, setInvoiceSortOrder] = useState('DATE_DESC'); // DATE_DESC, DATE_ASC, AMOUNT_DESC, AMOUNT_ASC

  // Ledger Filter & Sorting State
  const [ledgerSearch, setLedgerSearch] = useState('');
  const [ledgerTypeFilter, setLedgerTypeFilter] = useState('ALL'); // ALL, INVOICE, PAYMENT, OPENING
  const [ledgerSortOrder, setLedgerSortOrder] = useState('DESC'); // DESC (Newest First), ASC (Oldest First)

  // Modal
  const [customerModalOpen, setCustomerModalOpen] = useState(false);
  const [customerToEdit, setCustomerToEdit] = useState(null);
  const [deleteConfirmModal, setDeleteConfirmModal] = useState({
    isOpen: false,
    customer: null,
    isDeleting: false,
    error: null
  });

  useEffect(() => {
    loadCustomers();
  }, []);

  useEffect(() => {
    if (initialCustomerId) {
      setSelectedCustomerId(initialCustomerId);
      setMobileView('detail');
    }
  }, [initialCustomerId]);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(min-width: 1024px)');
    const onChange = (e) => setIsDesktopViewport(e.matches);
    setIsDesktopViewport(mq.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  // Scroll mobile container back to top whenever toggling between list and detail views
  useEffect(() => {
    if (!isDesktopViewport && rootContainerRef.current) {
      rootContainerRef.current.closest('main')?.scrollTo?.({ top: 0, behavior: 'auto' });
    }
  }, [mobileView, isDesktopViewport]);

  // Reset cached tab payloads when switching selected customer
  useEffect(() => {
    loadedInvoicesCustRef.current = null;
    loadedLedgerCustRef.current = null;
    loadedWalkinCustRef.current = null;
    setLedgerData(null);
    setCustomerInvoices([]);
    setWalkinBuyers([]);
    setWalkinBuyerSearch('');
    setMobileStandingExpanded(false);
  }, [selectedCustomerId]);

  // ─── LAZY EGRESS-SAFE SYNCHRONIZER: Fetch Invoices/Ledger ONLY when Detail & Tab are active ───
  useEffect(() => {
    if (!selectedCustomerId) return;
    const isDetailVisible = isDesktopViewport || mobileView === 'detail';
    if (!isDetailVisible) return;

    if (loadedInvoicesCustRef.current !== selectedCustomerId) {
      loadedInvoicesCustRef.current = selectedCustomerId;
      loadCustomerInvoices(selectedCustomerId);
    }
    if (activeInspectorTab === 'ledger' && loadedLedgerCustRef.current !== selectedCustomerId) {
      loadedLedgerCustRef.current = selectedCustomerId;
      loadCustomerLedger(selectedCustomerId);
    }
    if (activeInspectorTab === 'retail_buyers' && loadedWalkinCustRef.current !== selectedCustomerId) {
      loadedWalkinCustRef.current = selectedCustomerId;
      loadWalkinBuyers(selectedCustomerId);
    }
  }, [selectedCustomerId, mobileView, activeInspectorTab, isDesktopViewport]);

  const loadCustomers = async (selectId = null) => {
    if (customers.length === 0) setLoading(true);
    try {
      const data = await customerApi.list({ limit: 500 });
      const itemsRaw = Array.isArray(data) ? data : (data?.items || data?.data || []);
      const items = itemsRaw.filter(c => (c.party_type || 'CUSTOMER') !== 'SUPPLIER');
      if (items.length > 0) {
        setCustomers(items);
        const sortedItems = sortCustomerItems(items, sortBy);
        const targetId = selectId || initialCustomerId;
        // Priority: Explicit targetId > (user's currently selected ID if still valid in items) > top-ranked customer of active sort view
        const initialId = targetId && items.some(i => i.id === targetId)
          ? targetId
          : (selectedCustomerId && items.some(i => i.id === selectedCustomerId)
              ? selectedCustomerId
              : (sortedItems[0]?.id || items[0].id));
        setSelectedCustomerId(initialId);
        if (targetId) setMobileView('detail');
      }
    } catch (err) {
      console.warn('Failed to refresh customers from network (preserved cached state):', err?.message || err);
    } finally {
      setLoading(false);
    }
  };

  const loadCustomerLedger = async (customerId) => {
    if (!customerId) return;
    setLedgerLoading(true);
    setLedgerData(null); // Immediate flush to guarantee zero cross-outlet leakage
    try {
      const ledger = await customerApi.getLedger(customerId);
      if (activeCustomerRef.current === customerId) {
        setLedgerData(Array.isArray(ledger) ? ledger : (ledger?.entries || []));
      }
    } catch (err) {
      console.error('Failed to load customer ledger:', err);
      if (activeCustomerRef.current === customerId) {
        setLedgerData([]);
      }
    } finally {
      if (activeCustomerRef.current === customerId) {
        setLedgerLoading(false);
      }
    }
  };

  const loadCustomerInvoices = async (customerId) => {
    if (!customerId) return;
    setInvoicesLoading(true);
    setCustomerInvoices([]); // Immediate flush
    try {
      const invs = await billingApi.listInvoices({ customer_id: customerId });
      if (activeCustomerRef.current === customerId) {
        setCustomerInvoices(Array.isArray(invs) ? invs : []);
      }
    } catch (err) {
      console.error('Failed to load customer invoices:', err);
      if (activeCustomerRef.current === customerId) {
        setCustomerInvoices([]);
      }
    } finally {
      if (activeCustomerRef.current === customerId) {
        setInvoicesLoading(false);
      }
    }
  };

  const loadWalkinBuyers = async (customerId) => {
    if (!customerId) return;
    setWalkinBuyersLoading(true);
    try {
      const list = await customerApi.listWalkinBuyers(customerId);
      if (activeCustomerRef.current === customerId) {
        setWalkinBuyers(Array.isArray(list) ? list : []);
      }
    } catch (err) {
      console.error('Failed to load walk-in retail buyers:', err);
      if (activeCustomerRef.current === customerId) {
        setWalkinBuyers([]);
      }
    } finally {
      if (activeCustomerRef.current === customerId) {
        setWalkinBuyersLoading(false);
      }
    }
  };

  const handleExportWalkinBuyersCsv = () => {
    if (!walkinBuyers || walkinBuyers.length === 0) return;
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = [
      ['Name', 'Phone', 'Address', 'Visits', 'Total_Spent_INR', 'Credit_Due_INR', 'Last_Visit_Date', 'Last_Bill'].join(','),
      ...walkinBuyers.map((b) =>
        [
          esc(b.name),
          esc(b.phone),
          esc(b.address),
          b.visits || 0,
          Number(b.total_spent || 0).toFixed(2),
          Number(b.credit_due || 0).toFixed(2),
          esc(b.last_visit_date),
          esc(b.last_invoice_number),
        ].join(',')
      ),
    ].join('\n');
    const blob = new Blob([rows], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `RAIS_Cash_Retail_Buyers_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleSelectCustomer = (customer, initialTab = null) => {
    setSelectedCustomerId(customer.id);
    setInvoiceSearch('');
    setLedgerSearch('');
    if (initialTab) {
      setActiveInspectorTab(initialTab);
    }
    setMobileView('detail');
  };

  const handleCopyCode = async (code) => {
    await copyToClipboard(code);
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 2000);
  };

  const handleSendInvoiceWhatsApp = async (inv, cust = selectedCustomer) => {
    if (!inv) return;
    let fullInvoice = inv;
    if (!Array.isArray(inv.items) || inv.items.length === 0) {
      try {
        const freshInv = await billingApi.getInvoice(inv.id);
        if (freshInv) fullInvoice = freshInv;
      } catch (e) {
        console.warn('Could not fetch fresh invoice details, sharing available data:', e);
      }
    }
    const custId = fullInvoice.customer_id || cust?.id;
    const cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - 7);
    const cutoff = cutoffDate.toISOString().split('T')[0];
    const recentPurchases = [];
    (customerInvoices || []).forEach(other => {
      if (other && other.id !== fullInvoice.id && (!custId || other.customer_id === custId)) {
        const dStr = String(other.invoice_date || other.created_at || '').substring(0, 10);
        if (dStr >= cutoff) {
          (other.items || []).forEach(itm => recentPurchases.push(itm));
        }
      }
    });
    const balanceToUse = fullInvoice.customer_outstanding_balance ?? fullInvoice.closing_balance ?? cust?.outstanding_balance ?? null;
    await shareInvoiceOnWhatsApp({
      invoice: fullInvoice,
      customer: {
        business_name: cust?.business_name || fullInvoice.customer_name,
        contact_person: cust?.contact_person || fullInvoice.customer_contact,
        phone: cust?.phone || fullInvoice.customer_phone,
        address: cust?.address_line1 || fullInvoice.customer_address,
        customer_code: cust?.customer_code || fullInvoice.customer_code,
        outstanding_balance: balanceToUse
      },
      items: fullInvoice.items || [],
      recentPurchases
    });
  };

  const handleShareInvoiceImageCard = async (inv, cust = selectedCustomer) => {
    if (!inv) return;
    let fullInvoice = inv;
    if (!Array.isArray(inv.items) || inv.items.length === 0) {
      try {
        const freshInv = await billingApi.getInvoice(inv.id);
        if (freshInv) fullInvoice = freshInv;
      } catch (e) {
        console.warn('Could not fetch fresh invoice details for image:', e);
      }
    }
    const balanceToUse = fullInvoice.customer_outstanding_balance ?? fullInvoice.closing_balance ?? cust?.outstanding_balance ?? null;
    await shareInvoiceImageFile({
      invoice: fullInvoice,
      customer: {
        business_name: cust?.business_name || fullInvoice.customer_name,
        contact_person: cust?.contact_person || fullInvoice.customer_contact,
        phone: cust?.phone || fullInvoice.customer_phone,
        address: cust?.address_line1 || fullInvoice.customer_address,
        customer_code: cust?.customer_code || fullInvoice.customer_code,
        outstanding_balance: balanceToUse
      },
      items: fullInvoice.items || []
    });
  };

  const handleSendWhatsApp = (cust) => {
    if (!cust) return;
    if (Array.isArray(customerInvoices) && customerInvoices.length > 0 && cust.id === selectedCustomerId) {
      const sorted = [...customerInvoices].sort((a, b) => new Date(b.invoice_date || b.created_at || 0) - new Date(a.invoice_date || a.created_at || 0));
      return handleSendInvoiceWhatsApp(sorted[0], cust);
    }
    return shareCustomerStatementOnWhatsApp({
      customer: cust
    });
  };

  const handleSendWhatsAppStatement = (cust) => {
    if (!cust) return;
    shareCustomerStatementOnWhatsApp({
      customer: cust
    });
  };

  const handlePrintStatement = (cust) => {
    if (!cust?.id) return;
    openExternalUrl(customerApi.getStatementPrintUrl(cust.id));
  };

  const handleDeleteCustomer = async () => {
    if (!deleteConfirmModal.customer) return;
    setDeleteConfirmModal(prev => ({ ...prev, isDeleting: true, error: null }));
    try {
      await customerApi.delete(deleteConfirmModal.customer.id);
      setDeleteConfirmModal({ isOpen: false, customer: null, isDeleting: false, error: null });
      await loadCustomers();
      setMobileView('list');
    } catch (err) {
      const msg = err.response?.data?.detail || err.message || 'Failed to delete customer';
      setDeleteConfirmModal(prev => ({ ...prev, isDeleting: false, error: msg }));
    }
  };

  const handleResetFilters = () => {
    setSearchTerm('');
    setStatusFilter('ALL');
    setAreaFilter('ALL');
    setBalanceFilter('ALL');
    handleSortChange('BALANCE_DESC');
  };

  const handleSortChange = (newSort) => {
    setSortBy(newSort);
    if (filteredCustomers.length > 0) {
      const reordered = sortCustomerItems(filteredCustomers, newSort);
      if (reordered[0]) {
        handleSelectCustomer(reordered[0]);
      }
    }
  };

  // ─── RAIS REACTIVE SLICING & FILTERING ───
  const filteredCustomers = useMemo(() => {
    const matching = customers.filter(c => {
      // 1. Omni-Search Query: Matches Outlet name, contact person, customer code, phone, area, and purchased products/SKUs!
      const q = searchTerm.toLowerCase().trim();
      const matchesSearch = !q || (
        (c.business_name || '').toLowerCase().includes(q) ||
        (c.contact_person || '').toLowerCase().includes(q) ||
        (c.customer_code || '').toLowerCase().includes(q) ||
        (c.phone || '').includes(q) ||
        (c.address_line1 || '').toLowerCase().includes(q) ||
        (c.city || '').toLowerCase().includes(q) ||
        (Array.isArray(c.top_items) && c.top_items.some(item => (item || '').toLowerCase().includes(q)))
      );

      // 2. Status Slicer
      const matchesStatus = statusFilter === 'ALL' || c.status === statusFilter;

      // 3. Area / Route Slicer
      const addr = (c.address_line1 || '') + ' ' + (c.city || '');
      let matchesArea = true;
      if (areaFilter === 'RAYACHOTY_TOWN') {
        matchesArea = addr.toLowerCase().includes('rayachoty') || addr.toLowerCase().includes('reddies') || addr.toLowerCase().includes('bazaar') || addr.toLowerCase().includes('junction');
      } else if (areaFilter === 'MADANAPALLE_RD') {
        matchesArea = addr.toLowerCase().includes('madanapalle') || addr.toLowerCase().includes('bypass');
      } else if (areaFilter === 'KADAPA_RD') {
        matchesArea = addr.toLowerCase().includes('kadapa') || addr.toLowerCase().includes('chittoor');
      } else if (areaFilter === 'CHINNAMANDEM') {
        matchesArea = addr.toLowerCase().includes('chinnamandem') || addr.toLowerCase().includes('sambepalli') || addr.toLowerCase().includes('galiveedu');
      }

      // 4. Financial Due Slicer
      const bal = parseFloat(c.outstanding_balance || 0);
      let matchesBalance = true;
      if (balanceFilter === 'HAS_DUE') {
        matchesBalance = bal > 0.01;
      } else if (balanceFilter === 'ZERO_DUE') {
        matchesBalance = bal <= 0.01;
      }

      return matchesSearch && matchesStatus && matchesArea && matchesBalance;
    });

    return sortCustomerItems(matching, sortBy);
  }, [customers, searchTerm, statusFilter, areaFilter, balanceFilter, sortBy]);

  // Synchronize selection: Ensure the right detail dossier ALWAYS matches the active left list
  // If selectedCustomerId is null or not in the visible filtered list, auto-select the first customer (e.g. PIZZA TIME on Highest Due)
  useEffect(() => {
    if (filteredCustomers.length > 0) {
      const isSelectedInList = filteredCustomers.some(c => c.id === selectedCustomerId);
      if (!selectedCustomerId || !isSelectedInList) {
        const topCust = filteredCustomers[0];
        setSelectedCustomerId(topCust.id);
      }
    }
  }, [filteredCustomers, selectedCustomerId]);

  // Slicer Stats
  const totalOutlets = customers.length;
  const filteredCount = filteredCustomers.length;
  const totalReceivables = filteredCustomers.reduce((acc, c) => acc + parseFloat(c.outstanding_balance || 0), 0);
  const totalRevenue = filteredCustomers.reduce((acc, c) => acc + parseFloat(c.total_invoiced || 0), 0);
  const totalPaid = filteredCustomers.reduce((acc, c) => acc + parseFloat(c.total_paid || 0), 0);
  const totalProfit = filteredCustomers.reduce((acc, c) => acc + parseFloat(c.gross_profit || 0), 0);
  const overallMargin = totalRevenue > 0 ? ((totalProfit / totalRevenue) * 100).toFixed(1) : '0.0';
  const totalCreditExposure = customers.reduce((acc, c) => acc + parseFloat(c.credit_limit || 0), 0);
  const customersWithDues = customers.filter(c => parseFloat(c.outstanding_balance || 0) > 0.01).length;

  const selectedCustomer = (selectedCustomerId && customers.find(c => c.id === selectedCustomerId)) 
    || filteredCustomers[0] 
    || (customers.length > 0 ? sortCustomerItems(customers, sortBy)[0] : null);

  const selectedCustomerOpeningBalance = parseFloat(selectedCustomer?.opening_balance || 0);
  const selectedCustomerBilledRev = parseFloat(selectedCustomer?.total_invoiced || 0);
  const selectedCustomerTotalClaim = selectedCustomerOpeningBalance + selectedCustomerBilledRev;
  const selectedCustomerProfit = parseFloat(selectedCustomer?.gross_profit || 0);
  const selectedCustomerCogs = Math.max(0, selectedCustomerBilledRev - selectedCustomerProfit);
  const selectedCustomerMarginPct = selectedCustomerBilledRev > 0 
    ? ((selectedCustomerProfit / selectedCustomerBilledRev) * 100).toFixed(1) 
    : '0.0';
  const selectedCustomerMarkupPct = selectedCustomerCogs > 0 
    ? ((selectedCustomerProfit / selectedCustomerCogs) * 100).toFixed(1) 
    : '0.0';
  const selectedCustomerPaid = parseFloat(selectedCustomer?.total_paid || 0);
  const selectedCustomerRealizationPct = selectedCustomerTotalClaim > 0 
    ? Math.min(100, Math.round((selectedCustomerPaid / selectedCustomerTotalClaim) * 100)) 
    : 0;
  const selectedCustomerBalance = parseFloat(selectedCustomer?.outstanding_balance || 0);

  const filteredCustomerInvoices = useMemo(() => {
    if (!Array.isArray(customerInvoices)) return [];
    let list = [...customerInvoices];

    // Status filter
    if (invoiceStatusFilter !== 'ALL') {
      if (invoiceStatusFilter === 'UNPAID') {
        list = list.filter(inv => ['ISSUED', 'PARTIALLY_PAID', 'OVERDUE'].includes(inv.status));
      } else {
        list = list.filter(inv => inv.status === invoiceStatusFilter);
      }
    }

    // Search query
    if (invoiceSearch.trim()) {
      const q = invoiceSearch.toLowerCase().trim();
      list = list.filter(inv => {
        const numMatch = (inv.invoice_number || '').toLowerCase().includes(q);
        const dateMatch = (inv.invoice_date || '').includes(q);
        const statusMatch = (inv.status || '').toLowerCase().includes(q);
        const itemsMatch = Array.isArray(inv.items) && inv.items.some(it => 
          (it.item_description || '').toLowerCase().includes(q) ||
          (it.product?.name || '').toLowerCase().includes(q)
        );
        return numMatch || dateMatch || statusMatch || itemsMatch;
      });
    }

    // Sort Order
    list.sort((a, b) => {
      const dateA = new Date(a.invoice_date || a.created_at || 0).getTime();
      const dateB = new Date(b.invoice_date || b.created_at || 0).getTime();
      if (invoiceSortOrder === 'DATE_DESC') return dateB - dateA;
      if (invoiceSortOrder === 'DATE_ASC') return dateA - dateB;
      if (invoiceSortOrder === 'AMOUNT_DESC') {
        return (parseFloat(b.total_amount) || 0) - (parseFloat(a.total_amount) || 0);
      }
      if (invoiceSortOrder === 'AMOUNT_ASC') {
        return (parseFloat(a.total_amount) || 0) - (parseFloat(b.total_amount) || 0);
      }
      return 0;
    });

    return list;
  }, [customerInvoices, invoiceSearch, invoiceStatusFilter, invoiceSortOrder]);

  const filteredCustomerLedger = useMemo(() => {
    if (!Array.isArray(ledgerData)) return [];
    let list = [...ledgerData];

    // 1. Filter by Type
    if (ledgerTypeFilter !== 'ALL') {
      list = list.filter(entry => entry.type === ledgerTypeFilter);
    }

    // 2. Search query (reference number, description, date, amount)
    if (ledgerSearch.trim()) {
      const q = ledgerSearch.toLowerCase().trim();
      list = list.filter(entry => {
        const refMatch = (entry.reference || '').toLowerCase().includes(q);
        const descMatch = (entry.description || '').toLowerCase().includes(q);
        const dateMatch = (entry.date || '').includes(q);
        const amountMatch = (entry.debit && entry.debit.toString().includes(q)) || 
                            (entry.credit && entry.credit.toString().includes(q)) || 
                            (entry.running_balance && entry.running_balance.toString().includes(q));
        return refMatch || descMatch || dateMatch || amountMatch;
      });
    }

    // 3. Sort Order
    // Original ledgerData is in ASC chronological order (oldest to newest).
    // In DESC (default), reverse so that newest transactions appear at top.
    if (ledgerSortOrder === 'DESC') {
      list = [...list].reverse();
    }

    return list;
  }, [ledgerData, ledgerTypeFilter, ledgerSearch, ledgerSortOrder]);

  const ledgerMetrics = useMemo(() => {
    if (!Array.isArray(filteredCustomerLedger)) return { debits: 0, credits: 0, count: 0, totalCount: 0 };
    let debits = 0;
    let credits = 0;
    filteredCustomerLedger.forEach(entry => {
      debits += parseFloat(entry.debit || 0);
      credits += parseFloat(entry.credit || 0);
    });
    return {
      debits,
      credits,
      count: filteredCustomerLedger.length,
      totalCount: Array.isArray(ledgerData) ? ledgerData.length : 0
    };
  }, [filteredCustomerLedger, ledgerData]);

  return (
    <div ref={rootContainerRef} className="flex flex-col lg:h-full w-full lg:overflow-hidden gap-1.5 font-sans pb-24 lg:pb-0">
      
      {/* ─── ROW 1: DESKTOP SLEEK COMMAND RIBBON (Single Unified 44px Header) ─── */}
      <div className="hidden md:flex bg-slate-900 border border-slate-800 rounded-xl px-3 py-1.5 shrink-0 shadow-md items-center justify-between gap-2.5 text-xs">
        {/* Left: Omni-Search Input (with Instant Clear button) */}
        <div className="relative flex-1 min-w-[200px] max-w-[280px] lg:max-w-[340px]">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search outlets, phone, or items..."
            className="w-full pl-8 pr-7 py-1.5 bg-slate-950 border border-slate-800 rounded-lg text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-amber-500 font-sans shadow-inner"
          />
          {searchTerm && (
            <button
              onClick={() => setSearchTerm('')}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white p-0.5 text-xs font-bold"
              title="Clear Search"
            >
              ✕
            </button>
          )}
        </div>

        {/* Center: Interactive Sorter & Territory Controls */}
        <div className="flex items-center gap-2 shrink-0">
          {/* Sleek Sort Dropdown */}
          <div className="relative">
            <select
              value={sortBy}
              onChange={(e) => handleSortChange(e.target.value)}
              className="bg-slate-950 border border-slate-800 text-amber-400 text-xs font-bold rounded-lg pl-2.5 pr-7 py-1.5 focus:outline-none cursor-pointer appearance-none shadow-inner"
              title="Sort Outlets"
            >
              <option value="BALANCE_DESC">🚨 Sort: Highest Due</option>
              <option value="MARGIN_DESC">📈 Sort: Highest Margin %</option>
              <option value="PROFIT_DESC">💰 Sort: Highest Profit (₹)</option>
              <option value="MARGIN_ASC">📉 Sort: Lowest Margin %</option>
              <option value="REVENUE_DESC">🔥 Sort: Top Revenue</option>
              <option value="PAID_DESC">💳 Sort: Top Collections</option>
              <option value="NAME_ASC">🔤 Sort: Name (A → Z)</option>
            </select>
            <ChevronDown className="w-3 h-3 text-slate-400 absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none" />
          </div>

          {/* Territory / Route Slicer Dropdown */}
          <div className="relative">
            <select
              value={areaFilter}
              onChange={(e) => setAreaFilter(e.target.value)}
              className="bg-slate-950 border border-slate-800 text-slate-300 text-xs font-semibold rounded-lg pl-2.5 pr-7 py-1.5 focus:outline-none cursor-pointer appearance-none shadow-inner"
              title="Filter by Territory / Delivery Route"
            >
              <option value="ALL">All Territories ({totalOutlets})</option>
              <option value="RAYACHOTY_TOWN">Rayachoty Town</option>
              <option value="MADANAPALLE_RD">Madanapalle Rd</option>
              <option value="KADAPA_RD">Kadapa Bypass</option>
              <option value="CHINNAMANDEM">Chinnamandem</option>
            </select>
            <ChevronDown className="w-3 h-3 text-slate-400 absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none" />
          </div>
        </div>

        {/* Right: Live Financial Micro-Ticker + Action */}
        <div className="flex items-center gap-2 shrink-0 ml-auto">
          {/* Micro-Ticker Badge (Compact & Responsive) */}
          <div className="hidden lg:flex items-center gap-2 px-2.5 py-1 bg-slate-950/80 border border-slate-800 rounded-lg text-[11px] font-mono">
            <span className="text-slate-400 font-sans font-bold">
              <strong className="text-white font-mono">{filteredCount}</strong>/{totalOutlets}
            </span>
            <span className="text-slate-700">•</span>
            <span className="text-amber-300" title={`Billed Revenue: ₹${totalRevenue.toLocaleString('en-IN')}`}>
              <span className="text-slate-500 text-[10px] font-sans font-semibold">Rev:</span> ₹{totalRevenue >= 100000 ? `${(totalRevenue / 100000).toFixed(1)}L` : Math.round(totalRevenue).toLocaleString('en-IN')}
            </span>
            <span className="text-slate-700">•</span>
            <span className="text-emerald-400" title={`Collections: ₹${totalPaid.toLocaleString('en-IN')}`}>
              <span className="text-slate-500 text-[10px] font-sans font-semibold">Paid:</span> ₹{totalPaid >= 100000 ? `${(totalPaid / 100000).toFixed(1)}L` : Math.round(totalPaid).toLocaleString('en-IN')}
            </span>
            <span className="text-slate-700">•</span>
            <span className="text-purple-300 font-bold" title={`Gross Profit: ₹${totalProfit.toLocaleString('en-IN')} (${overallMargin}%)`}>
              <span className="text-slate-500 text-[10px] font-sans font-semibold">Profit:</span> ₹{totalProfit >= 100000 ? `${(totalProfit / 100000).toFixed(1)}L` : Math.round(totalProfit).toLocaleString('en-IN')}
            </span>
            <span className="text-slate-700">•</span>
            <span className={`font-bold ${totalReceivables > 0 ? 'text-rose-400' : 'text-slate-400'}`} title={`Total Receivables / Due: ₹${totalReceivables.toLocaleString('en-IN')}`}>
              <span className="text-slate-500 text-[10px] font-sans font-semibold">Due:</span> ₹{totalReceivables >= 100000 ? `${(totalReceivables / 100000).toFixed(1)}L` : Math.round(totalReceivables).toLocaleString('en-IN')}
            </span>
          </div>

          {/* Reset Filters button */}
          {(searchTerm || statusFilter !== 'ALL' || areaFilter !== 'ALL' || balanceFilter !== 'ALL' || sortBy !== 'BALANCE_DESC') && (
            <button
              onClick={handleResetFilters}
              className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-slate-200 transition-colors"
              title="Reset All Slicers"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          )}

          {/* Add Customer Action */}
          {hasRole(['ADMIN', 'OPERATOR']) && (
            <button
              onClick={() => {
                setCustomerToEdit(null);
                setCustomerModalOpen(true);
              }}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-amber-500 hover:bg-amber-400 text-slate-950 font-black rounded-lg text-xs uppercase tracking-wider shadow-md shadow-amber-500/20 transition-all hover:scale-105 shrink-0"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>+ Outlet</span>
            </button>
          )}
        </div>
      </div>

      {/* ─── ROW 1 (MOBILE): NATIVE MOBILE SEARCH, SORT & STATS (Only in Outlets List View) ─── */}
      {mobileView === 'list' && (
        <div className="md:hidden flex flex-col gap-1.5 shrink-0">
          {/* Mobile Search, Quick Sort & + Outlet Bar */}
          <div className="flex items-center gap-1.5">
            <div className="relative flex-1">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search outlets, phone, area..."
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
              onChange={(e) => handleSortChange(e.target.value)}
              className="bg-slate-900 border border-slate-800 text-slate-200 text-xs font-bold rounded-xl px-2 py-1.5 focus:outline-none shrink-0"
              title="Sort Outlets"
            >
              <option value="BALANCE_DESC">🚨 Due ↓</option>
              <option value="MARGIN_DESC">📈 Margin % ↓</option>
              <option value="PROFIT_DESC">💰 Profit ₹ ↓</option>
              <option value="MARGIN_ASC">📉 Margin % ↑</option>
              <option value="REVENUE_DESC">🔥 Revenue ↓</option>
              <option value="PAID_DESC">💳 Paid ↓</option>
              <option value="NAME_ASC">🔤 A → Z</option>
              <option value="LIMIT_DESC">💳 Limit ↓</option>
              <option value="CODE_ASC">🏷️ Code</option>
            </select>

            {hasRole(['ADMIN', 'OPERATOR']) && (
              <button
                onClick={() => {
                  setCustomerToEdit(null);
                  setCustomerModalOpen(true);
                }}
                className="flex items-center gap-1 px-2.5 py-1.5 bg-amber-500 hover:bg-amber-400 text-slate-950 font-black rounded-xl text-xs uppercase tracking-wider shadow-md shadow-amber-500/20 shrink-0"
                title="Add New Customer Outlet"
              >
                <UserPlus className="w-3.5 h-3.5" />
                <span>+ Outlet</span>
              </button>
            )}
          </div>

          {/* Mobile Quick Metric Strip: Clean, Smooth 4-stat responsive summary */}
          <div className="grid grid-cols-4 gap-1 px-2.5 py-1.5 bg-slate-900/90 border border-slate-800 rounded-xl text-center shadow-sm">
            <div className="flex flex-col items-center justify-center">
              <span className="text-[9px] uppercase font-bold text-slate-500 font-sans">Outlets</span>
              <span className="text-xs font-black text-white font-mono">{filteredCount}</span>
            </div>
            <div className="flex flex-col items-center justify-center border-l border-slate-800/80">
              <span className="text-[9px] uppercase font-bold text-amber-500 font-sans">Revenue</span>
              <span className="text-xs font-black text-amber-400 font-mono">
                ₹{totalRevenue >= 100000 ? `${(totalRevenue / 100000).toFixed(1)}L` : Math.round(totalRevenue).toLocaleString('en-IN')}
              </span>
            </div>
            <div className="flex flex-col items-center justify-center border-l border-slate-800/80">
              <span className="text-[9px] uppercase font-bold text-emerald-500 font-sans">Paid</span>
              <span className="text-xs font-black text-emerald-400 font-mono">
                ₹{totalPaid >= 100000 ? `${(totalPaid / 100000).toFixed(1)}L` : Math.round(totalPaid).toLocaleString('en-IN')}
              </span>
            </div>
            <div className="flex flex-col items-center justify-center border-l border-slate-800/80">
              <span className="text-[9px] uppercase font-bold text-purple-400 font-sans">Profit</span>
              <span className="text-xs font-black text-purple-300 font-mono">
                ₹{totalProfit >= 100000 ? `${(totalProfit / 100000).toFixed(1)}L` : Math.round(totalProfit).toLocaleString('en-IN')}
              </span>
            </div>
          </div>
        </div>
      )}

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
          <Building2 className="w-3.5 h-3.5" />
          <span>Outlets ({filteredCustomers.length})</span>
        </button>
        <button
          onClick={() => setMobileView('detail')}
          disabled={!selectedCustomer}
          className={`flex-1 py-1.5 px-3 rounded-lg text-xs font-bold transition-all flex items-center justify-center gap-1.5 ${
            mobileView === 'detail'
              ? 'bg-amber-500 text-slate-950 shadow-md shadow-amber-500/20'
              : 'text-slate-400 hover:text-white disabled:opacity-40'
          }`}
        >
          <FileText className="w-3.5 h-3.5" />
          <span>Outlet Detail</span>
        </button>
      </div>

      {/* ─── ROW 3: RAIS MASTER-DETAIL SPLIT CANVAS ─── */}
      <div className="lg:flex-1 lg:min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-2 lg:overflow-hidden">
        
        {/* ─── LEFT MASTER PANE (38% Width = 5 cols) ─── */}
        <div className={`${mobileView === 'detail' ? 'hidden lg:flex' : 'flex'} lg:col-span-5 bg-slate-900 rounded-xl border border-slate-800 p-2.5 shadow-lg flex-col lg:h-full lg:overflow-hidden`}>
          <div className="flex items-center justify-between pb-2 mb-1.5 border-b border-slate-800/80 text-[10px] font-bold text-slate-400 uppercase tracking-wider shrink-0">
            <span className="flex items-center gap-1.5 truncate pr-2">
              <span>Customer Accounts ({filteredCustomers.length})</span>
              {selectedCustomer && (
                <span className="text-amber-400 font-normal normal-case tracking-normal truncate hidden sm:inline">
                  • viewing <strong className="text-white font-bold">{selectedCustomer.business_name}</strong>
                </span>
              )}
            </span>
            <span className="shrink-0">Balance Due</span>
          </div>

          {/* Master Scrollable List */}
          <div className="lg:flex-1 lg:min-h-0 lg:overflow-y-auto space-y-1.5 lg:pr-1 pb-24 lg:pb-0 custom-scrollbar">
            {loading ? (
              <div className="space-y-2 animate-pulse p-2">
                {[1, 2, 3, 4, 5, 6].map(i => (
                  <div key={i} className="h-16 bg-slate-800/50 rounded-xl" />
                ))}
              </div>
            ) : filteredCustomers.length === 0 ? (
              <div className="text-center py-12 text-slate-500 text-xs space-y-2">
                <Users className="w-8 h-8 mx-auto text-slate-600" />
                <p>No customer accounts match active slicers.</p>
                <button
                  onClick={handleResetFilters}
                  className="px-3 py-1 bg-slate-800 hover:bg-slate-700 text-amber-400 rounded-lg text-[11px] font-bold"
                >
                  Reset Slicers
                </button>
              </div>
            ) : (
              filteredCustomers.map(cust => {
                const isSelected = cust.id === (selectedCustomer?.id || selectedCustomerId);
                const balance = parseFloat(cust.outstanding_balance || 0);
                const creditLimit = parseFloat(cust.credit_limit || 0);
                const utilization = creditLimit > 0 ? Math.min(Math.round((balance / creditLimit) * 100), 100) : 0;

                return (
                  <div
                    key={cust.id}
                    data-active-customer={isSelected ? "true" : undefined}
                    onClick={() => handleSelectCustomer(cust)}
                    className={`p-2.5 rounded-xl border transition-all cursor-pointer flex items-center justify-between text-xs ${
                      isSelected
                        ? 'bg-white dark:bg-slate-900/90 border-slate-200 dark:border-slate-800 border-l-4 !border-l-amber-500 shadow-sm dark:shadow-md dark:shadow-amber-500/10'
                        : 'bg-white dark:bg-slate-950/60 border-slate-200 dark:border-slate-800/80 hover:bg-slate-50 dark:hover:bg-slate-850 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    <div className="overflow-hidden pr-2 flex-1">
                      {/* Line 1: Code, Business Name, Location & Selection Badge */}
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-mono font-bold text-[11px] text-amber-400 bg-amber-500/10 px-1.5 py-0.5 rounded border border-amber-500/20">
                          {cust.customer_code}
                        </span>
                        <h4 className="font-bold text-slate-900 dark:text-white text-xs truncate max-w-[200px] sm:max-w-[260px]">
                          {cust.business_name}
                        </h4>
                        <span className="text-[10px] text-slate-500 dark:text-slate-400 font-mono truncate flex items-center gap-0.5">
                          <MapPin className="w-2.5 h-2.5 text-amber-500 inline mr-0.5 shrink-0" />
                          <span>{cust.city || 'Rayachoty'}</span>
                        </span>
                        {isSelected && (
                          <span className="text-[9px] font-bold px-2 py-0.5 rounded-md bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-400 border border-amber-200 dark:border-amber-500/30 font-sans tracking-tight ml-auto">
                            Active Dossier ➔
                          </span>
                        )}
                      </div>
                      
                      {/* Line 2: Contact, Phone & Top Purchased Items */}
                      <div className="flex items-center gap-1.5 text-slate-400 text-[11px] truncate mt-0.5 flex-wrap">
                        <span>{cust.contact_person} • {cust.phone}</span>
                        {Array.isArray(cust.top_items) && cust.top_items.length > 0 && (
                          <div className="flex items-center gap-1 flex-wrap">
                            {cust.top_items.slice(0, 2).map((item, idx) => (
                              <span key={idx} className="text-[9px] bg-slate-100 dark:bg-slate-900 text-slate-700 dark:text-amber-300/90 px-1.5 py-0.5 rounded border border-slate-200 dark:border-amber-500/20 font-sans truncate max-w-[180px] flex items-center gap-1" title={item}>
                                <Tag className="w-2.5 h-2.5 text-amber-500 shrink-0" />
                                <span className="truncate">{item}</span>
                              </span>
                            ))}
                            {cust.top_items.length > 2 && (
                              <span className="text-[9px] text-slate-500 font-mono">+{cust.top_items.length - 2}</span>
                            )}
                          </div>
                        )}
                      </div>

                      {/* Line 3: Clean Monospace Financial Metrics Strip */}
                      <div className="flex items-center justify-between gap-2 mt-1.5 pt-1 border-t border-slate-100 dark:border-slate-800/60 text-[10px] font-mono flex-wrap">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-slate-600 dark:text-slate-300">
                            <span className="text-[9px] text-slate-400 font-sans mr-0.5 uppercase">Billed:</span>
                            <span className="font-semibold text-slate-800 dark:text-slate-200">₹{Math.round(parseFloat(cust.total_invoiced || 0)).toLocaleString('en-IN')}</span>
                          </span>
                          <span className="text-slate-300 dark:text-slate-700">•</span>
                          <span className="text-slate-600 dark:text-slate-300">
                            <span className="text-[9px] text-slate-400 font-sans mr-0.5 uppercase">Paid:</span>
                            <span className="font-semibold text-emerald-600 dark:text-emerald-400">₹{Math.round(parseFloat(cust.total_paid || 0)).toLocaleString('en-IN')}</span>
                          </span>
                          <span className="text-slate-300 dark:text-slate-700">•</span>
                          <span className="text-slate-600 dark:text-slate-300">
                            <span className="text-[9px] text-slate-400 font-sans mr-0.5 uppercase">Profit:</span>
                            <span className="font-semibold text-indigo-600 dark:text-purple-400">
                              ₹{Math.round(parseFloat(cust.gross_profit || 0)).toLocaleString('en-IN')}
                              {parseFloat(cust.total_invoiced || 0) > 0 && (
                                <span className="text-[9px] text-slate-500 dark:text-slate-400 ml-0.5 font-normal">
                                  ({Math.round((parseFloat(cust.gross_profit || 0) / parseFloat(cust.total_invoiced || 1)) * 100)}%)
                                </span>
                              )}
                            </span>
                          </span>
                        </div>

                        {/* Invoices & Ledger Quick Jump Buttons */}
                        <div className="flex items-center gap-1 ml-auto">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleSelectCustomer(cust, 'invoices');
                            }}
                            className="text-[10px] font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 flex items-center gap-0.5 transition-colors"
                          >
                            <FileText className="w-2.5 h-2.5" />
                            <span>Invoices</span>
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleSelectCustomer(cust, 'ledger');
                            }}
                            className="text-[10px] font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 flex items-center gap-0.5 transition-colors"
                          >
                            <History className="w-2.5 h-2.5" />
                            <span>Ledger</span>
                          </button>
                        </div>
                      </div>
                    </div>

                    <div className="text-right shrink-0 flex items-center gap-2 pl-2">
                      <div>
                        <div className={`font-mono font-black text-xs ${
                          sortBy === 'BALANCE_DESC' ? 'ring-1 ring-amber-500/40 px-1 rounded bg-amber-500/10 ' : ''
                        }${
                          creditLimit > 0 && balance > creditLimit 
                            ? 'text-rose-400' 
                            : balance > 0 
                              ? 'text-amber-400' 
                              : 'text-emerald-400'
                        }`}>
                          ₹{balance.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                        </div>
                        <div className="flex items-center justify-end gap-1">
                          <span className="text-[9px] text-slate-500 font-mono">
                            {creditLimit > 0 ? `Limit: ₹${(creditLimit / 1000).toFixed(0)}k` : 'COD Account'}
                          </span>
                        </div>
                        {balance > 0.01 ? (
                          <div className="mt-0.5">
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[9px] font-black tracking-tight bg-rose-500/15 text-rose-600 dark:text-rose-400 border border-rose-500/30">
                              🔴 రావాల్సినవి
                            </span>
                          </div>
                        ) : balance < -0.01 ? (
                          <div className="mt-0.5">
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[9px] font-black tracking-tight bg-cyan-500/15 text-cyan-700 dark:text-cyan-400 border border-cyan-500/30">
                              🔵 అడ్వాన్స్
                            </span>
                          </div>
                        ) : (
                          <div className="mt-0.5">
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[9px] font-bold tracking-tight bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border border-emerald-500/30">
                              🟢 క్లియర్
                            </span>
                          </div>
                        )}
                        {creditLimit > 0 && balance > creditLimit ? (
                          <div className="mt-0.5">
                            <span className="px-1 py-0.2 rounded text-[8px] font-black uppercase bg-rose-500/20 text-rose-500 dark:text-rose-400 border border-rose-500/30">
                              Limit Exceeded (+₹{Math.round(balance - creditLimit)})
                            </span>
                          </div>
                        ) : creditLimit === 0 && balance > 0 ? (
                          <div className="mt-0.5">
                            <span className="px-1 py-0.2 rounded text-[8px] font-bold uppercase bg-amber-500/10 text-amber-700 dark:text-amber-400 border border-amber-500/20">
                              COD Due
                            </span>
                          </div>
                        ) : null}
                      </div>
                      <ChevronRight className={`w-3.5 h-3.5 ${isSelected ? 'text-amber-400' : 'text-slate-600'}`} />
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* ─── RIGHT DETAIL INSPECTOR (62% Width = 7 cols) ─── */}
        <div className={`${mobileView === 'list' ? 'hidden lg:flex' : 'flex'} lg:col-span-7 bg-slate-900 rounded-xl border border-slate-800 p-2.5 sm:p-3 shadow-xl flex-col lg:h-full lg:overflow-hidden`}>
          {/* Mobile Back to List + Compact Identity Bar */}
          <div className="lg:hidden pb-2 mb-1.5 border-b border-slate-800 flex items-center justify-between gap-2 shrink-0">
            <button
              onClick={() => setMobileView('list')}
              className="flex items-center gap-1.5 text-amber-400 hover:text-amber-300 font-bold text-xs shrink-0"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Outlets</span>
            </button>
            {selectedCustomer && (
              <div className="flex items-center gap-1.5 min-w-0 truncate text-xs">
                <span className="font-black text-white truncate">{selectedCustomer.business_name}</span>
                <span className={`font-mono font-bold text-[11px] shrink-0 ${
                  selectedCustomerBalance > 0.01 ? 'text-rose-400' : 'text-emerald-400'
                }`}>
                  • ₹{selectedCustomerBalance.toLocaleString('en-IN', { maximumFractionDigits: 0 })}
                </span>
              </div>
            )}
          </div>
          {selectedCustomer ? (
            <div className="lg:h-full flex flex-col lg:overflow-hidden">
              
              {/* Sleek Modern Inspector Header (Full on Desktop lg+ & Dossier/Operations; compact on Mobile Invoices/Ledger) */}
              <div className={`${['invoices', 'ledger'].includes(activeInspectorTab) ? 'hidden lg:flex' : 'flex'} flex-col sm:flex-row sm:items-center justify-between gap-2.5 pb-2.5 border-b border-slate-800 shrink-0`}>
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-mono font-bold text-xs text-amber-300 bg-slate-800 px-2 py-0.5 rounded-md border border-slate-700 shadow-xs flex items-center gap-1.5">
                      {selectedCustomer.customer_code}
                      <button 
                        onClick={() => handleCopyCode(selectedCustomer.customer_code)}
                        className="hover:text-white transition-colors"
                        title="Copy Customer Code"
                      >
                        {copiedCode ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3 text-slate-400" />}
                      </button>
                    </span>
                    <StatusBadge status={selectedCustomer.status} />
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 font-medium flex items-center gap-0.5">
                      <MapPin className="w-3 h-3 text-amber-500 inline mr-0.5 shrink-0" />
                      <span>{selectedCustomer.city || 'Rayachoty'}, AP</span>
                    </span>
                  </div>
                  
                  <h2 className="text-base sm:text-lg font-black text-slate-900 dark:text-white mt-1 tracking-tight">
                    {selectedCustomer.business_name}
                  </h2>
                  <div className="flex flex-col gap-0.5 text-xs text-slate-500 dark:text-slate-400 mt-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span>Contact: <strong className="text-slate-700 dark:text-slate-200">{selectedCustomer.contact_person || 'Authorized Dealer'}</strong></span>
                      <span className="text-slate-400 dark:text-slate-600">•</span>
                      <span>Ph: <strong className="text-slate-700 dark:text-slate-200 font-mono">{selectedCustomer.phone}</strong></span>
                    </div>
                    {(selectedCustomer.first_invoice_date || selectedCustomer.customer_since || selectedCustomer.created_at) && (
                      <span className="text-[11px] text-amber-600 dark:text-amber-400/90 font-medium flex items-center gap-1">
                        <Clock className="w-3 h-3 text-amber-500 inline mr-0.5 shrink-0" />
                        <span>Associated Since: {new Date(selectedCustomer.first_invoice_date || selectedCustomer.customer_since || selectedCustomer.created_at).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}</span>
                      </span>
                    )}
                  </div>
                </div>

                {/* Primary Quick-Action Launchers Ribbon */}
                <div className="flex items-center gap-1.5 shrink-0 flex-wrap sm:justify-end">
                  <button
                    onClick={() => onOpenInvoiceForCustomer && onOpenInvoiceForCustomer(selectedCustomer)}
                    className="px-3.5 py-1.5 bg-amber-500 hover:bg-amber-400 text-slate-950 font-black rounded-xl text-xs flex items-center gap-1.5 shadow-sm active:scale-95"
                    title="Create Commercial Invoice"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    <span>+ Invoice</span>
                  </button>

                  <button
                    onClick={() => onOpenPaymentForCustomer && onOpenPaymentForCustomer(selectedCustomer)}
                    className="px-2.5 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-300 dark:bg-emerald-500/10 dark:hover:bg-emerald-500/20 dark:text-emerald-300 dark:border-emerald-500/30 font-bold rounded-xl text-xs flex items-center gap-1.5 shadow-xs transition-all active:scale-95"
                    title="Record Cash/UPI Payment"
                  >
                    <CreditCard className="w-3.5 h-3.5" />
                    <span>Pay</span>
                  </button>

                  <button
                    onClick={() => onOpenOrderForCustomer && onOpenOrderForCustomer(selectedCustomer)}
                    className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 dark:border-slate-700 font-bold rounded-xl text-xs flex items-center gap-1.5 shadow-xs transition-all active:scale-95"
                    title="Book Wholesale Order"
                  >
                    <ShoppingBag className="w-3.5 h-3.5" />
                    <span>Order</span>
                  </button>

                  <button
                    onClick={() => handlePrintStatement(selectedCustomer)}
                    className="p-2 bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-300 dark:bg-blue-600/20 dark:hover:bg-blue-600/30 dark:text-blue-300 dark:border-blue-500/30 rounded-xl text-xs font-bold transition-all"
                    title="Print / Save PDF Account Statement"
                  >
                    <Printer className="w-3.5 h-3.5" />
                  </button>

                  <button
                    onClick={() => handleSendWhatsApp(selectedCustomer)}
                    className="p-2 bg-slate-100 hover:bg-slate-200 text-emerald-700 border border-slate-300 dark:bg-emerald-600/20 dark:hover:bg-emerald-600/30 dark:text-emerald-300 dark:border-emerald-500/30 rounded-xl text-xs font-bold transition-all"
                    title={customerInvoices.length > 0 ? "Send Latest Bill via WhatsApp" : "Send Statement via WhatsApp"}
                  >
                    <MessageSquare className="w-3.5 h-3.5" />
                  </button>

                  {hasRole(['ADMIN', 'OPERATOR']) && (
                    <>
                      <button
                        onClick={() => {
                          setCustomerToEdit(selectedCustomer);
                          setCustomerModalOpen(true);
                        }}
                        className="p-2 bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-300 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-300 dark:border-transparent rounded-xl text-xs font-bold transition-all"
                        title="Edit Customer Profile"
                      >
                        <Edit className="w-3.5 h-3.5" />
                      </button>

                      <button
                        onClick={() => {
                          setDeleteConfirmModal({
                            isOpen: true,
                            customer: selectedCustomer,
                            isDeleting: false,
                            error: null
                          });
                        }}
                        className="p-2 bg-slate-100 hover:bg-rose-50 text-rose-600 border border-slate-300 hover:border-rose-300 dark:bg-rose-500/10 dark:hover:bg-rose-500/20 dark:text-rose-400 dark:border-rose-500/30 rounded-xl text-xs font-bold transition-all"
                        title="Delete Outlet Account"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </>
                  )}
                </div>
              </div>

              {/* Mobile Compact Standing Summary Toggle (Shown on Dossier/Operations only on mobile; Invoices/Ledger jump straight to list) */}
              <div className={`${['invoices', 'ledger'].includes(activeInspectorTab) ? 'hidden' : 'lg:hidden flex'} py-1.5 border-b border-slate-200 dark:border-slate-800 items-center justify-between gap-2 text-xs`}>
                <div className="flex items-center gap-2 min-w-0 truncate font-mono">
                  <span className={selectedCustomerBalance > 0.01 ? 'text-rose-400 font-black' : 'text-emerald-400 font-black'}>
                    Due: ₹{selectedCustomerBalance.toLocaleString('en-IN', { maximumFractionDigits: 0 })}
                  </span>
                  <span className="text-slate-600">•</span>
                  <span className="text-slate-300">
                    Billed: ₹{selectedCustomerBilledRev.toLocaleString('en-IN', { maximumFractionDigits: 0 })}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setMobileStandingExpanded(prev => !prev)}
                  className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-amber-400 text-[10px] font-bold shrink-0 flex items-center gap-1"
                >
                  <span>{mobileStandingExpanded ? 'Hide Stats' : 'Summary'}</span>
                  <ChevronDown className={`w-3 h-3 transition-transform ${mobileStandingExpanded ? 'rotate-180' : ''}`} />
                </button>
              </div>

              {/* Persistent Commercial Standing Strip (Always shown on Desktop lg+, collapsible on Mobile Dossier) */}
              <div className={`${['invoices', 'ledger'].includes(activeInspectorTab) ? 'hidden lg:grid' : (mobileStandingExpanded ? 'grid' : 'hidden lg:grid')} grid-cols-2 sm:grid-cols-5 gap-1.5 py-2 border-b border-slate-200 dark:border-slate-800 shrink-0`}>
                <div className="p-2 bg-amber-50/50 dark:bg-slate-950/80 border border-amber-500/20 rounded-lg shadow-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-[9px] font-bold text-amber-600 dark:text-amber-500 uppercase font-sans flex items-center gap-1">
                      <DollarSign className="w-3 h-3 text-amber-500 shrink-0" />
                      <span>Total Claim</span>
                    </span>
                    {selectedCustomerOpeningBalance > 0 && (
                      <span className="text-[9px] font-bold px-1 py-0.2 rounded bg-amber-500/20 text-amber-700 dark:text-amber-300 font-mono" title={`Opening Balance: ₹${selectedCustomerOpeningBalance.toFixed(2)}`}>
                        +Op.Bal
                      </span>
                    )}
                  </div>
                  <div className="text-xs sm:text-sm font-black font-mono text-slate-900 dark:text-white mt-0.5 truncate">
                    ₹{selectedCustomerTotalClaim.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                  </div>
                  <span className="text-[9px] text-slate-500 dark:text-slate-400 block font-mono truncate">
                    Billed ₹{selectedCustomerBilledRev >= 1000 ? `${(selectedCustomerBilledRev/1000).toFixed(1)}k` : selectedCustomerBilledRev.toFixed(0)} {selectedCustomerOpeningBalance > 0 ? `+ ₹${selectedCustomerOpeningBalance >= 1000 ? `${(selectedCustomerOpeningBalance/1000).toFixed(1)}k` : selectedCustomerOpeningBalance.toFixed(0)} Op` : ''}
                  </span>
                </div>

                <div className="p-2 bg-slate-50 dark:bg-slate-950/80 border border-slate-200 dark:border-slate-700/60 rounded-lg shadow-xs">
                  <span className="text-[9px] font-bold text-slate-500 dark:text-slate-400 uppercase font-sans flex items-center gap-1">
                    <Package className="w-3 h-3 text-slate-400 shrink-0" />
                    <span>Procurement COGS</span>
                  </span>
                  <div className="text-xs sm:text-sm font-black font-mono text-slate-700 dark:text-slate-300 mt-0.5 truncate">
                    ₹{selectedCustomerCogs.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                  </div>
                  <span className="text-[9px] text-slate-500 block font-mono truncate">Wholesale Base</span>
                </div>

                <div className="p-2 bg-indigo-50/60 dark:bg-slate-950/80 border border-indigo-200 dark:border-purple-500/20 rounded-lg shadow-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-[9px] font-bold text-indigo-700 dark:text-purple-400 uppercase font-sans flex items-center gap-1">
                      <TrendingUp className="w-3 h-3 text-indigo-600 dark:text-purple-400 shrink-0" />
                      <span>Gross Profit</span>
                    </span>
                    {selectedCustomerBilledRev > 0 && (
                      <span className="text-[9px] font-bold px-1.5 py-0.2 rounded bg-indigo-100 text-indigo-800 dark:bg-purple-500/20 dark:text-purple-300 font-mono">
                        {selectedCustomerMarginPct}%
                      </span>
                    )}
                  </div>
                  <div className="text-xs sm:text-sm font-black font-mono text-indigo-700 dark:text-purple-300 mt-0.5 truncate">
                    ₹{selectedCustomerProfit.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                  </div>
                  <span className="text-[9px] text-indigo-600/80 dark:text-purple-400/80 block font-mono truncate">Margin Rate</span>
                </div>

                <div className="p-2 bg-emerald-50/60 dark:bg-slate-950/80 border border-emerald-200 dark:border-emerald-500/20 rounded-lg shadow-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-[9px] font-bold text-emerald-700 dark:text-emerald-400 uppercase font-sans flex items-center gap-1">
                      <CreditCard className="w-3 h-3 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      <span>వచ్చినవి • Received</span>
                    </span>
                    {selectedCustomerTotalClaim > 0 && (
                      <span className="text-[9px] font-bold px-1.5 py-0.2 rounded bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300 font-mono">
                        {selectedCustomerRealizationPct}%
                      </span>
                    )}
                  </div>
                  <div className="text-xs sm:text-sm font-black font-mono text-emerald-700 dark:text-emerald-400 mt-0.5 truncate">
                    ₹{selectedCustomerPaid.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                  </div>
                  <span className="text-[9px] text-emerald-600/80 dark:text-emerald-500/80 block font-mono truncate">
                    {selectedCustomerRealizationPct}% Realized
                  </span>
                </div>

                <div className={`p-2 rounded-lg shadow-xs col-span-2 sm:col-span-1 border ${
                  selectedCustomerBalance > 0.01 
                    ? 'bg-rose-50/60 dark:bg-slate-950/80 border-rose-200 dark:border-rose-500/30' 
                    : 'bg-emerald-50/60 dark:bg-slate-950/80 border-emerald-200 dark:border-emerald-500/20'
                }`}>
                  <span className={`text-[9px] font-bold uppercase font-sans flex items-center gap-1 ${
                    selectedCustomerBalance > 0.01 ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'
                  }`}>
                    {selectedCustomerBalance > 0.01 ? (
                      <>
                        <AlertTriangle className="w-3 h-3 text-rose-500 shrink-0" />
                        <span className="font-black">రావాల్సినవి • Due Balance</span>
                      </>
                    ) : (
                      <>
                        <CheckCircle2 className="w-3 h-3 text-emerald-500 shrink-0" />
                        <span className="font-bold">క్లియర్ • Settled</span>
                      </>
                    )}
                  </span>
                  <div className={`text-xs sm:text-sm font-black font-mono mt-0.5 truncate ${
                    selectedCustomerBalance > 0.01 ? 'text-rose-700 dark:text-rose-300' : 'text-emerald-700 dark:text-emerald-400'
                  }`}>
                    ₹{selectedCustomerBalance.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                  </div>
                  <span className="text-[9px] text-slate-500 block font-mono truncate">
                    Claim − Collections
                  </span>
                </div>
              </div>

              {/* Frequent SKUs Pill Strip (Desktop lg+ or Dossier tab) */}
              {Array.isArray(selectedCustomer.top_items) && selectedCustomer.top_items.length > 0 && (
                <div className={`${['invoices', 'ledger'].includes(activeInspectorTab) ? 'hidden lg:flex' : 'flex'} items-center gap-1.5 py-1.5 border-b border-slate-200 dark:border-slate-800/80 shrink-0 overflow-x-auto no-scrollbar text-xs`}>
                  <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider shrink-0 font-sans">Frequent SKUs:</span>
                  {selectedCustomer.top_items.map((sku, idx) => (
                    <span key={idx} className="text-[10px] bg-slate-100 dark:bg-slate-950 text-slate-700 dark:text-slate-300 px-2 py-0.5 rounded-full border border-slate-200 dark:border-slate-800 font-mono whitespace-nowrap shrink-0 flex items-center gap-1">
                      <Package className="w-2.5 h-2.5 text-amber-500 shrink-0" />
                      <span>{sku.replace(/MOZEROLLA/gi, 'MOZZARELLA')}</span>
                    </span>
                  ))}
                </div>
              )}

              {/* Inspector Tab Navigation Bar */}
              <div className="sticky -top-2 z-10 bg-slate-900 flex items-center gap-1.5 pt-2.5 pb-2 border-b border-slate-200 dark:border-slate-800/80 shrink-0 overflow-x-auto no-scrollbar">
                {[
                  { id: 'overview', label: '360° Dossier', icon: ShieldCheck },
                  { id: 'invoices', label: `Invoices (${customerInvoices.length})`, icon: FileText },
                  ...(isAnyCashOrWalkInAccount(selectedCustomer) ? [{ id: 'retail_buyers', label: `Retail Buyers (${walkinBuyers.length || 'DB'})`, icon: ShoppingBag }] : []),
                  { id: 'ledger', label: Array.isArray(ledgerData) ? `Ledger (${ledgerData.length})` : 'Ledger', icon: History },
                  { id: 'actions', label: 'Operations', icon: SlidersHorizontal },
                ].map(tab => {
                  const Icon = tab.icon;
                  const isActive = activeInspectorTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      onClick={() => setActiveInspectorTab(tab.id)}
                      className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap shrink-0 transition-all ${
                        isActive
                          ? 'bg-amber-500 text-slate-950 shadow-sm font-black'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800/60'
                      }`}
                    >
                      <Icon className={`w-3.5 h-3.5 ${isActive ? 'text-slate-950' : 'text-slate-400'}`} />
                      <span>{tab.label}</span>
                    </button>
                  );
                })}
              </div>

              {/* Inspector Tab Viewport (Full page scroll on mobile, internal scroll on Desktop lg+) */}
              <div className="lg:flex-1 lg:min-h-0 lg:overflow-y-auto pt-2.5 lg:pr-1 custom-scrollbar space-y-3 pb-28 lg:pb-6">
                
                {/* ─── TAB 1: 360° DOSSIER & FINANCIAL EXPOSURE ─── */}
                {activeInspectorTab === 'overview' && (
                  <div className="space-y-3">
                    {/* Financial Matrix Cards - Compact Clean Horizontal Data Bar */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 bg-slate-50 dark:bg-slate-950/70 p-2.5 rounded-xl border border-slate-200 dark:border-slate-800">
                      <div className="px-2 py-1 border-r border-slate-200 dark:border-slate-800/80 last:border-r-0">
                        <span className="text-[9px] font-bold text-slate-500 uppercase tracking-wider block">Current Balance</span>
                        <div className={`text-sm font-black font-mono mt-0.5 truncate ${
                          selectedCustomerBalance > 0.01 ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'
                        }`}>
                          ₹{selectedCustomerBalance.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                        </div>
                      </div>

                      <div className="px-2 py-1 border-r border-slate-200 dark:border-slate-800/80 last:border-r-0">
                        <span className="text-[9px] font-bold text-slate-500 uppercase tracking-wider block">Opening Ledger</span>
                        <div className="text-sm font-black font-mono text-slate-700 dark:text-slate-300 mt-0.5 truncate">
                          ₹{selectedCustomerOpeningBalance.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                        </div>
                      </div>

                      <div className="px-2 py-1 border-r border-slate-200 dark:border-slate-800/80 last:border-r-0">
                        <span className="text-[9px] font-bold text-slate-500 uppercase tracking-wider block">Credit Ceiling</span>
                        <div className="text-sm font-black font-mono text-slate-900 dark:text-white mt-0.5 truncate">
                          {parseFloat(selectedCustomer.credit_limit || 0) > 0 
                            ? `₹${parseFloat(selectedCustomer.credit_limit || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}` 
                            : '₹0.00 (COD)'}
                        </div>
                      </div>

                      <div className="px-2 py-1">
                        <span className="text-[9px] font-bold text-slate-500 uppercase tracking-wider block">Billing Standard</span>
                        <div className="text-xs font-bold text-indigo-700 dark:text-purple-300 mt-1 truncate">
                          {selectedCustomer.billing_standard || 'Cash on Delivery'}
                        </div>
                      </div>
                    </div>

                    {/* Credit Utilization Progress */}
                    {parseFloat(selectedCustomer.credit_limit || 0) > 0 && (() => {
                      const curBal = parseFloat(selectedCustomer.outstanding_balance || 0);
                      const curLim = parseFloat(selectedCustomer.credit_limit || 1);
                      const utilRate = Math.round((curBal / curLim) * 100);
                      const isBreach = curBal > curLim;
                      return (
                        <div className={`p-3 rounded-xl space-y-1.5 border ${
                          isBreach 
                            ? 'bg-rose-500/10 border-rose-500/30' 
                            : 'bg-slate-950/70 border-slate-800'
                        }`}>
                          <div className="flex items-center justify-between text-xs">
                            <span className={isBreach ? 'text-rose-400 font-bold' : 'text-slate-400 font-semibold'}>
                              {isBreach ? '🚨 Credit Limit Exceeded' : 'Credit Exposure Rate'}
                            </span>
                            <span className={`font-mono font-bold ${isBreach ? 'text-rose-400' : 'text-amber-400'}`}>
                              {utilRate}% utilized {isBreach ? `(+₹${(curBal - curLim).toFixed(2)})` : ''}
                            </span>
                          </div>
                          <div className="w-full bg-slate-900 rounded-full h-2 overflow-hidden border border-slate-800">
                            <div 
                              className={`h-full rounded-full transition-all ${isBreach ? 'bg-rose-500' : utilRate > 80 ? 'bg-amber-400' : 'bg-emerald-400'}`}
                              style={{ width: `${Math.min(utilRate, 100)}%` }}
                            />
                          </div>
                        </div>
                      );
                    })()}

                    {/* Account Profitability & Wholesale Economics Breakdown */}
                    <div className="bg-white dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 space-y-3 shadow-xs">
                      <div className="flex items-center justify-between flex-wrap gap-2">
                        <div className="flex items-center gap-1.5">
                          <TrendingUp className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                          <h4 className="text-xs font-bold text-slate-900 dark:text-white uppercase tracking-wider">
                            Account Profitability & Wholesale Economics
                          </h4>
                        </div>
                        <span className={`whitespace-nowrap shrink-0 text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                          parseFloat(selectedCustomerMarginPct) >= 10
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/20 dark:text-emerald-300 dark:border-emerald-500/30'
                            : parseFloat(selectedCustomerMarginPct) >= 5
                            ? 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-500/20 dark:text-amber-300 dark:border-amber-500/30'
                            : 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-500/20 dark:text-blue-300 dark:border-blue-500/30'
                        }`}>
                          {parseFloat(selectedCustomerMarginPct) >= 10 ? '🟢 High Margin (>10%)' : parseFloat(selectedCustomerMarginPct) >= 5 ? '🟡 Standard Wholesale' : '🔵 High Volume / Slim'}
                        </span>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                        <div className="p-2.5 bg-slate-50 dark:bg-slate-950 rounded-lg border border-slate-200 dark:border-slate-800">
                          <span className="text-[10px] text-slate-500 dark:text-slate-400 block font-medium">Total Billed Revenue</span>
                          <span className="font-mono font-bold text-slate-900 dark:text-white text-sm">
                            ₹{selectedCustomerBilledRev.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                          </span>
                          <span className="text-[9px] text-slate-400 dark:text-slate-500 block mt-0.5 font-mono">{customerInvoices.length} Invoices</span>
                        </div>

                        <div className="p-2.5 bg-slate-50 dark:bg-slate-950 rounded-lg border border-slate-200 dark:border-slate-800">
                          <span className="text-[10px] text-slate-500 dark:text-slate-400 block font-medium">Procurement Cost (COGS)</span>
                          <span className="font-mono font-bold text-slate-700 dark:text-slate-300 text-sm">
                            ₹{selectedCustomerCogs.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                          </span>
                          <span className="text-[9px] text-slate-400 dark:text-slate-500 block mt-0.5 font-mono">Wholesale Cost Base</span>
                        </div>

                        <div className="p-2.5 bg-slate-50 dark:bg-slate-950 rounded-lg border border-slate-200 dark:border-slate-800">
                          <span className="text-[10px] text-slate-500 dark:text-slate-400 block font-medium">Net Gross Profit</span>
                          <span className="font-mono font-black text-indigo-600 dark:text-purple-300 text-sm">
                            ₹{selectedCustomerProfit.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                          </span>
                          <span className="text-[9px] text-indigo-600 dark:text-purple-400 block mt-0.5 font-mono font-semibold">Margin: {selectedCustomerMarginPct}%</span>
                        </div>

                        <div className="p-2.5 bg-slate-50 dark:bg-slate-950 rounded-lg border border-slate-200 dark:border-slate-800">
                          <span className="text-[10px] text-slate-500 dark:text-slate-400 block font-medium">Avg Profit / Invoice</span>
                          <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400 text-sm">
                            ₹{customerInvoices.length > 0 ? (selectedCustomerProfit / customerInvoices.length).toFixed(2) : '0.00'}
                          </span>
                          <span className="text-[9px] text-slate-400 dark:text-slate-500 block mt-0.5 font-mono">Markup: {selectedCustomerMarkupPct}% on cost</span>
                        </div>
                      </div>

                      {/* Visual Revenue vs COGS vs Profit split bar */}
                      {selectedCustomerBilledRev > 0 && (
                        <div className="space-y-1">
                          <div className="flex items-center justify-between text-[10px] text-slate-400">
                            <span>Cost Breakdown</span>
                            <span>Procurement COGS ({(100 - parseFloat(selectedCustomerMarginPct)).toFixed(1)}%) • Gross Profit ({selectedCustomerMarginPct}%)</span>
                          </div>
                          <div className="w-full bg-slate-900 rounded-full h-2 overflow-hidden flex border border-slate-800">
                            <div 
                              className="bg-slate-600 h-full transition-all" 
                              style={{ width: `${Math.max(0, 100 - parseFloat(selectedCustomerMarginPct))}%` }} 
                              title="Procurement Cost" 
                            />
                            <div 
                              className="bg-purple-500 h-full transition-all" 
                              style={{ width: `${Math.min(100, parseFloat(selectedCustomerMarginPct))}%` }} 
                              title="Gross Profit" 
                            />
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Business Metadata & Route */}
                    <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-3.5 space-y-2.5 text-xs">
                      <h4 className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                        Registered Business Metadata & Logistics
                      </h4>
                      <div className="grid grid-cols-2 gap-2.5 text-slate-300">
                        <div>
                          <span className="text-slate-500 text-[10px] block">Billing / Tax Classification:</span>
                          <span className="font-mono font-bold">{selectedCustomer.tax_id || 'Direct Wholesale / Retail'}</span>
                        </div>
                        <div>
                          <span className="text-slate-500 text-[10px] block">Delivery Route / Territory:</span>
                          <span className="font-semibold text-white">📍 {selectedCustomer.city || 'Rayachoty'}, AP</span>
                        </div>
                        <div className="col-span-2">
                          <span className="text-slate-500 text-[10px] block">Billing & Delivery Address:</span>
                          <span className="font-medium text-slate-200">{selectedCustomer.address || selectedCustomer.address_line1 || 'Reddies Colony, Rayachoty, Annamayya District'}</span>
                        </div>
                        {selectedCustomer.notes && (
                          <div className="col-span-2 pt-1 border-t border-slate-900">
                            <span className="text-slate-500 text-[10px] block">Account Notes:</span>
                            <span className="italic text-slate-400">{selectedCustomer.notes}</span>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                )}

                {/* ─── TAB 2: COMMERCIAL INVOICES STREAM ─── */}
                {activeInspectorTab === 'invoices' && (
                  <div className="space-y-2">
                    {/* Controls & Filter Bar */}
                    <div className="flex flex-col gap-1.5 pb-1">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="relative flex-1 min-w-[170px] max-w-[280px]">
                          <Search className="w-3 h-3 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            type="text"
                            value={invoiceSearch}
                            onChange={(e) => setInvoiceSearch(e.target.value)}
                            placeholder="Filter invoices or items..."
                            className="w-full pl-7 pr-6 py-1 bg-slate-950 border border-slate-800 rounded-lg text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-amber-500 font-sans shadow-inner"
                          />
                          {invoiceSearch && (
                            <button onClick={() => setInvoiceSearch('')} className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white text-xs font-bold p-0.5">✕</button>
                          )}
                        </div>

                        {/* Sort Selector */}
                        <div className="flex items-center gap-1.5">
                          <select
                            value={invoiceSortOrder}
                            onChange={(e) => setInvoiceSortOrder(e.target.value)}
                            className="bg-slate-900 border border-slate-700/80 rounded-lg px-2 py-1 text-[10px] font-bold text-slate-200 focus:outline-none focus:border-amber-500 shadow-inner"
                            title="Sort Invoices"
                          >
                            <option value="DATE_DESC" className="bg-slate-900 text-white">Date (Newest First)</option>
                            <option value="DATE_ASC" className="bg-slate-900 text-white">Date (Oldest First)</option>
                            <option value="AMOUNT_DESC" className="bg-slate-900 text-white">Amount (High to Low)</option>
                            <option value="AMOUNT_ASC" className="bg-slate-900 text-white">Amount (Low to High)</option>
                          </select>

                          <button
                            onClick={() => onOpenInvoiceForCustomer && onOpenInvoiceForCustomer(selectedCustomer)}
                            className="px-2 py-1 bg-amber-500 hover:bg-amber-400 text-slate-950 font-black rounded-lg text-[10px] uppercase tracking-wider flex items-center gap-1 shadow-sm transition-all shrink-0"
                          >
                            <FileText className="w-3 h-3" />
                            <span>+ New</span>
                          </button>
                        </div>
                      </div>

                      {/* Status Filter Pills */}
                      <div className="flex items-center justify-between gap-2 flex-wrap text-[11px]">
                        <div className="flex items-center gap-1 overflow-x-auto pb-0.5 no-scrollbar">
                          {[
                            { id: 'ALL', label: `All (${Array.isArray(customerInvoices) ? customerInvoices.length : 0})` },
                            { id: 'UNPAID', label: 'Due / Unpaid', color: 'text-amber-400' },
                            { id: 'PAID', label: 'Paid', color: 'text-emerald-400' },
                            { id: 'OVERDUE', label: 'Overdue', color: 'text-rose-400' }
                          ].map(tab => (
                            <button
                              key={tab.id}
                              onClick={() => setInvoiceStatusFilter(tab.id)}
                              className={`px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider transition-all border ${
                                invoiceStatusFilter === tab.id
                                  ? 'bg-amber-500 text-slate-950 border-amber-400 shadow-sm'
                                  : 'bg-slate-900/80 hover:bg-slate-800 text-slate-400 border-slate-800'
                              }`}
                            >
                              <span className={invoiceStatusFilter === tab.id ? '' : tab.color}>{tab.label}</span>
                            </button>
                          ))}
                          {(invoiceSearch || invoiceStatusFilter !== 'ALL') && (
                            <button
                              onClick={() => { setInvoiceSearch(''); setInvoiceStatusFilter('ALL'); }}
                              className="px-1.5 py-0.5 text-[9px] font-bold text-slate-400 hover:text-amber-400 underline"
                            >
                              Reset
                            </button>
                          )}
                        </div>

                        <span className="text-[10px] font-mono text-slate-400">
                          {filteredCustomerInvoices.length} of {customerInvoices.length} Invoices
                        </span>
                      </div>
                    </div>

                    {invoicesLoading ? (
                      <div className="space-y-2 animate-pulse py-4">
                        <div className="h-14 bg-slate-800 rounded-xl" />
                        <div className="h-14 bg-slate-800 rounded-xl" />
                      </div>
                    ) : filteredCustomerInvoices.length === 0 ? (
                      <div className="text-center py-8 text-slate-500 text-xs space-y-2">
                        <FileText className="w-8 h-8 mx-auto text-slate-600" />
                        <p>{(invoiceSearch || invoiceStatusFilter !== 'ALL') ? 'No invoices match your search / filter.' : 'No invoices created for this outlet yet.'}</p>
                        {(invoiceSearch || invoiceStatusFilter !== 'ALL') ? (
                          <button onClick={() => { setInvoiceSearch(''); setInvoiceStatusFilter('ALL'); }} className="px-2.5 py-1 bg-slate-800 text-amber-400 rounded-lg text-xs font-bold">Clear Filter</button>
                        ) : (
                          <button
                            onClick={() => onOpenInvoiceForCustomer && onOpenInvoiceForCustomer(selectedCustomer)}
                            className="px-3 py-1.5 bg-amber-500/10 hover:bg-amber-500/20 text-amber-400 border border-amber-500/30 rounded-lg text-xs font-bold transition-all"
                          >
                            Create First Invoice
                          </button>
                        )}
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {filteredCustomerInvoices.map((inv) => (
                          <div 
                            key={inv.id}
                            className="bg-slate-950/70 border border-slate-800/80 rounded-xl p-2.5 sm:p-3 flex items-center justify-between text-xs hover:border-slate-700 transition-colors"
                          >
                            <div className="min-w-0 pr-2 flex-1">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="font-mono font-bold text-amber-400 text-xs whitespace-nowrap shrink-0">{inv.invoice_number}</span>
                                <StatusBadge status={inv.status} />
                                <span className="text-[10px] text-slate-400 font-mono whitespace-nowrap">
                                  {inv.invoice_date}{inv.due_date && inv.due_date !== inv.invoice_date ? ` • Due ${inv.due_date}` : ''}
                                </span>
                              </div>
                              {(inv.walkin_name || inv.walkin_phone || inv.notes) && (
                                <p className="text-[11px] font-semibold text-amber-300 mt-0.5 truncate">
                                  👤 {[inv.walkin_name, inv.walkin_phone, inv.walkin_address, inv.notes].filter(Boolean).join(' • ')}
                                </p>
                              )}
                              {Array.isArray(inv.items) && inv.items.length > 0 && (
                                <p className="text-[10px] text-slate-400 mt-1 truncate">
                                  📦 {inv.items.map(it => `${it.quantity}x ${it.item_description}`).join(', ')}
                                </p>
                              )}
                            </div>

                            <div className="flex items-center gap-2.5 shrink-0">
                              <div className="text-right">
                                <div className="font-mono font-bold text-slate-200 text-xs">
                                  ₹{parseFloat(inv.total_amount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                </div>
                                <span className={`text-[10px] font-mono block ${parseFloat(inv.outstanding_amount || 0) > 0 ? 'text-amber-400 font-bold' : 'text-slate-500'}`}>
                                  Due: ₹{parseFloat(inv.outstanding_amount || 0).toFixed(2)}
                                </span>
                                {hasRole(['ADMIN', 'OPERATOR']) && inv.gross_profit !== undefined && inv.gross_profit !== null && (
                                  <span 
                                    className="text-[9px] font-mono font-bold text-purple-300 bg-purple-950/70 border border-purple-500/30 px-1 py-0.5 rounded block mt-0.5"
                                    title={`Procurement COGS: ₹${parseFloat(inv.cogs || 0).toFixed(2)}`}
                                  >
                                    Profit: ₹{parseFloat(inv.gross_profit || 0).toFixed(0)} ({parseFloat(inv.gross_margin_pct || 0).toFixed(1)}%)
                                  </span>
                                )}
                              </div>

                              <div className="flex items-center gap-1">
                                <button
                                  onClick={() => handleSendInvoiceWhatsApp(inv)}
                                  className="p-1.5 bg-emerald-600/20 text-emerald-300 hover:bg-emerald-600/30 border border-emerald-500/30 rounded-lg text-[10px] font-bold flex items-center gap-1"
                                  title="Send Bill on WhatsApp"
                                >
                                  <MessageSquare className="w-3 h-3" />
                                </button>
                                <button
                                  onClick={() => handleShareInvoiceImageCard(inv)}
                                  className="p-1.5 bg-teal-600/20 text-teal-300 hover:bg-teal-600/30 border border-teal-500/30 rounded-lg text-[10px] font-bold flex items-center gap-1"
                                  title="Share Bill Image Card"
                                >
                                  <Share2 className="w-3 h-3" />
                                </button>
                                <button
                                  onClick={() => setThermalModal({ isOpen: true, invoiceId: inv.id })}
                                  className="p-1.5 bg-blue-600/20 text-blue-300 hover:bg-blue-600/30 border border-blue-500/30 rounded-lg text-[10px] font-bold flex items-center gap-1"
                                  title="Print Thermal Slip"
                                >
                                  <Printer className="w-3 h-3" />
                                  <span className="hidden sm:inline">Slip</span>
                                </button>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* ─── TAB 2B: CASH & CASH-CREDIT RETAIL BUYERS DIRECTORY (Walk-In DB Leads & Dues) ─── */}
                {activeInspectorTab === 'retail_buyers' && isAnyCashOrWalkInAccount(selectedCustomer) && (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="relative flex-1 min-w-[200px]">
                        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="text"
                          value={walkinBuyerSearch}
                          onChange={(e) => setWalkinBuyerSearch(e.target.value)}
                          placeholder="Search retail buyer name, phone, area..."
                          className="w-full pl-8 pr-3 py-1.5 bg-slate-950 border border-slate-800 rounded-lg text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-amber-500"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={handleExportWalkinBuyersCsv}
                        disabled={walkinBuyers.length === 0}
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 disabled:opacity-40 border border-emerald-500/30 text-emerald-300 text-xs font-bold"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Export Offer CSV ({walkinBuyers.length})</span>
                      </button>
                    </div>

                    {walkinBuyersLoading ? (
                      <div className="text-center py-8 text-xs text-slate-400">Loading walk-in retail buyers from DB...</div>
                    ) : walkinBuyers.length === 0 ? (
                      <div className="text-center py-8 bg-slate-950/60 border border-slate-800 rounded-xl text-xs text-slate-400">
                        No walk-in retail customer contacts recorded yet. When billing on Cash Account, enter optional Name / Phone / Area to build your retail offer list.
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {walkinBuyers
                          .filter((b) => {
                            if (!walkinBuyerSearch.trim()) return true;
                            const q = walkinBuyerSearch.toLowerCase();
                            return (
                              (b.name || '').toLowerCase().includes(q) ||
                              (b.phone || '').toLowerCase().includes(q) ||
                              (b.address || '').toLowerCase().includes(q)
                            );
                          })
                          .map((b) => (
                            <div
                              key={b.key}
                              className="p-3 bg-slate-950/70 border border-slate-800 rounded-xl flex items-center justify-between gap-3"
                            >
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="font-bold text-sm text-white truncate">{b.name}</span>
                                  {b.phone && (
                                    <span className="text-xs font-mono text-emerald-400 bg-emerald-500/10 px-1.5 py-0.5 rounded border border-emerald-500/20">
                                      {b.phone}
                                    </span>
                                  )}
                                  <span className="text-[10px] font-mono text-amber-300 bg-amber-500/10 px-1.5 py-0.5 rounded border border-amber-500/20">
                                    {b.visits} {b.visits === 1 ? 'bill' : 'bills'} • ₹{Number(b.total_spent || 0).toLocaleString('en-IN')}
                                  </span>
                                  {Number(b.credit_due || 0) > 0 && (
                                    <span className="text-[10px] font-mono font-bold text-rose-300 bg-rose-500/15 px-1.5 py-0.5 rounded border border-rose-500/35">
                                      Due ₹{Number(b.credit_due).toLocaleString('en-IN')}
                                    </span>
                                  )}
                                  {Array.isArray(b.account_modes) && b.account_modes.length > 0 && (
                                    <span className="text-[9px] font-bold uppercase px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 border border-slate-700">
                                      {b.account_modes.join(' + ')}
                                    </span>
                                  )}
                                </div>
                                <div className="text-[11px] text-slate-400 mt-0.5 truncate">
                                  {b.address ? `${b.address} • ` : ''}Last visit: {b.last_visit_date || '—'} ({b.last_invoice_number})
                                </div>
                              </div>
                              {b.phone && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    openWhatsApp(
                                      b.phone,
                                      `Namaste ${b.name !== 'Walk-in Buyer' ? b.name + ' ji' : 'ji'}! Special Retail Offer from RAIS AGENCIES (Rayachoty) ❄️🍟\nCatalogue: https://rais-agencies-rct.github.io\nOrder Desk: 9347453135`
                                    )
                                  }
                                  className="px-2.5 py-1.5 bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/30 text-emerald-300 rounded-lg text-[11px] font-bold flex items-center gap-1 shrink-0"
                                >
                                  <MessageSquare className="w-3.5 h-3.5" />
                                  <span>Offer</span>
                                </button>
                              )}
                            </div>
                          ))}
                      </div>
                    )}
                  </div>
                )}

                {/* ─── TAB 3: LIVE TRANSACTION LEDGER STREAM ─── */}
                {activeInspectorTab === 'ledger' && (
                  <div className="space-y-2">
                    {/* Search & Filter Control Bar */}
                    <div className="flex flex-col gap-1.5 pb-1">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        {/* Search input */}
                        <div className="relative flex-1 min-w-[170px] max-w-[280px]">
                          <Search className="w-3 h-3 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            type="text"
                            value={ledgerSearch}
                            onChange={(e) => setLedgerSearch(e.target.value)}
                            placeholder="Search voucher #, note, date..."
                            className="w-full pl-7 pr-6 py-1 bg-slate-950 border border-slate-800 rounded-lg text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-amber-500 font-sans shadow-inner"
                          />
                          {ledgerSearch && (
                            <button 
                              onClick={() => setLedgerSearch('')} 
                              className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white text-xs font-bold p-0.5"
                            >
                              ✕
                            </button>
                          )}
                        </div>

                        {/* Sort Direction Toggle */}
                        <div className="flex items-center gap-1.5">
                          <button
                            onClick={() => setLedgerSortOrder(prev => prev === 'DESC' ? 'ASC' : 'DESC')}
                            className={`px-2.5 py-1 rounded-lg text-[10px] font-bold uppercase tracking-wider flex items-center gap-1.5 border transition-all ${
                              ledgerSortOrder === 'DESC' 
                                ? 'bg-amber-500/20 text-amber-300 border-amber-500/40 shadow-sm' 
                                : 'bg-slate-800 hover:bg-slate-700 text-slate-300 border-slate-700'
                            }`}
                            title="Toggle Sort Direction: Newest First vs Oldest Chronological"
                          >
                            <ArrowUpDown className="w-3 h-3" />
                            <span>{ledgerSortOrder === 'DESC' ? 'Newest First ▾' : 'Oldest First ▴'}</span>
                          </button>
                        </div>
                      </div>

                      {/* Filter Type Pills & Metrics */}
                      <div className="flex items-center justify-between gap-2 flex-wrap text-[11px]">
                        <div className="flex items-center gap-1 overflow-x-auto pb-0.5 no-scrollbar">
                          {[
                            { id: 'ALL', label: `All (${Array.isArray(ledgerData) ? ledgerData.length : 0})` },
                            { id: 'INVOICE', label: 'Invoices (+)', color: 'text-rose-400' },
                            { id: 'PAYMENT', label: 'Payments (-)', color: 'text-emerald-400' },
                            { id: 'OPENING', label: 'Opening Bal', color: 'text-amber-400' }
                          ].map(tab => (
                            <button
                              key={tab.id}
                              onClick={() => setLedgerTypeFilter(tab.id)}
                              className={`px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider transition-all border ${
                                ledgerTypeFilter === tab.id
                                  ? 'bg-amber-500 text-slate-950 border-amber-400 shadow-sm'
                                  : 'bg-slate-900/80 hover:bg-slate-800 text-slate-400 border-slate-800'
                              }`}
                            >
                              <span className={ledgerTypeFilter === tab.id ? '' : tab.color}>{tab.label}</span>
                            </button>
                          ))}
                          {(ledgerSearch || ledgerTypeFilter !== 'ALL') && (
                            <button
                              onClick={() => { setLedgerSearch(''); setLedgerTypeFilter('ALL'); }}
                              className="px-1.5 py-0.5 text-[9px] font-bold text-slate-400 hover:text-amber-400 underline"
                            >
                              Reset
                            </button>
                          )}
                        </div>

                        {/* Filtered Summary Totals */}
                        <div className="flex items-center gap-2 text-[10px] font-mono text-slate-400 shrink-0">
                          <span>Debits: <strong className="text-rose-400">+₹{ledgerMetrics.debits.toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}</strong></span>
                          <span>Credits: <strong className="text-emerald-400">-₹{ledgerMetrics.credits.toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}</strong></span>
                        </div>
                      </div>
                    </div>

                    {ledgerLoading ? (
                      <div className="space-y-2 animate-pulse py-4">
                        <div className="h-10 bg-slate-800 rounded-xl" />
                        <div className="h-10 bg-slate-800 rounded-xl" />
                        <div className="h-10 bg-slate-800 rounded-xl" />
                      </div>
                    ) : !Array.isArray(ledgerData) || ledgerData.length === 0 ? (
                      <div className="text-center py-12 text-slate-500 text-xs space-y-2">
                        <History className="w-8 h-8 mx-auto text-slate-600" />
                        <p>No ledger transactions recorded for this customer yet.</p>
                      </div>
                    ) : filteredCustomerLedger.length === 0 ? (
                      <div className="text-center py-8 text-slate-500 text-xs space-y-2">
                        <Filter className="w-8 h-8 mx-auto text-slate-600" />
                        <p>No ledger transactions match your search / filter criteria.</p>
                        <button
                          onClick={() => { setLedgerSearch(''); setLedgerTypeFilter('ALL'); }}
                          className="px-2.5 py-1 bg-slate-800 text-amber-400 rounded-lg text-xs font-bold"
                        >
                          Clear Filters
                        </button>
                      </div>
                    ) : (
                      <div className="space-y-1.5">
                        {filteredCustomerLedger.map((entry, idx) => {
                          const isOpening = entry.type === 'OPENING';
                          const isInvoice = entry.type === 'INVOICE';
                          const isPayment = entry.type === 'PAYMENT';
                          const debitVal = parseFloat(entry.debit || 0);
                          const creditVal = parseFloat(entry.credit || 0);

                          return (
                            <div 
                              key={idx}
                              className={`p-2.5 rounded-xl border text-xs transition-colors flex items-center justify-between ${
                                isOpening 
                                  ? 'bg-amber-500/10 border-amber-500/30' 
                                  : 'bg-slate-950/70 border-slate-800/80 hover:border-slate-700'
                              }`}
                            >
                              <div className="min-w-0 pr-2">
                                <div className="flex items-center gap-2">
                                  <span className="font-mono font-bold text-white text-xs">
                                    {entry.reference || (isOpening ? 'OB' : 'TRX')}
                                  </span>
                                  <span className={`text-[9px] font-black uppercase px-1.5 py-0.2 rounded border ${
                                    isOpening ? 'bg-amber-500/20 text-amber-300 border-amber-500/30' :
                                    isInvoice ? 'bg-rose-500/20 text-rose-300 border-rose-500/30' :
                                    'bg-emerald-500/20 text-emerald-300 border-emerald-500/30'
                                  }`}>
                                    {isOpening ? 'OB • Opening' : isInvoice ? '🔴 బిల్లు • Billed' : '🟢 వచ్చినవి • Received'}
                                  </span>
                                </div>
                                <p className="text-[10px] text-slate-400 mt-0.5 truncate flex items-center gap-1">
                                  <span className="text-slate-300 font-semibold">{formatPaymentDateTime(entry.date, entry.created_at).fullText}</span>
                                  <span>•</span>
                                  <span>{entry.description}</span>
                                </p>
                              </div>
                              
                              <div className="text-right shrink-0">
                                <div className="font-mono font-bold text-xs">
                                  {debitVal > 0 && <span className="text-rose-400">+₹{parseFloat(debitVal || 0).toFixed(2)}</span>}
                                  {creditVal > 0 && <span className="text-emerald-400">-₹{parseFloat(creditVal || 0).toFixed(2)}</span>}
                                  {debitVal === 0 && creditVal === 0 && <span className="text-slate-500">₹0.00</span>}
                                </div>
                                <span className="text-[9px] text-amber-400 font-mono font-semibold block">
                                  Bal: ₹{parseFloat(entry.running_balance || 0).toFixed(2)}
                                </span>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {/* ─── TAB 3: OPERATIONS CONSOLE ─── */}
                {activeInspectorTab === 'actions' && (
                  <div className="space-y-3">
                    <p className="text-xs text-slate-400">
                      Primary commercial actions for <strong className="text-white">{selectedCustomer.business_name}</strong>:
                    </p>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <button
                        onClick={() => onOpenInvoiceForCustomer && onOpenInvoiceForCustomer(selectedCustomer)}
                        className="p-3 bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/30 rounded-xl flex items-center gap-2.5 text-left text-amber-400 transition-all hover:scale-[1.02]"
                      >
                        <FileText className="w-5 h-5 shrink-0" />
                        <div>
                          <div className="font-bold text-xs text-white">Create Wholesale Invoice</div>
                          <span className="text-[10px] text-slate-400">Direct cash invoice with UPI QR</span>
                        </div>
                      </button>

                      <button
                        onClick={() => onOpenOrderForCustomer && onOpenOrderForCustomer(selectedCustomer)}
                        className="p-3 bg-blue-500/10 hover:bg-blue-500/20 border border-blue-500/30 rounded-xl flex items-center gap-2.5 text-left text-blue-400 transition-all hover:scale-[1.02]"
                      >
                        <ShoppingBag className="w-5 h-5 shrink-0" />
                        <div>
                          <div className="font-bold text-xs text-white">Advance Order Booking</div>
                          <span className="text-[10px] text-slate-400">Reserve supplies for delivery route</span>
                        </div>
                      </button>

                      <button
                        onClick={() => onOpenPaymentForCustomer && onOpenPaymentForCustomer(selectedCustomer)}
                        className="p-3 bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/30 rounded-xl flex items-center gap-2.5 text-left text-emerald-400 transition-all hover:scale-[1.02]"
                      >
                        <CreditCard className="w-5 h-5 shrink-0" />
                        <div>
                          <div className="font-bold text-xs text-white">Record Cash / UPI Settlement</div>
                          <span className="text-[10px] text-slate-400">Collect UPI, cash or bank transfer</span>
                        </div>
                      </button>

                      <button
                        onClick={() => handlePrintStatement(selectedCustomer)}
                        className="p-3 bg-blue-600/10 hover:bg-blue-600/20 border border-blue-600/30 rounded-xl flex items-center gap-2.5 text-left text-blue-400 transition-all hover:scale-[1.02]"
                      >
                        <Printer className="w-5 h-5 shrink-0" />
                        <div>
                          <div className="font-bold text-xs text-white">Print / PDF Statement</div>
                          <span className="text-[10px] text-slate-400">Official statement with ledger history</span>
                        </div>
                      </button>

                      {customerInvoices.length > 0 && (
                        <button
                          onClick={() => handleSendWhatsApp(selectedCustomer)}
                          className="p-3 bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/30 rounded-xl flex items-center gap-2.5 text-left text-emerald-400 transition-all hover:scale-[1.02]"
                        >
                          <MessageSquare className="w-5 h-5 shrink-0" />
                          <div>
                            <div className="font-bold text-xs text-white">Send Latest Bill (WhatsApp)</div>
                            <span className="text-[10px] text-slate-400">Current wholesale bill & QR</span>
                          </div>
                        </button>
                      )}

                      <button
                        onClick={() => handleSendWhatsAppStatement(selectedCustomer)}
                        className="p-3 bg-emerald-600/10 hover:bg-emerald-600/20 border border-emerald-600/30 rounded-xl flex items-center gap-2.5 text-left text-emerald-400 transition-all hover:scale-[1.02]"
                      >
                        <MessageSquare className="w-5 h-5 shrink-0" />
                        <div>
                          <div className="font-bold text-xs text-white">Send Full Account Statement</div>
                          <span className="text-[10px] text-slate-400">Itemized ledger & balance summary</span>
                        </div>
                      </button>

                      {hasRole(['ADMIN', 'OPERATOR']) && (
                        <button
                          onClick={() => setDeleteConfirmModal({
                            isOpen: true,
                            customer: selectedCustomer,
                            isDeleting: false,
                            error: null
                          })}
                          className="p-3 bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 rounded-xl flex items-center gap-2.5 text-left text-rose-400 transition-all hover:scale-[1.02]"
                        >
                          <Trash2 className="w-5 h-5 shrink-0" />
                          <div>
                            <div className="font-bold text-xs text-rose-300">Delete Outlet Account</div>
                            <span className="text-[10px] text-slate-400">Permanently remove customer from system</span>
                          </div>
                        </button>
                      )}
                    </div>
                  </div>
                )}

              </div>
            </div>
          ) : (
            <div className="h-full flex items-center justify-center text-slate-500 text-xs">
              Select a customer from the master list to inspect.
            </div>
          )}
        </div>

      </div>

      {/* ─── CUSTOMER EDIT / CREATE MODAL ─── */}
      <CustomerModal
        isOpen={customerModalOpen}
        onClose={() => setCustomerModalOpen(false)}
        customerToEdit={customerToEdit}
        onCustomerSaved={(saved) => {
          setCustomerModalOpen(false);
          loadCustomers(saved?.id);
        }}
      />

      {/* ─── THERMAL RECEIPT SLIP MODAL ─── */}
      {thermalModal.isOpen && (
        <ThermalReceiptModal
          isOpen={thermalModal.isOpen}
          onClose={() => setThermalModal({ isOpen: false, invoiceId: null })}
          invoiceId={thermalModal.invoiceId}
        />
      )}

      {/* ─── DELETE CUSTOMER CONFIRMATION MODAL ─── */}
      {deleteConfirmModal.isOpen && deleteConfirmModal.customer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm animate-fadeIn">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-md w-full p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-800">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-rose-500/10 text-rose-400 border border-rose-500/20">
                  <Trash2 className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-black text-white">Delete Customer Outlet</h3>
                  <span className="text-[10px] text-slate-400 font-mono">
                    {deleteConfirmModal.customer.customer_code}
                  </span>
                </div>
              </div>
              <button
                onClick={() => setDeleteConfirmModal({ isOpen: false, customer: null, isDeleting: false, error: null })}
                className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs text-slate-300">
              <p>
                Are you sure you want to delete outlet <strong className="text-white">{deleteConfirmModal.customer.business_name}</strong>?
              </p>
              
              <div className="p-3 bg-slate-950/80 rounded-xl border border-slate-800 space-y-1.5 font-mono text-[11px]">
                <div className="flex justify-between">
                  <span className="text-slate-400">Contact:</span>
                  <span className="text-slate-200">{deleteConfirmModal.customer.contact_person || 'N/A'}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Phone:</span>
                  <span className="text-slate-200">{deleteConfirmModal.customer.phone || 'N/A'}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Outstanding Due:</span>
                  <span className={parseFloat(deleteConfirmModal.customer.outstanding_balance || 0) > 0 ? "text-amber-400 font-bold" : "text-emerald-400 font-bold"}>
                    ₹{parseFloat(deleteConfirmModal.customer.outstanding_balance || 0).toFixed(2)}
                  </span>
                </div>
              </div>

              {deleteConfirmModal.error && (
                <div className="p-3 bg-rose-500/10 border border-rose-500/30 rounded-xl text-rose-400 text-xs flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{deleteConfirmModal.error}</span>
                </div>
              )}

              <p className="text-[11px] text-slate-400 italic">
                ⚠️ Note: Customers with active balance dues or GST invoices cannot be deleted to preserve accounting compliance.
              </p>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800">
              <button
                type="button"
                onClick={() => setDeleteConfirmModal({ isOpen: false, customer: null, isDeleting: false, error: null })}
                disabled={deleteConfirmModal.isDeleting}
                className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl text-xs font-bold transition-all"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleDeleteCustomer}
                disabled={deleteConfirmModal.isDeleting}
                className="px-4 py-2 bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white rounded-xl text-xs font-bold shadow-lg shadow-rose-600/20 transition-all flex items-center gap-1.5"
              >
                {deleteConfirmModal.isDeleting ? (
                  <>
                    <span className="w-3 h-3 border-2 border-white/20 border-t-white rounded-full animate-spin" />
                    <span>Deleting...</span>
                  </>
                ) : (
                  <>
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Confirm Delete</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
};

