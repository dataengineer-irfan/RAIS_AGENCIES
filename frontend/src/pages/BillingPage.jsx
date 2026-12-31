import React, { useState, useEffect, useMemo } from 'react';
import { 
  Volume2,
  FileText, 
  PlusCircle, 
  Printer, 
  Eye, 
  CreditCard, 
  Filter, 
  CheckCircle, 
  Ban, 
  X, 
  Calendar,
  Search,
  Copy,
  Check,
  ChevronRight,
  Sparkles,
  ExternalLink,
  MessageSquare,
  DollarSign,
  ArrowLeft,
  Trash2,
  AlertTriangle,
  Pencil,
  Share2,
  ShieldCheck,
  Scale,
  Lock,
  Package,
  Users,
  User,
  RotateCcw
} from 'lucide-react';
import { billingApi, customerApi, getApiErrorMessage } from '../services/api';
import { EmptyState } from '../components/UiPolish';
import { playSoundboxChime } from '../utils/soundbox';
import { copyToClipboard, openWhatsApp, openExternalUrl } from '../utils/mobileHelpers';
import { StatusBadge } from '../components/StatusBadge';
import { useAuth } from '../context/AuthContext';
import { ThermalReceiptModal } from '../components/ThermalReceiptModal';
import { InvoiceBuilderModal } from '../components/InvoiceBuilderModal';
import { CustomerReturnModal } from '../components/CustomerReturnModal';
import { shareInvoiceOnWhatsApp, shareInvoiceImageFile } from '../utils/whatsappShare';
import { formatInvoiceDateTime } from '../utils/invoiceImageGenerator';
import { emitDataUpdated } from '../utils/eventBus';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock';

// ─── MODULE-LEVEL & PERSISTENT CACHE FOR INSTANT 0-MS INVOICE RENDERING ───
let _invoicesMemoryCache = null;

const getInitialInvoices = () => {
  if (Array.isArray(_invoicesMemoryCache) && _invoicesMemoryCache.length > 0) {
    return _invoicesMemoryCache;
  }
  try {
    const cached = localStorage.getItem('rais_invoices_cache') || sessionStorage.getItem('rais_invoices_cache');
    if (cached) {
      const parsed = JSON.parse(cached);
      if (Array.isArray(parsed) && parsed.length > 0) {
        _invoicesMemoryCache = parsed;
        return parsed;
      }
    }
  } catch (e) {}
  return [];
};

export const BillingPage = ({ onOpenInvoiceBuilder, onOpenPaymentForInvoice, onNavigate }) => {
  const { hasRole } = useAuth();
  const [invoices, setInvoices] = useState(getInitialInvoices);
  const [loading, setLoading] = useState(() => {
    const initial = getInitialInvoices();
    return initial.length === 0;
  });
  const [activeStatusFilter, setActiveStatusFilter] = useState('ALL');
  const [searchTerm, setSearchTerm] = useState('');
  const [sortBy, setSortBy] = useState('DATE_DESC'); // DATE_DESC, DATE_ASC, AMOUNT_DESC, AMOUNT_ASC, DUE_DESC, INV_DESC
  const [dateFilter, setDateFilter] = useState('ALL'); // 'ALL', 'TODAY', 'YESTERDAY', '7D', 'MONTH', 'CUSTOM'
  const [customDate, setCustomDate] = useState('');
  const [selectedCustomerId, setSelectedCustomerId] = useState('ALL');
  const [customersList, setCustomersList] = useState([]);
  const [returnModalOpen, setReturnModalOpen] = useState(false);
  
  // Master-Detail State (Pre-seeded at Frame 0 from persistent cache)
  const [selectedInvoiceId, setSelectedInvoiceId] = useState(() => {
    const initial = getInitialInvoices();
    return initial.length > 0 ? initial[0].id : null;
  });
  const [selectedInvoiceDetails, setSelectedInvoiceDetails] = useState(() => {
    const initial = getInitialInvoices();
    return initial.length > 0 ? initial[0] : null;
  });
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [activeInspectorTab, setActiveInspectorTab] = useState('items'); // items, payment, print
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedCardInvoiceId, setCopiedCardInvoiceId] = useState(null);
  const [mobileView, setMobileView] = useState('list'); // 'list' | 'detail'

  // Modals
  const [thermalModalOpen, setThermalModalOpen] = useState(false);
  const [statusModalOpen, setStatusModalOpen] = useState(false);
  const [statusToSet, setStatusToSet] = useState('CANCELLED');
  const [statusReason, setStatusReason] = useState('');

  // Delete Invoice State
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [invoiceToDelete, setInvoiceToDelete] = useState(null);
  const [isDeletingInvoice, setIsDeletingInvoice] = useState(false);
  const [notification, setNotification] = useState(null);

  // Edit Bill State
  const [editInvoiceModalOpen, setEditInvoiceModalOpen] = useState(false);
  const [invoiceToEdit, setInvoiceToEdit] = useState(null);

  // Lock body scroll on touch devices when modals are open
  const anyModalOpen = thermalModalOpen || statusModalOpen || deleteModalOpen || editInvoiceModalOpen;
  useBodyScrollLock(anyModalOpen);

  useEffect(() => {
    loadInvoices();
    if (customerApi && typeof customerApi.list === 'function') {
      customerApi.list({ limit: 100 }).then(data => {
        const list = Array.isArray(data) ? data : (data?.items || data?.data || []);
        setCustomersList(Array.isArray(list) ? list : []);
      }).catch(err => console.error('Failed to load customers for filter', err));
    }
  }, []);

  // Customer-scoped invoice fetcher: when a customer is selected, fetch their entire billing history from DB
  useEffect(() => {
    if (selectedCustomerId && selectedCustomerId !== 'ALL') {
      billingApi.listInvoices({ customer_id: selectedCustomerId, limit: 100 }).then(data => {
        const custInvoices = Array.isArray(data) ? data : (data?.items || data?.data || []);
        if (custInvoices.length > 0) {
          setInvoices(prev => {
            const map = new Map();
            prev.forEach(inv => {
              if (inv && inv.id) map.set(inv.id, inv);
            });
            custInvoices.forEach(inv => {
              if (inv && inv.id) map.set(inv.id, inv);
            });
            return Array.from(map.values()).sort((a, b) => new Date(b.invoice_date || b.created_at || 0) - new Date(a.invoice_date || a.created_at || 0));
          });
        }
      }).catch(err => console.error('Failed to load customer scoped invoices', err));
    }
  }, [selectedCustomerId]);

  const loadInvoices = async (selectId = null) => {
    // Only show full loading skeleton if we have zero invoices in memory/cache
    if (invoices.length === 0 && !getInitialInvoices().length) {
      setLoading(true);
    }
    try {
      const data = await billingApi.listInvoices({ limit: 100 });
      const items = Array.isArray(data) ? data : (data?.items || data?.data || []);
      setInvoices(items);
      _invoicesMemoryCache = items;
      try {
        localStorage.setItem('rais_invoices_cache', JSON.stringify(items));
        sessionStorage.setItem('rais_invoices_cache', JSON.stringify(items));
      } catch (e) {}
      if (items.length > 0) {
        const initialId = selectId || selectedInvoiceId || items[0].id;
        setSelectedInvoiceId(initialId);
        const match = items.find(i => i.id === initialId) || items[0];
        setSelectedInvoiceDetails(match);
        loadInvoiceDetails(match.id, true);
      } else {
        setSelectedInvoiceId(null);
        setSelectedInvoiceDetails(null);
      }
    } catch (err) {
      console.error('Failed to load invoices', err);
    } finally {
      setLoading(false);
    }
  };

  const loadInvoiceDetails = async (invoiceId, isBackground = false) => {
    if (!isBackground) {
      setDetailsLoading(true);
    }
    try {
      const details = await billingApi.getInvoice(invoiceId);
      setSelectedInvoiceDetails(details);
    } catch (err) {
      console.error('Failed to load invoice details:', err);
    } finally {
      if (!isBackground) {
        setDetailsLoading(false);
      }
    }
  };

  const handleSelectInvoice = (inv) => {
    setSelectedInvoiceId(inv.id);
    setSelectedInvoiceDetails(inv);
    setMobileView('detail');
    loadInvoiceDetails(inv.id, true);
  };

  const handleIssueDraft = async (invoiceId) => {
    try {
      await billingApi.issueInvoice(invoiceId);
      await loadInvoices(invoiceId);
    } catch (err) {
      alert(getApiErrorMessage(err, 'Failed to issue invoice'));
    }
  };

  const handleStatusSubmit = async (e) => {
    e.preventDefault();
    if (!selectedInvoiceId) return;
    try {
      await billingApi.updateStatus(selectedInvoiceId, statusToSet, statusReason);
      emitDataUpdated('invoice-status-change', { id: selectedInvoiceId, status: statusToSet });
      setStatusModalOpen(false);
      setStatusReason('');
      await loadInvoices(selectedInvoiceId);
    } catch (err) {
      alert(getApiErrorMessage(err, 'Status change failed'));
    }
  };

  const handleCopyCode = async (code) => {
    await copyToClipboard(code);
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 2000);
  };

  // Helper to extract customer's recent purchases from in-memory invoices cache (last 7 days, 0 network egress)
  const getCustomerRecentPurchases = (targetCustId, currentInvId) => {
    if (!targetCustId || !Array.isArray(invoices)) return [];
    const cutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
    const recent = [];
    invoices.forEach(inv => {
      if (inv && inv.customer_id === targetCustId && inv.id !== currentInvId) {
        const invDate = inv.invoice_date || inv.created_at;
        if (invDate && String(invDate).substring(0, 10) >= cutoff) {
          (inv.items || []).forEach(item => {
            recent.push(item);
          });
        }
      }
    });
    return recent;
  };

  const handleSendWhatsAppInvoice = async (inv) => {
    if (!inv) return;
    let fullInvoice = inv;
    try {
      const freshInv = await billingApi.getInvoice(inv.id);
      if (freshInv) fullInvoice = freshInv;
    } catch (e) {
      console.warn('Could not fetch fresh invoice details, sharing available data:', e);
    }
    const balanceToUse = fullInvoice.customer_outstanding_balance ?? fullInvoice.closing_balance ?? null;
    const recentPurchases = getCustomerRecentPurchases(fullInvoice.customer_id, fullInvoice.id);
    await shareInvoiceOnWhatsApp({
      invoice: fullInvoice,
      customer: {
        business_name: fullInvoice.customer_name,
        contact_person: fullInvoice.customer_contact,
        phone: fullInvoice.customer_phone,
        address: fullInvoice.customer_address,
        customer_code: fullInvoice.customer_code,
        outstanding_balance: balanceToUse
      },
      items: fullInvoice.items || [],
      recentPurchases
    });
  };

  const handleShareInvoiceImage = async (inv) => {
    if (!inv) return;
    let fullInvoice = inv;
    try {
      const freshInv = await billingApi.getInvoice(inv.id);
      if (freshInv) fullInvoice = freshInv;
    } catch (e) {
      console.warn('Could not fetch fresh invoice details, sharing available data:', e);
    }
    const balanceToUse = fullInvoice.customer_outstanding_balance ?? fullInvoice.closing_balance ?? null;
    const recentPurchases = getCustomerRecentPurchases(fullInvoice.customer_id, fullInvoice.id);
    await shareInvoiceImageFile({
      invoice: fullInvoice,
      customer: {
        business_name: fullInvoice.customer_name,
        contact_person: fullInvoice.customer_contact,
        phone: fullInvoice.customer_phone,
        address: fullInvoice.customer_address,
        customer_code: fullInvoice.customer_code,
        outstanding_balance: balanceToUse
      },
      items: fullInvoice.items || [],
      recentPurchases
    });
  };

  const handleDeleteInvoice = async (inv) => {
    if (!inv) return;
    setIsDeletingInvoice(true);
    try {
      await billingApi.deleteInvoice(inv.id);
      emitDataUpdated('invoice-deleted', { id: inv.id });
      setDeleteModalOpen(false);
      setInvoiceToDelete(null);
      setNotification({
        type: 'success',
        message: `Invoice ${inv.invoice_number} deleted successfully. Stock restored to depot inventory.`,
        actionLabel: 'View in Audit',
        actionFn: () => onNavigate && onNavigate('audit', { entity: 'Invoice', action: 'DELETE', search: inv.invoice_number })
      });
      setTimeout(() => setNotification(null), 6000);
      await loadInvoices();
    } catch (err) {
      console.error('Failed to delete invoice', err);
      setNotification({
        type: 'error',
        message: err?.response?.data?.detail || err?.response?.data?.message || err?.message || 'Failed to delete invoice.'
      });
      setTimeout(() => setNotification(null), 5000);
    } finally {
      setIsDeletingInvoice(false);
    }
  };

  // Unique Customers Derived from Database + Invoices
  const customerOptions = useMemo(() => {
    const map = new Map();

    const safeCusts = Array.isArray(customersList) ? customersList : [];
    safeCusts.forEach(c => {
      if (c && c.id) {
        map.set(c.id, {
          id: c.id,
          name: c.business_name || c.contact_person || 'Unnamed Outlet',
          code: c.customer_code || '',
          outstanding_balance: parseFloat(c.outstanding_balance || 0),
          count: 0,
          invoicesDue: 0
        });
      }
    });

    const safeInvs = Array.isArray(invoices) ? invoices : [];
    safeInvs.forEach(inv => {
      if (inv && inv.customer_id) {
        if (!map.has(inv.customer_id)) {
          map.set(inv.customer_id, {
            id: inv.customer_id,
            name: inv.customer_name || 'Unnamed Outlet',
            code: inv.customer_code || '',
            outstanding_balance: parseFloat(inv.customer_outstanding_balance || 0),
            count: 0,
            invoicesDue: 0
          });
        }
        const existing = map.get(inv.customer_id);
        if (existing) {
          existing.count += 1;
          const out = parseFloat(inv.outstanding_amount || 0);
          if (out > 0) {
            existing.invoicesDue += out;
          }
        }
      }
    });

    return Array.from(map.values()).sort((a, b) => {
      if (a.count > 0 && b.count === 0) return -1;
      if (b.count > 0 && a.count === 0) return 1;
      return String(a.name || '').localeCompare(String(b.name || ''));
    });
  }, [customersList, invoices]);

  const activeCustomer = useMemo(() => {
    if (!selectedCustomerId || selectedCustomerId === 'ALL') return null;
    return customerOptions.find(c => c.id === selectedCustomerId) || null;
  }, [customerOptions, selectedCustomerId]);

  const customerScopedInvoices = useMemo(() => {
    if (!selectedCustomerId || selectedCustomerId === 'ALL') return invoices;
    return invoices.filter(inv => inv.customer_id === selectedCustomerId);
  }, [invoices, selectedCustomerId]);

  // Micro-Metrics & Status Counts for 1-Click Filter Ribbon
  const statusCounts = useMemo(() => {
    let due = 0;
    let paid = 0;
    let partial = 0;
    let draft = 0;
    let totalBilled = 0;
    let totalDue = 0;

    for (const inv of customerScopedInvoices) {
      const tot = parseFloat(inv.total_amount || 0);
      const out = parseFloat(inv.outstanding_amount || 0);
      totalBilled += tot;
      totalDue += out;

      if (inv.status === 'PAID') {
        paid++;
      } else if (inv.status === 'PARTIALLY_PAID') {
        partial++;
        due++;
      } else if (inv.status === 'DRAFT') {
        draft++;
      } else if (inv.status === 'ISSUED' || inv.status === 'OVERDUE' || out > 0) {
        due++;
      }
    }

    return {
      total: customerScopedInvoices.length,
      due,
      paid,
      partial,
      draft,
      totalBilled,
      totalDue
    };
  }, [customerScopedInvoices]);

  const activeCustomerDue = useMemo(() => {
    if (!activeCustomer) return 0;
    const invDue = Number(statusCounts?.totalDue || 0);
    const ledgerBal = Number(activeCustomer?.outstanding_balance || 0);
    if (invDue > 0) return invDue;
    if (ledgerBal > 0) return ledgerBal;
    return 0;
  }, [activeCustomer, statusCounts]);

  const filteredInvoices = useMemo(() => {
    const term = (searchTerm || '').trim().toLowerCase();
    const list = invoices.filter(inv => {
      if (selectedCustomerId && selectedCustomerId !== 'ALL') {
        if (inv.customer_id !== selectedCustomerId) return false;
      }
      if (activeStatusFilter === 'DUE') {
        const out = parseFloat(inv.outstanding_amount || 0);
        if (out <= 0 && inv.status !== 'ISSUED' && inv.status !== 'PARTIALLY_PAID' && inv.status !== 'OVERDUE') return false;
      } else if (activeStatusFilter !== 'ALL') {
        if (inv.status !== activeStatusFilter) return false;
      }
      if (dateFilter !== 'ALL') {
        const invD = inv.invoice_date || '';
        const now = new Date();
        const toYMD = (d) => {
          const year = d.getFullYear();
          const month = String(d.getMonth() + 1).padStart(2, '0');
          const day = String(d.getDate()).padStart(2, '0');
          return `${year}-${month}-${day}`;
        };

        if (dateFilter === 'TODAY') {
          if (invD !== toYMD(now)) return false;
        } else if (dateFilter === 'YESTERDAY') {
          const y = new Date();
          y.setDate(y.getDate() - 1);
          if (invD !== toYMD(y)) return false;
        } else if (dateFilter === '7D') {
          const limit = new Date();
          limit.setDate(limit.getDate() - 7);
          if (invD < toYMD(limit)) return false;
        } else if (dateFilter === 'MONTH') {
          const mStart = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
          if (invD < mStart) return false;
        } else if (dateFilter === 'CUSTOM' && customDate) {
          if (invD !== customDate) return false;
        }
      }

      if (term) {
        const matchesHeader = (
          (inv.invoice_number || '').toLowerCase().includes(term) ||
          (inv.customer_name || '').toLowerCase().includes(term) ||
          (inv.customer_contact || '').toLowerCase().includes(term) ||
          (inv.customer_code || '').toLowerCase().includes(term) ||
          (inv.notes || '').toLowerCase().includes(term)
        );
        if (matchesHeader) return true;

        if (Array.isArray(inv.items)) {
          const matchesItems = inv.items.some(it => 
            (it.item_description || it.product_name || '').toLowerCase().includes(term)
          );
          if (matchesItems) return true;
        }

        return false;
      }
      return true;
    });

    return list.slice().sort((a, b) => {
      if (sortBy === 'AMOUNT_DESC') return (parseFloat(b.total_amount) || 0) - (parseFloat(a.total_amount) || 0);
      if (sortBy === 'AMOUNT_ASC') return (parseFloat(a.total_amount) || 0) - (parseFloat(b.total_amount) || 0);
      if (sortBy === 'DUE_DESC') return (parseFloat(b.outstanding_amount) || 0) - (parseFloat(a.outstanding_amount) || 0);
      if (sortBy === 'INV_DESC') return (b.invoice_number || '').localeCompare(a.invoice_number || '');
      if (sortBy === 'DATE_ASC') return new Date(a.invoice_date || a.created_at || 0) - new Date(b.invoice_date || b.created_at || 0);
      // Default: DATE_DESC
      return new Date(b.invoice_date || b.created_at || 0) - new Date(a.invoice_date || a.created_at || 0);
    });
  }, [invoices, activeStatusFilter, searchTerm, sortBy, dateFilter, customDate, selectedCustomerId]);

  const selectedInvoice = selectedInvoiceDetails || invoices.find(i => i.id === selectedInvoiceId);

  const selectedInvoiceTotalKg = useMemo(() => {
    if (!selectedInvoice?.items) return 0;
    return selectedInvoice.items.reduce((acc, it) => {
      const raw = `${it.packaging_unit || ''} ${it.item_description || it.product_name || ''}`.toUpperCase();
      let mult = 1.0;
      const kg = raw.match(/(\d+(?:\.\d+)?)\s*(?:KG|KGS)/);
      if (kg) mult = parseFloat(kg[1]);
      else {
        const gm = raw.match(/(\d+(?:\.\d+)?)\s*(?:GM|GMS|G)\b/);
        if (gm) mult = parseFloat(gm[1]) / 1000.0;
      }
      return acc + (Number(it.quantity) || 0) * mult;
    }, 0);
  }, [selectedInvoice]);

  useEffect(() => {
    if (filteredInvoices.length > 0) {
      const isStillPresent = selectedInvoiceId && filteredInvoices.some(i => i.id === selectedInvoiceId);
      if (!isStillPresent) {
        const next = filteredInvoices[0];
        setSelectedInvoiceId(next.id);
        setSelectedInvoiceDetails(next);
        loadInvoiceDetails(next.id, true);
      }
    }
  }, [filteredInvoices, selectedInvoiceId]);

  return (
    <div className="flex flex-col lg:h-full w-full lg:overflow-hidden gap-2 pb-24 lg:pb-0">
      
      {/* ─── DESKTOP UNIFIED COMMAND RIBBON (>= md) ─── */}
      <div className="hidden md:flex items-center gap-2 bg-slate-900/95 border border-slate-800 rounded-2xl px-3 py-1.5 shrink-0 shadow-md min-h-[46px] w-full">
        {/* Left: Icon & Title */}
        <div className="flex items-center gap-2 shrink-0">
          <div className="p-1.5 rounded-xl bg-amber-500/10 text-amber-400 border border-amber-500/20">
            <FileText className="w-4 h-4" />
          </div>
          <div className="flex items-center gap-1.5">
            <h1 className="text-sm font-black text-white whitespace-nowrap">
              Invoices Hub
            </h1>
            <span className="whitespace-nowrap shrink-0 text-[10px] font-bold px-2 py-0.5 bg-slate-800 text-amber-400 rounded-full border border-slate-700 font-mono">
              {loading && invoices.length === 0 ? 'Syncing...' : selectedCustomerId !== 'ALL' ? `${filteredInvoices.length} Bills` : `${filteredInvoices.length}/${invoices.length}`}
            </span>
          </div>
        </div>

        {/* Center: Scrollable/Flexing Filters & Search */}
        <div className="flex-1 min-w-0 flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5">
          {/* Status Filter Pills */}
          <div className="flex items-center gap-1 shrink-0">
            <button
              onClick={() => setActiveStatusFilter('ALL')}
              className={`px-2 py-1 rounded-xl text-xs font-bold transition-all whitespace-nowrap ${
                activeStatusFilter === 'ALL'
                  ? 'bg-amber-500 text-slate-950 shadow-md shadow-amber-500/20 ring-1 ring-amber-400'
                  : 'bg-slate-950 text-slate-400 hover:text-white border border-slate-800'
              }`}
            >
              All ({statusCounts.total})
            </button>
            <button
              onClick={() => setActiveStatusFilter(activeStatusFilter === 'DUE' ? 'ALL' : 'DUE')}
              className={`px-2 py-1 rounded-xl text-xs font-bold transition-all whitespace-nowrap flex items-center gap-1 ${
                activeStatusFilter === 'DUE'
                  ? 'bg-rose-500 text-white shadow-md shadow-rose-500/20 ring-1 ring-rose-400'
                  : 'bg-rose-500/10 text-rose-400 hover:bg-rose-500/20 border border-rose-500/30'
              }`}
            >
              <span>🚨 Due</span>
              <span className="font-mono text-[11px]">({statusCounts.due})</span>
            </button>
            <button
              onClick={() => setActiveStatusFilter(activeStatusFilter === 'PAID' ? 'ALL' : 'PAID')}
              className={`px-2 py-1 rounded-xl text-xs font-bold transition-all whitespace-nowrap flex items-center gap-1 ${
                activeStatusFilter === 'PAID'
                  ? 'bg-emerald-500 text-slate-950 shadow-md shadow-emerald-500/20 ring-1 ring-emerald-400'
                  : 'bg-emerald-500/10 text-emerald-400 hover:bg-emerald-500/20 border border-emerald-500/30'
              }`}
            >
              <span>🟢 Paid</span>
              <span className="font-mono text-[11px]">({statusCounts.paid})</span>
            </button>
            <button
              onClick={() => setActiveStatusFilter(activeStatusFilter === 'PARTIALLY_PAID' ? 'ALL' : 'PARTIALLY_PAID')}
              className={`px-2 py-1 rounded-xl text-xs font-bold transition-all whitespace-nowrap flex items-center gap-1 ${
                activeStatusFilter === 'PARTIALLY_PAID'
                  ? 'bg-amber-500 text-slate-950 shadow-md shadow-amber-500/20 ring-1 ring-amber-400'
                  : 'bg-amber-500/10 text-amber-400 hover:bg-amber-500/20 border border-amber-500/30'
              }`}
            >
              <span>Partial</span>
              <span className="font-mono text-[11px]">({statusCounts.partial})</span>
            </button>
            <button
              onClick={() => setActiveStatusFilter(activeStatusFilter === 'DRAFT' ? 'ALL' : 'DRAFT')}
              className={`px-2 py-1 rounded-xl text-xs font-bold transition-all whitespace-nowrap ${
                activeStatusFilter === 'DRAFT'
                  ? 'bg-slate-700 text-white shadow-sm ring-1 ring-slate-600'
                  : 'bg-slate-950 text-slate-400 hover:text-white border border-slate-800'
              }`}
            >
              Draft ({statusCounts.draft})
            </button>
          </div>

          {/* Omni-Search Input */}
          <div className="relative min-w-[120px] max-w-[180px] flex-1 shrink-0">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search bill #..."
              className="w-full pl-8 pr-7 py-1.5 bg-slate-950 border border-slate-800 rounded-xl text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-amber-500 transition-colors"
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

          {/* Customer Filter Dropdown with Due badge in options */}
          <div className="relative flex items-center shrink-0 max-w-[190px]">
            <Users className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 pointer-events-none" />
            <select
              value={selectedCustomerId}
              onChange={(e) => setSelectedCustomerId(e.target.value)}
              className={`pl-7 pr-6 py-1.5 bg-slate-950 border rounded-xl text-xs font-medium cursor-pointer transition-colors max-w-[190px] truncate focus:outline-none ${
                selectedCustomerId !== 'ALL'
                  ? 'border-amber-500 text-amber-300 bg-amber-500/10 font-bold ring-1 ring-amber-500/40'
                  : 'border-slate-800 text-slate-300 hover:border-slate-700'
              }`}
              title="Filter by Customer Outlet"
            >
              <option value="ALL">👥 All Customers ({customerOptions.length})</option>
              {customerOptions.map(c => {
                const due = (c.invoicesDue > 0) ? c.invoicesDue : (c.outstanding_balance || 0);
                const dueTag = due > 0 ? ` • ₹${Math.round(due).toLocaleString('en-IN')} Due` : '';
                const billsTag = c.count > 0 ? ` (${c.count} bills)` : '';
                return (
                  <option key={c.id} value={c.id}>
                    {c.name} {c.code ? `(${c.code})` : ''}{dueTag}{billsTag}
                  </option>
                );
              })}
            </select>
            {selectedCustomerId !== 'ALL' && (
              <button
                onClick={() => setSelectedCustomerId('ALL')}
                className="absolute right-2 text-amber-400 hover:text-white text-xs font-bold p-0.5"
                title="Reset to All Customers"
              >
                ✕
              </button>
            )}
          </div>

          {/* Sort Selector */}
          <div className="flex items-center shrink-0">
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value)}
              className="bg-slate-950 border border-slate-800 text-slate-300 rounded-xl px-2 py-1.5 text-xs focus:outline-none focus:border-amber-500 font-mono font-medium cursor-pointer"
              title="Sort Invoices Order"
            >
              <option value="DATE_DESC">📅 Newest</option>
              <option value="DATE_ASC">📅 Oldest</option>
              <option value="AMOUNT_DESC">💰 Amount (High → Low)</option>
              <option value="AMOUNT_ASC">💰 Amount (Low → High)</option>
              <option value="DUE_DESC">🚨 Due (High → Low)</option>
              <option value="INV_DESC"># Invoice Number</option>
            </select>
          </div>
        </div>

        {/* Right: Actions, Live Ticker & + Invoice CTA (Pinned & NEVER Clipped) */}
        <div className="flex items-center gap-1.5 shrink-0 ml-auto pl-1">
          {/* Live Financial Micro-Ticker */}
          <div className="hidden 2xl:flex items-center gap-2 px-2.5 py-1 bg-slate-950/80 border border-slate-800 rounded-xl font-mono text-[11px] shrink-0">
            <span className="text-slate-400">Billed: <strong className="text-white">₹{statusCounts.totalBilled.toLocaleString('en-IN', { maximumFractionDigits: 0 })}</strong></span>
            <span className="text-slate-700">|</span>
            <span className="text-amber-400">Due: <strong className="font-bold">₹{statusCounts.totalDue.toLocaleString('en-IN', { maximumFractionDigits: 0 })}</strong></span>
          </div>

          {/* Deleted Invoices Audit Shortcut */}
          {onNavigate && (
            <button
              onClick={() => onNavigate('audit', { entity: 'Invoice', action: 'DELETE' })}
              className="hidden xl:flex items-center gap-1.5 px-2.5 py-1.5 bg-slate-950 hover:bg-slate-800 text-slate-400 hover:text-amber-400 border border-slate-800 hover:border-amber-500/30 rounded-xl text-xs font-bold transition shadow-sm shrink-0"
              title="Inspect audit records for deleted and cancelled invoices"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-amber-500" />
              <span className="hidden 2xl:inline">Deleted Audit</span>
            </button>
          )}

          {/* Right: Return + Invoice CTAs */}
          {hasRole(['ADMIN', 'OPERATOR']) && (
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                onClick={() => setReturnModalOpen(true)}
                className="flex items-center gap-1 px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-amber-400 border border-slate-700 font-bold rounded-xl text-xs transition shrink-0 whitespace-nowrap"
                title="Record Customer Return / Credit Note"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Return</span>
              </button>
              <button
                onClick={onOpenInvoiceBuilder}
                className="flex items-center gap-1.5 px-3.5 py-1.5 bg-amber-500 hover:bg-amber-400 text-slate-950 font-black rounded-xl text-xs uppercase tracking-wider shadow-md shadow-amber-500/20 transition-all hover:scale-105 shrink-0 whitespace-nowrap"
              >
                <PlusCircle className="w-3.5 h-3.5" />
                <span>+ Invoice</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* ─── MOBILE COMPACT SEARCH & ACTION BAR (< md) ─── */}
      <div className="md:hidden flex flex-col gap-2 bg-slate-900 border border-slate-800 rounded-xl p-2.5 shrink-0 shadow-sm">
        <div className="flex items-center gap-2">
          <div className="relative flex-1 min-w-0">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder={invoices.length > 0 ? `Search ${invoices.length} invoices, items...` : "Search invoices..."}
              className="w-full pl-8 pr-7 py-1.5 bg-slate-950 border border-slate-800 rounded-lg text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-amber-500"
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

          {/* Mobile Customer Filter */}
          <div className="relative shrink-0">
            <select
              value={selectedCustomerId}
              onChange={(e) => setSelectedCustomerId(e.target.value)}
              className={`py-1.5 px-2 bg-slate-950 border rounded-lg text-xs font-bold cursor-pointer max-w-[130px] truncate focus:outline-none ${
                selectedCustomerId !== 'ALL'
                  ? 'border-amber-500 text-amber-300 bg-amber-500/10'
                  : 'border-slate-800 text-slate-400'
              }`}
            >
              <option value="ALL">👥 All Outlets</option>
              {customerOptions.map(c => {
                const due = (c.invoicesDue > 0) ? c.invoicesDue : (c.outstanding_balance || 0);
                const dueTag = due > 0 ? ` • ₹${Math.round(due).toLocaleString('en-IN')}` : '';
                return (
                  <option key={c.id} value={c.id}>
                    {c.name}{dueTag}
                  </option>
                );
              })}
            </select>
          </div>

          {hasRole(['ADMIN', 'OPERATOR']) && (
            <div className="flex items-center gap-1 shrink-0">
              <button
                onClick={() => setReturnModalOpen(true)}
                className="p-1.5 bg-slate-950 border border-slate-800 text-amber-400 rounded-lg text-xs shrink-0"
                title="Customer Return / Credit Note"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={onOpenInvoiceBuilder}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-amber-500 hover:bg-amber-400 text-slate-950 font-black rounded-lg text-xs shrink-0 shadow-sm active:scale-95 transition"
                title="Create Wholesale Bill"
              >
                <PlusCircle className="w-3.5 h-3.5" />
                <span>+ Bill</span>
              </button>
            </div>
          )}
        </div>

        {/* Mobile 1-Click Status & Financial Strip */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5 px-0.5 pr-4 text-[11px] font-mono scroll-smooth">
          <button
            onClick={() => setActiveStatusFilter('ALL')}
            className={`px-2.5 py-1 rounded-lg whitespace-nowrap font-bold shrink-0 transition-all ${
              activeStatusFilter === 'ALL'
                ? 'bg-amber-500 text-slate-950 shadow-sm'
                : 'bg-slate-950 text-slate-400 border border-slate-800'
            }`}
          >
            All ({statusCounts.total})
          </button>
          <button
            onClick={() => setActiveStatusFilter(activeStatusFilter === 'DUE' ? 'ALL' : 'DUE')}
            className={`px-2.5 py-1 rounded-lg whitespace-nowrap font-bold shrink-0 transition-all ${
              activeStatusFilter === 'DUE'
                ? 'bg-rose-500 text-white shadow-sm'
                : 'bg-rose-500/10 text-rose-400 border border-rose-500/30'
            }`}
          >
            🚨 Due ({statusCounts.due})
          </button>
          <button
            onClick={() => setActiveStatusFilter(activeStatusFilter === 'PAID' ? 'ALL' : 'PAID')}
            className={`px-2.5 py-1 rounded-lg whitespace-nowrap font-bold shrink-0 transition-all ${
              activeStatusFilter === 'PAID'
                ? 'bg-emerald-500 text-slate-950 shadow-sm'
                : 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/30'
            }`}
          >
            🟢 Paid ({statusCounts.paid})
          </button>
          <span className="text-slate-700 mx-0.5 shrink-0">|</span>
          <span className="text-amber-400 font-bold whitespace-nowrap px-1.5 py-0.5 shrink-0 bg-slate-950 rounded-lg border border-slate-800">
            Due: ₹{statusCounts.totalDue.toLocaleString('en-IN', { maximumFractionDigits: 0 })}
          </span>
          {onNavigate && (
            <button
              onClick={() => onNavigate('audit', { entity: 'Invoice', action: 'DELETE' })}
              className="px-2 py-1 rounded-lg whitespace-nowrap font-bold shrink-0 transition-all bg-slate-950 text-rose-400 hover:text-rose-300 border border-slate-800 flex items-center gap-1"
              title="Deleted Invoices Audit"
            >
              <ShieldCheck className="w-3 h-3 text-rose-400" />
              <span>Deleted Log</span>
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
          <FileText className="w-3.5 h-3.5" />
          <span>{loading && invoices.length === 0 ? 'Invoices' : invoices.length > 0 ? `Invoices (${filteredInvoices.length})` : 'Invoices'}</span>
        </button>
        <button
          onClick={() => setMobileView('detail')}
          disabled={!selectedInvoice}
          className={`flex-1 py-1.5 px-3 rounded-lg text-xs font-bold transition-all flex items-center justify-center gap-1.5 ${
            mobileView === 'detail'
              ? 'bg-amber-500 text-slate-950 shadow-md shadow-amber-500/20'
              : 'text-slate-400 hover:text-white disabled:opacity-40'
          }`}
        >
          <Eye className="w-3.5 h-3.5" />
          <span>Invoice Details</span>
        </button>
      </div>

      {/* ─── MASTER-DETAIL SPLIT-PANE CONTAINER ─── */}
      <div className="lg:flex-1 lg:min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-3 lg:overflow-hidden">
        
        {/* ─── LEFT MASTER PANE (Invoices List) ─── */}
        <div className={`${mobileView === 'detail' ? 'hidden lg:flex' : 'flex'} lg:col-span-5 bg-slate-900 rounded-2xl border border-slate-800 p-3 shadow-lg flex-col lg:h-full lg:overflow-hidden`}>
          <div className="pb-2 mb-2 border-b border-slate-800/80 shrink-0 space-y-1.5">
            <div className="flex items-center justify-between text-[10px] font-bold text-slate-400 uppercase tracking-wider">
              <span>{loading && invoices.length === 0 ? 'Wholesale Bills' : invoices.length > 0 ? `Wholesale Bills (${filteredInvoices.length})` : 'Wholesale Bills'}</span>
              <span>Total / Due</span>
            </div>
            {selectedCustomerId !== 'ALL' && activeCustomer && (
              <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 bg-amber-500/10 border border-amber-500/30 rounded-xl text-xs text-amber-300 shadow-sm animate-fadeIn">
                <div className="flex items-center gap-2 min-w-0 flex-wrap">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="text-[10px] uppercase tracking-wider font-black text-amber-400">Customer:</span>
                    <strong className="truncate text-white font-bold">{activeCustomer.name}</strong>
                    {activeCustomer.code && (
                      <span className="text-[10px] font-mono text-amber-400 font-bold">({activeCustomer.code})</span>
                    )}
                  </div>
                  {/* Total Due Amount Badge prominently beside customer */}
                  <div className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg text-xs font-mono font-black shrink-0 shadow-xs ${
                    activeCustomerDue > 0
                      ? 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
                      : 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                  }`}>
                    <span className="text-[9px] uppercase tracking-wider font-sans font-extrabold opacity-85">
                      {activeCustomerDue > 0 ? 'Total Due:' : 'Status:'}
                    </span>
                    <span>
                      {activeCustomerDue > 0
                        ? `₹${activeCustomerDue.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                        : 'Paid in Full (₹0 Due)'}
                    </span>
                  </div>
                </div>
                <button
                  onClick={() => setSelectedCustomerId('ALL')}
                  className="text-[10px] font-bold text-amber-400 hover:text-white bg-amber-500/20 hover:bg-amber-500/30 px-2 py-0.5 rounded-lg transition-colors shrink-0 ml-auto"
                  title="Clear customer filter"
                >
                  ✕ Show All
                </button>
              </div>
            )}
            <div className="flex items-center gap-1 overflow-x-auto no-scrollbar text-[11px] font-bold">
              {[
                { id: 'ALL', label: 'All' },
                { id: 'TODAY', label: 'Today' },
                { id: 'YESTERDAY', label: 'Yesterday' },
                { id: '7D', label: '7 Days' },
                { id: 'MONTH', label: 'This Month' }
              ].map(d => (
                <button
                  key={d.id}
                  onClick={() => { setDateFilter(d.id); if (d.id !== 'CUSTOM') setCustomDate(''); }}
                  className={`px-2 py-0.5 rounded-lg whitespace-nowrap transition-all ${
                    dateFilter === d.id
                      ? 'bg-amber-500 text-slate-950 shadow-sm font-black'
                      : 'bg-slate-950 text-slate-400 hover:text-white border border-slate-800'
                  }`}
                >
                  {d.label}
                </button>
              ))}
              <input
                type="date"
                value={customDate}
                onChange={(e) => {
                  setCustomDate(e.target.value);
                  if (e.target.value) setDateFilter('CUSTOM');
                }}
                className={`px-1.5 py-0.5 rounded-lg text-[10px] font-mono border transition-all cursor-pointer ${
                  dateFilter === 'CUSTOM'
                    ? 'bg-amber-500 text-slate-950 font-bold border-amber-400'
                    : 'bg-slate-950 text-slate-400 border-slate-800 hover:text-white'
                }`}
                title="Pick custom date"
              />
            </div>
          </div>

          {/* Master Scrollable List */}
          <div className="lg:flex-1 lg:min-h-0 lg:overflow-y-auto space-y-1.5 lg:pr-1 pb-24 lg:pb-2">
            {loading ? (
              <div className="space-y-2 animate-pulse">
                {[1, 2, 3, 4, 5].map(i => (
                  <div key={i} className="h-16 bg-slate-800/50 rounded-xl" />
                ))}
              </div>
            ) : filteredInvoices.length === 0 ? (
              <EmptyState
                icon={FileText}
                title="No matching invoices"
                subtitle="Try changing the search text, date filter, or payment status."
              />
            ) : (
              (filteredInvoices || []).map(inv => {
                const isSelected = inv?.id === selectedInvoiceId;
                const total = parseFloat(inv?.total_amount || 0);
                const outstanding = parseFloat(inv?.outstanding_amount || 0);
                const isCopied = copiedCardInvoiceId === inv?.id;

                // Item description preview (e.g. "French Fries 6mm + 2 more")
                const itemsList = Array.isArray(inv?.items) ? inv.items : [];
                const firstItemName = itemsList.length > 0 ? (itemsList[0].item_description || itemsList[0].product_name) : null;
                const remainingItemsCount = itemsList.length > 1 ? itemsList.length - 1 : 0;

                return (
                  <div
                    key={inv?.id}
                    onClick={() => handleSelectInvoice(inv)}
                    className={`p-2.5 rounded-xl border transition-all cursor-pointer flex items-center justify-between text-xs group ${
                      isSelected
                        ? 'bg-amber-50/40 dark:bg-amber-500/10 border-slate-300 dark:border-amber-500/50 border-l-4 !border-l-amber-500 shadow-sm dark:shadow-md dark:shadow-amber-500/10'
                        : 'bg-white dark:bg-slate-950/60 border-slate-200 dark:border-slate-800/80 hover:bg-slate-50 dark:hover:bg-slate-850 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    <div className="overflow-hidden pr-2 flex-1 min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-mono font-bold text-xs text-amber-400 flex items-center gap-1">
                          {inv?.invoice_number || 'INV'}
                          <button
                            type="button"
                            onClick={async (e) => {
                              e.stopPropagation();
                              await copyToClipboard(inv?.invoice_number || '');
                              setCopiedCardInvoiceId(inv?.id);
                              setTimeout(() => setCopiedCardInvoiceId(null), 1500);
                            }}
                            className="text-slate-500 hover:text-amber-300 p-0.5 rounded transition"
                            title="Copy Invoice #"
                          >
                            {isCopied ? <Check className="w-2.5 h-2.5 text-emerald-400" /> : <Copy className="w-2.5 h-2.5 opacity-60 group-hover:opacity-100" />}
                          </button>
                        </span>
                        <StatusBadge status={inv?.status} />
                        {(inv?.status === 'PAID' || parseFloat(inv?.paid_amount || 0) > 0) && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              const amt = parseFloat(inv.paid_amount || 0) > 0 ? parseFloat(inv.paid_amount) : parseFloat(inv.total_amount || 0);
                              playSoundboxChime(amt, {
                                method: inv.payment_terms || 'UPI',
                                customerName: inv.customer_name || ''
                              });
                            }}
                            className="p-1 rounded-md text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10 transition active:scale-95"
                            title="Play Counter Soundbox Chime"
                          >
                            <Volume2 className="w-3 h-3" />
                          </button>
                        )}
                      </div>

                      <h4 className="font-bold text-slate-900 dark:text-white text-xs truncate mt-0.5">
                        {inv?.customer_name || 'Customer'}
                        {inv?.customer_contact && inv.customer_contact.toLowerCase() !== (inv.customer_name || '').toLowerCase() && (
                          <span className="text-amber-700 dark:text-amber-300 font-semibold ml-1">({inv.customer_contact})</span>
                        )}
                      </h4>

                      {inv?.notes && (
                        <p className="text-[11px] font-semibold text-amber-700 dark:text-amber-300 truncate mt-0.5">
                          👤 {inv.notes}
                        </p>
                      )}

                      {/* Items Preview Chip */}
                      {firstItemName ? (
                        <p className="text-[11px] text-amber-700 dark:text-amber-200/80 mt-0.5 flex items-center gap-1 font-mono min-w-0">
                          <Package className="w-2.5 h-2.5 text-amber-500 shrink-0 inline" />
                          <span className="truncate flex-1 min-w-0">{firstItemName}</span>
                          {remainingItemsCount > 0 && (
                            <span className="text-[10px] text-slate-500 dark:text-slate-400 font-sans shrink-0 whitespace-nowrap">+{remainingItemsCount} more</span>
                          )}
                        </p>
                      ) : (
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                          {formatInvoiceDateTime(inv?.invoice_date, inv?.created_at).fullText} • {inv?.items_count || 0} line items
                        </p>
                      )}
                    </div>

                    <div className="text-right shrink-0 flex items-center gap-2">
                      <div>
                        <div className="font-mono font-bold text-xs text-slate-900 dark:text-white">
                          ₹{parseFloat(total || 0).toFixed(2)}
                        </div>
                        <span className={`text-[11px] font-mono block ${outstanding > 0 ? 'text-rose-600 dark:text-rose-400 font-black' : 'text-slate-500 dark:text-slate-400'}`}>
                          Due: ₹{parseFloat(outstanding || 0).toFixed(2)}
                        </span>
                        {hasRole(['ADMIN', 'OPERATOR']) && inv?.gross_profit !== undefined && inv?.gross_profit !== null && (
                          <span 
                            className="text-[9px] font-mono font-bold text-indigo-700 dark:text-purple-300 bg-indigo-50 dark:bg-purple-950/70 border border-indigo-200 dark:border-purple-500/30 px-1 py-0.2 rounded block mt-0.5"
                            title={`Procurement COGS: ₹${parseFloat(inv?.cogs || 0).toFixed(2)}`}
                          >
                            Profit: ₹{parseFloat(inv?.gross_profit || 0).toFixed(0)} ({parseFloat(inv?.gross_margin_pct || 0).toFixed(1)}%)
                          </span>
                        )}
                      </div>

                      {/* Quick 1-Click Thermal Print Icon */}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedInvoiceId(inv.id);
                          setSelectedInvoiceDetails(inv);
                          setThermalModalOpen(true);
                        }}
                        className="p-1 rounded-lg bg-slate-100 hover:bg-amber-100 text-slate-600 hover:text-amber-700 border border-slate-200 dark:bg-slate-800/80 dark:hover:bg-amber-500/20 dark:text-slate-400 dark:hover:text-amber-400 dark:border-slate-700/50 transition opacity-80 group-hover:opacity-100"
                        title="Print 58mm Thermal Slip"
                      >
                        <Printer className="w-3.5 h-3.5" />
                      </button>

                      <ChevronRight className={`w-3.5 h-3.5 ${isSelected ? 'text-amber-400' : 'text-slate-600'}`} />
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* ─── RIGHT DETAIL INSPECTOR ─── */}
        <div className={`${mobileView === 'list' ? 'hidden lg:flex' : 'flex'} lg:col-span-7 bg-slate-900 rounded-2xl border border-slate-800 p-3 sm:p-4 shadow-xl flex-col overflow-hidden`}>
          {/* Mobile Back Button */}
          <div className="lg:hidden pb-2 mb-2 border-b border-slate-800 flex items-center justify-between shrink-0">
            <button
              onClick={() => setMobileView('list')}
              className="flex items-center gap-1.5 text-amber-400 hover:text-amber-300 font-bold text-xs"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Back to Invoices List</span>
            </button>
            <span className="text-xs text-slate-400 font-mono">
              {loading && invoices.length === 0 ? '' : filteredInvoices.length > 0 ? `${filteredInvoices.length} Invoices` : ''}
            </span>
          </div>
          {selectedInvoice ? (
            <div className="lg:h-full flex flex-col lg:overflow-hidden">
              
              {/* Sleek Inspector Command Header */}
              <div className="flex flex-col gap-2 pb-2.5 border-b border-slate-800 shrink-0">
                {/* Top Row: Invoice #, Status, & Quick Actions Ribbon */}
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-bold text-xs text-amber-400 bg-amber-500/10 px-2 py-0.5 rounded-lg border border-amber-500/20 flex items-center gap-1.5 shadow-xs">
                      {selectedInvoice.invoice_number}
                      <button 
                        onClick={() => handleCopyCode(selectedInvoice.invoice_number)}
                        className="hover:text-white transition-colors"
                        title="Copy Invoice #"
                      >
                        {copiedCode ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                      </button>
                    </span>
                    <StatusBadge status={selectedInvoice.status} />
                  </div>

                  {/* Clean Action Buttons Ribbon */}
                  <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                    {/* Thermal Slip */}
                    <button
                      onClick={() => setThermalModalOpen(true)}
                      className="h-8 px-3 bg-blue-600 hover:bg-blue-500 text-white rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all active:scale-95 shadow-sm"
                      title="Print 58mm Thermal Slip"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      <span>Thermal Slip</span>
                    </button>

                    {/* WhatsApp Bill (Direct Customer Chat) */}
                    <button
                      onClick={() => handleSendWhatsAppInvoice(selectedInvoice)}
                      className="h-8 px-3 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all active:scale-95 shadow-sm"
                      title="Send Invoice directly to Customer on WhatsApp"
                    >
                      <MessageSquare className="w-3.5 h-3.5" />
                      <span>WhatsApp Bill</span>
                    </button>

                    {/* Share Image Card (PNG Attachment) */}
                    <button
                      onClick={() => handleShareInvoiceImage(selectedInvoice)}
                      className="h-8 px-2.5 bg-slate-100 hover:bg-slate-200 text-emerald-700 border border-slate-300 dark:bg-slate-800 dark:hover:bg-emerald-950/60 dark:text-emerald-400 dark:border-emerald-500/30 rounded-lg text-xs font-bold flex items-center gap-1 transition-all active:scale-95"
                      title="Share High-Resolution PNG Receipt Card"
                    >
                      <Share2 className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">Image Card</span>
                    </button>

                    {/* Soundbox Announce Button */}
                    {(selectedInvoice.status === 'PAID' || parseFloat(selectedInvoice.paid_amount || 0) > 0) && (
                      <button
                        type="button"
                        onClick={() => {
                          const amt = parseFloat(selectedInvoice.paid_amount || 0) > 0 ? parseFloat(selectedInvoice.paid_amount) : parseFloat(selectedInvoice.total_amount || 0);
                          playSoundboxChime(amt, {
                            method: selectedInvoice.payment_terms || 'UPI',
                            customerName: selectedInvoice.customer_name || ''
                          });
                        }}
                        className="h-8 px-2.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-300 dark:bg-emerald-500/15 dark:hover:bg-emerald-500/25 dark:text-emerald-300 dark:border-emerald-500/30 rounded-lg text-xs font-bold flex items-center gap-1 transition-all active:scale-95"
                        title="Soundbox Voice Announcement (Paytm/PhonePe style)"
                      >
                        <Volume2 className="w-3.5 h-3.5 text-emerald-500 animate-pulse" />
                        <span className="hidden sm:inline">Chime</span>
                      </button>
                    )}

                    {/* A4 PDF View */}
                    <button
                      type="button"
                      onClick={() => openExternalUrl(billingApi.getPrintHtmlUrl(selectedInvoice.id))}
                      className="h-8 px-2.5 flex items-center justify-center text-slate-700 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 border border-slate-300 dark:text-slate-300 dark:hover:text-white dark:bg-slate-800 dark:hover:bg-slate-700 dark:border-slate-700 rounded-lg text-xs font-bold transition-colors"
                      title="Printable A4 Wholesale Bill"
                    >
                      <Eye className="w-3.5 h-3.5" />
                    </button>

                    {/* Edit Bill */}
                    {parseFloat(selectedInvoice.paid_amount || 0) === 0 && hasRole(['ADMIN', 'OPERATOR']) && (
                      <button
                        onClick={() => {
                          setInvoiceToEdit(selectedInvoiceDetails || selectedInvoice);
                          setEditInvoiceModalOpen(true);
                        }}
                        className="h-8 px-2.5 bg-slate-100 hover:bg-slate-200 text-amber-700 border border-slate-300 dark:bg-amber-500/15 dark:hover:bg-amber-500/25 dark:text-amber-300 dark:border-amber-500/30 rounded-lg text-xs font-bold flex items-center gap-1 transition-all active:scale-95"
                        title="Edit Customer, Line Items, or Quantities"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        <span className="hidden sm:inline">Edit</span>
                      </button>
                    )}

                    {/* Delete Bill */}
                    {selectedInvoice.status !== 'PAID' && hasRole(['ADMIN']) && (
                      <button
                        onClick={() => {
                          setInvoiceToDelete(selectedInvoice);
                          setDeleteModalOpen(true);
                        }}
                        className="h-8 px-2.5 bg-slate-100 hover:bg-rose-50 text-rose-600 border border-slate-300 hover:border-rose-300 dark:bg-rose-500/10 dark:hover:bg-rose-500/20 dark:text-rose-400 dark:border-rose-500/30 rounded-lg text-xs font-bold transition-all active:scale-95 flex items-center justify-center"
                        title="Delete Invoice & Restore Stock"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Bottom Row: Customer Name & Meta Context */}
                <div className="flex items-center justify-between gap-2 flex-wrap pt-0.5">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <h2 className="text-sm sm:text-base font-black text-slate-900 dark:text-white leading-tight">
                        {selectedInvoice.customer_name}
                        {selectedInvoice.customer_contact && selectedInvoice.customer_contact.toLowerCase() !== (selectedInvoice.customer_name || '').toLowerCase() && (
                          <span className="text-amber-700 dark:text-amber-300 font-bold ml-1.5">({selectedInvoice.customer_contact})</span>
                        )}
                      </h2>
                      {selectedInvoice.customer_id && selectedCustomerId !== selectedInvoice.customer_id && (
                        <button
                          onClick={() => setSelectedCustomerId(selectedInvoice.customer_id)}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] font-bold bg-amber-500/10 hover:bg-amber-500/20 text-amber-400 border border-amber-500/30 transition-all cursor-pointer shadow-xs active:scale-95"
                          title={`Filter all invoices for ${selectedInvoice.customer_name || 'this customer'}`}
                        >
                          <Filter className="w-2.5 h-2.5" />
                          <span>Filter Customer</span>
                        </button>
                      )}
                    </div>
                    <div className="flex items-center gap-2 text-[11px] text-slate-600 dark:text-slate-400 mt-0.5 flex-wrap">
                      <span>Billed: {formatInvoiceDateTime(selectedInvoice.invoice_date, selectedInvoice.created_at).fullText}</span>
                      {selectedInvoice.due_date && (
                        <>
                          <span className="text-slate-600">•</span>
                          <span className="text-amber-700 dark:text-amber-400 font-mono font-bold">
                            Due Date: {new Date(selectedInvoice.due_date).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}
                          </span>
                        </>
                      )}
                      {selectedInvoice.customer_since && (
                        <>
                          <span className="text-slate-600">•</span>
                          <span className="text-slate-400">Customer Since: {new Date(selectedInvoice.customer_since).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}</span>
                        </>
                      )}
                    </div>
                    {selectedInvoice.notes && (
                      <p className="text-xs font-bold text-amber-700 dark:text-amber-300 mt-1">
                        👤 Party / Note: {selectedInvoice.notes}
                      </p>
                    )}
                  </div>
                </div>
              </div>

              {/* Inspector Tab Bar */}
              <div className="sticky top-0 z-10 bg-slate-900 flex items-center gap-1.5 pt-2 pb-3 border-b border-slate-200 dark:border-slate-800/80 shrink-0 overflow-x-auto no-scrollbar">
                {[
                  { id: 'items', label: 'Itemized Line Items', icon: FileText },
                  { id: 'payment', label: 'Settlement & Ledger', icon: CreditCard },
                  { id: 'actions', label: 'Action Console', icon: CheckCircle },
                ].map(tab => {
                  const Icon = tab.icon;
                  const isActive = activeInspectorTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      onClick={() => setActiveInspectorTab(tab.id)}
                      className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${
                        isActive
                          ? 'bg-amber-500 text-slate-950 font-black shadow-sm'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800/60'
                      }`}
                    >
                      <Icon className={`w-3.5 h-3.5 ${isActive ? 'text-slate-950' : 'text-slate-400'}`} />
                      <span>{tab.label}</span>
                    </button>
                  );
                })}
              </div>

              {/* Inspector Content Area */}
              <div className="lg:flex-1 lg:min-h-0 lg:overflow-y-auto pt-3 lg:pr-1 pb-28 lg:pb-4">
                
                {/* ─── TAB 1: ITEMIZED TAX INVOICE LINES ─── */}
                {activeInspectorTab === 'items' && (
                  <div className="space-y-3">
                    {detailsLoading && (!selectedInvoice.items || selectedInvoice.items.length === 0) ? (
                      <div className="space-y-2 animate-pulse py-4">
                        <div className="h-10 bg-slate-800 rounded" />
                        <div className="h-10 bg-slate-800 rounded" />
                      </div>
                    ) : !selectedInvoice.items || selectedInvoice.items.length === 0 ? (
                      <div className="text-center py-8 text-slate-500 text-xs">
                        No line items recorded on this invoice.
                      </div>
                    ) : (
                      <div className="space-y-2">
                        <div className="space-y-1.5">
                          {selectedInvoice.items.map((item, idx) => (
                            <div 
                              key={idx}
                              className="bg-white dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800/80 rounded-xl p-2.5 flex items-center justify-between text-xs hover:border-slate-300 dark:hover:border-slate-700 shadow-2xs"
                            >
                              <div className="overflow-hidden pr-2">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  {item.brand && (
                                    <span className="font-mono text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.2 rounded bg-amber-500/10 text-amber-700 dark:text-amber-400 border border-amber-500/20">{item.brand}</span>
                                  )}
                                  {item.product_sku && (
                                    <span className="font-mono text-[10px] text-slate-600 dark:text-slate-400">{item.product_sku}</span>
                                  )}
                                  {item.hsn_code && (
                                    <span className="font-mono text-[9px] text-slate-500 dark:text-slate-500">HSN: {item.hsn_code}</span>
                                  )}
                                  {item.combo_group_id && (
                                    <span
                                      className="font-mono text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.2 rounded bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/30"
                                      title="Customer sees only the combined combo rate on printed/WhatsApp bills"
                                    >
                                      COMBO: {item.combo_label || 'Combo'}
                                    </span>
                                  )}
                                </div>
                                <h5 className="font-bold text-slate-900 dark:text-white text-xs truncate mt-0.5">
                                  {item.item_description || item.item_name || item.product_name || 'Item'}
                                </h5>
                                <p className="text-[10px] text-slate-600 dark:text-slate-400 font-mono">
                                  {item.quantity} {item.packaging_unit || 'units'} @ ₹{parseFloat(item.unit_price || 0).toFixed(2)}
                                </p>
                              </div>
                              <div className="text-right shrink-0">
                                <div className="font-mono font-bold text-slate-900 dark:text-white text-xs sm:text-sm">
                                  ₹{parseFloat(item.line_total || item.total_amount || 0).toFixed(2)}
                                </div>
                                {hasRole(['ADMIN', 'OPERATOR']) && item.gross_profit !== undefined && item.gross_profit !== null && (
                                  <div 
                                    className="text-[9px] font-mono font-bold text-indigo-700 dark:text-purple-300 bg-indigo-50 dark:bg-purple-950/70 border border-indigo-200 dark:border-purple-500/30 px-1.5 py-0.5 rounded mt-0.5 inline-block text-right shadow-2xs"
                                    title={`Landed Cost: ₹${parseFloat(item.unit_cost || 0).toFixed(2)}/unit | COGS: ₹${parseFloat(item.cogs || 0).toFixed(2)}`}
                                  >
                                    Profit: +₹{parseFloat(item.gross_profit || 0).toFixed(2)} ({parseFloat(item.gross_margin_pct || 0).toFixed(1)}%)
                                  </div>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>

                        {/* Invoice Pricing Summary Banner (Explicit Total, Weight, Paid, and Balance Due) */}
                        <div className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-3 grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs shadow-xs">
                          <div>
                            <span className="text-[10px] text-slate-500 uppercase font-bold block">Total Invoiced</span>
                            <span className="text-sm sm:text-base font-black text-slate-900 dark:text-amber-400 font-mono">
                              ₹{parseFloat(selectedInvoice.total_amount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                            </span>
                          </div>

                          <div>
                            <span className="text-[10px] text-slate-500 uppercase font-bold block">Dispatch Weight</span>
                            <span className="text-sm sm:text-base font-bold text-slate-700 dark:text-amber-300 font-mono flex items-center gap-1">
                              <Scale className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                              <span>{selectedInvoiceTotalKg > 0 ? `${selectedInvoiceTotalKg.toFixed(1)} KG` : '—'}</span>
                            </span>
                          </div>

                          <div>
                            <span className="text-[10px] text-slate-500 uppercase font-bold block">Amount Paid</span>
                            <span className="text-sm sm:text-base font-bold text-emerald-700 dark:text-emerald-400 font-mono">
                              ₹{parseFloat(selectedInvoice.paid_amount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                            </span>
                          </div>

                          <div className="sm:text-right">
                            <span className="text-[10px] text-slate-500 uppercase font-bold block">Balance Due</span>
                            <span className={`text-sm sm:text-base font-black font-mono ${parseFloat(selectedInvoice.outstanding_amount || 0) > 0 ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'}`}>
                              ₹{parseFloat(selectedInvoice.outstanding_amount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                            </span>
                          </div>
                        </div>

                        {/* Internal Commercial Economics (Admin & Operator Only) */}
                        {hasRole(['ADMIN', 'OPERATOR']) && selectedInvoice.gross_profit !== undefined && selectedInvoice.gross_profit !== null && (
                          <div className="bg-indigo-50/70 dark:bg-purple-950/20 border border-indigo-200 dark:border-purple-500/30 rounded-xl p-2.5 flex items-center justify-between flex-wrap gap-2 text-xs">
                            <div className="flex items-center gap-1.5 text-indigo-700 dark:text-purple-300 font-bold">
                              <Lock className="w-3 h-3 text-indigo-600 dark:text-purple-300 shrink-0" />
                              <span className="text-[10px] uppercase tracking-wider font-bold">Internal Profit & Economics (Admin Only)</span>
                            </div>
                            <div className="flex items-center gap-3 font-mono text-xs flex-wrap">
                              <span className="text-slate-500 dark:text-slate-400">COGS: <strong className="text-slate-700 dark:text-slate-200">₹{parseFloat(selectedInvoice.cogs || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</strong></span>
                              <span className="text-indigo-700 dark:text-purple-300">Gross Profit: <strong className="text-indigo-900 dark:text-purple-200 text-sm font-bold">₹{parseFloat(selectedInvoice.gross_profit || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</strong></span>
                              <span className="px-2 py-0.5 bg-indigo-100 text-indigo-800 dark:bg-purple-500/20 dark:text-purple-200 rounded font-black border border-indigo-300 dark:border-purple-400/40 text-[11px]">
                                {parseFloat(selectedInvoice.gross_margin_pct || 0).toFixed(1)}% Margin
                              </span>
                            </div>
                          </div>
                        )}

                        {/* 1-Click Payment Shortcut if Invoice has Due */}
                        {parseFloat(selectedInvoice.outstanding_amount || 0) > 0 && onOpenPaymentForInvoice && (
                          <div className="flex items-center justify-end pt-2 pb-2">
                            <button
                              onClick={() => onOpenPaymentForInvoice(selectedInvoice)}
                              className="w-full sm:w-auto px-4 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white font-bold rounded-xl text-xs uppercase tracking-wider flex items-center justify-center gap-2 shadow-md shadow-emerald-600/20 transition-all hover:scale-[1.01]"
                            >
                              <CreditCard className="w-4 h-4" />
                              <span>Record Payment (₹{parseFloat(selectedInvoice.outstanding_amount).toFixed(2)})</span>
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {/* ─── TAB 2: PAYMENT & SETTLEMENT STATUS ─── */}
                {activeInspectorTab === 'payment' && (
                  <div className="space-y-4">
                    <div className="grid grid-cols-3 gap-2.5">
                      <div className="p-3 bg-slate-950/70 border border-slate-800 rounded-xl">
                        <span className="text-[10px] font-bold text-slate-500 uppercase">Total Amount</span>
                        <div className="text-base font-black font-mono text-white mt-1">
                          ₹{parseFloat(selectedInvoice.total_amount || 0).toFixed(2)}
                        </div>
                      </div>
                      <div className="p-3 bg-slate-950/70 border border-slate-800 rounded-xl">
                        <span className="text-[10px] font-bold text-slate-500 uppercase">Amount Paid</span>
                        <div className="text-base font-black font-mono text-emerald-400 mt-1">
                          ₹{parseFloat(selectedInvoice.paid_amount || 0).toFixed(2)}
                        </div>
                      </div>
                      <div className="p-3 bg-slate-950/70 border border-slate-800 rounded-xl">
                        <span className="text-[10px] font-bold text-slate-500 uppercase">Balance Due</span>
                        <div className={`text-base font-black font-mono mt-1 ${parseFloat(selectedInvoice.outstanding_amount || 0) > 0 ? 'text-amber-400' : 'text-slate-500'}`}>
                          ₹{parseFloat(selectedInvoice.outstanding_amount || 0).toFixed(2)}
                        </div>
                      </div>
                    </div>

                    {parseFloat(selectedInvoice.outstanding_amount || 0) > 0 && onOpenPaymentForInvoice && (
                      <button
                        onClick={() => onOpenPaymentForInvoice(selectedInvoice)}
                        className="w-full py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white font-bold rounded-xl text-xs uppercase tracking-wider flex items-center justify-center gap-1.5 shadow-md shadow-emerald-600/20 transition-all hover:scale-[1.01]"
                      >
                        <CreditCard className="w-4 h-4" />
                        <span>Record Payment for this Invoice</span>
                      </button>
                    )}
                  </div>
                )}

                {/* ─── TAB 3: ACTION CONSOLE ─── */}
                {activeInspectorTab === 'actions' && (
                  <div className="space-y-3">
                    <p className="text-xs text-slate-400">
                      Operations available for invoice <strong className="text-white">{selectedInvoice.invoice_number}</strong>:
                    </p>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <button
                        onClick={() => setThermalModalOpen(true)}
                        className="p-3 bg-blue-500/10 hover:bg-blue-500/20 border border-blue-500/30 rounded-xl flex items-center gap-2.5 text-left text-blue-400 transition-all hover:scale-[1.02]"
                      >
                        <Printer className="w-5 h-5" />
                        <div>
                          <div className="font-bold text-xs text-white">58mm/80mm Thermal Receipt</div>
                          <span className="text-[10px] text-slate-400">ESC/POS counter receipt with UPI QR</span>
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() => openExternalUrl(billingApi.getPrintHtmlUrl(selectedInvoice.id))}
                        className="p-3 bg-slate-800 hover:bg-slate-750 border border-slate-700 rounded-xl flex items-center gap-2.5 text-left text-slate-300 transition-all hover:scale-[1.02]"
                      >
                        <Eye className="w-5 h-5" />
                        <div>
                          <div className="font-bold text-xs text-white">Standard A4 Invoice</div>
                          <span className="text-[10px] text-slate-400">Full formal B2B wholesale invoice</span>
                        </div>
                      </button>

                      <button
                        onClick={() => handleSendWhatsAppInvoice(selectedInvoice)}
                        className="p-3 bg-emerald-600/10 hover:bg-emerald-600/20 border border-emerald-600/30 rounded-xl flex items-center gap-2.5 text-left text-emerald-400 transition-all hover:scale-[1.02]"
                      >
                        <MessageSquare className="w-5 h-5 shrink-0" />
                        <div>
                          <div className="font-bold text-xs text-white">Send WhatsApp to Customer</div>
                          <span className="text-[10px] text-slate-400">Direct WhatsApp chat with customer</span>
                        </div>
                      </button>

                      <button
                        onClick={() => handleShareInvoiceImage(selectedInvoice)}
                        className="p-3 bg-slate-800 hover:bg-emerald-950/60 border border-emerald-500/30 rounded-xl flex items-center gap-2.5 text-left text-emerald-400 transition-all hover:scale-[1.02]"
                      >
                        <Share2 className="w-5 h-5 shrink-0" />
                        <div>
                          <div className="font-bold text-xs text-white">Share Image Card</div>
                          <span className="text-[10px] text-slate-400">Share high-res PNG invoice card</span>
                        </div>
                      </button>

                      {selectedInvoice.status === 'DRAFT' && hasRole(['ADMIN', 'OPERATOR']) && (
                        <button
                          onClick={() => handleIssueDraft(selectedInvoice.id)}
                          className="p-3 bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/30 rounded-xl flex items-center gap-2.5 text-left text-amber-400 transition-all hover:scale-[1.02]"
                        >
                          <CheckCircle className="w-5 h-5" />
                          <div>
                            <div className="font-bold text-xs text-white">Issue Official Invoice</div>
                            <span className="text-[10px] text-slate-400">Finalize draft & lock number</span>
                          </div>
                        </button>
                      )}

                      {selectedInvoice.status !== 'CANCELLED' && hasRole(['ADMIN']) && (
                        <button
                          onClick={() => setStatusModalOpen(true)}
                          className="p-3 bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 rounded-xl flex items-center gap-2.5 text-left text-rose-400 transition-all hover:scale-[1.02]"
                        >
                          <Ban className="w-5 h-5" />
                          <div>
                            <div className="font-bold text-xs text-white">Cancel Invoice</div>
                            <span className="text-[10px] text-slate-400">Void invoice with reason note</span>
                          </div>
                        </button>
                      )}

                      {parseFloat(selectedInvoice.paid_amount || 0) === 0 && hasRole(['ADMIN', 'OPERATOR']) && (
                        <button
                          onClick={() => {
                            setInvoiceToEdit(selectedInvoiceDetails || selectedInvoice);
                            setEditInvoiceModalOpen(true);
                          }}
                          className="p-3 bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/30 rounded-xl flex items-center gap-2.5 text-left text-amber-400 transition-all hover:scale-[1.02]"
                        >
                          <Pencil className="w-5 h-5 shrink-0" />
                          <div>
                            <div className="font-bold text-xs text-white">Edit Bill / Change Customer</div>
                            <span className="text-[10px] text-slate-400">Switch outlet, fix line items, auto-reconcile stock</span>
                          </div>
                        </button>
                      )}

                      {selectedInvoice.status !== 'PAID' && hasRole(['ADMIN']) && (
                        <button
                          onClick={() => {
                            setInvoiceToDelete(selectedInvoice);
                            setDeleteModalOpen(true);
                          }}
                          className="p-3 bg-rose-600/10 hover:bg-rose-600/20 border border-rose-600/30 rounded-xl flex items-center gap-2.5 text-left text-rose-400 transition-all hover:scale-[1.02]"
                        >
                          <Trash2 className="w-5 h-5 shrink-0" />
                          <div>
                            <div className="font-bold text-xs text-rose-300">Delete Invoice</div>
                            <span className="text-[10px] text-rose-400/80">Permanent purge & restores warehouse stock</span>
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
              Select an invoice from the master list to inspect.
            </div>
          )}
        </div>

      </div>

      {/* ─── 58MM/80MM THERMAL RECEIPT MODAL ─── */}
      <ThermalReceiptModal
        isOpen={thermalModalOpen}
        onClose={() => setThermalModalOpen(false)}
        invoiceId={selectedInvoiceId}
      />

      {/* ─── STATUS CANCELLATION MODAL ─── */}
      {statusModalOpen && (
        <div 
          className="fixed inset-0 z-50 overflow-y-auto bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={(e) => { if (e.target === e.currentTarget) setStatusModalOpen(false); }}
        >
          <div className="bg-slate-900 border border-slate-800 rounded-3xl w-full max-w-md p-6 shadow-2xl space-y-4">
            <h3 className="text-base font-bold text-white">Cancel / Void Invoice</h3>
            <p className="text-xs text-slate-400">
              Provide an audit reason for cancelling invoice <strong className="text-white">{selectedInvoice?.invoice_number}</strong>.
            </p>
            <form onSubmit={handleStatusSubmit} className="space-y-3">
              <textarea
                value={statusReason}
                onChange={(e) => setStatusReason(e.target.value)}
                placeholder="Reason for cancellation (e.g., Order changed, duplicate billing)..."
                required
                className="w-full h-24 p-3 bg-slate-950 border border-slate-800 rounded-xl text-xs text-slate-200 focus:outline-none focus:border-amber-500"
              />
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setStatusModalOpen(false)}
                  className="px-4 py-2 bg-slate-800 text-slate-300 rounded-xl text-xs font-bold"
                >
                  Close
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 bg-rose-600 hover:bg-rose-500 text-white rounded-xl text-xs font-bold"
                >
                  Confirm Cancellation
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ─── DELETE INVOICE CONFIRMATION MODAL ─── */}
      {deleteModalOpen && invoiceToDelete && (
        <div 
          className="fixed inset-0 z-50 overflow-y-auto bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4 animate-fadeIn"
          onClick={(e) => { if (e.target === e.currentTarget && !isDeletingInvoice) setDeleteModalOpen(false); }}
        >
          <div className="bg-slate-900 border border-slate-800 rounded-3xl w-full max-w-md p-6 shadow-2xl space-y-4">
            <div className="flex items-center gap-3 text-rose-400">
              <div className="p-2.5 rounded-2xl bg-rose-500/10 border border-rose-500/20">
                <Trash2 className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-white">Delete Invoice {invoiceToDelete.invoice_number}</h3>
                <p className="text-xs text-rose-400/90 font-medium">Permanent invoice deletion</p>
              </div>
            </div>

            <div className="p-3.5 bg-slate-950 rounded-2xl border border-slate-800 space-y-2 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-400">Customer:</span>
                <span className="font-bold text-white">{invoiceToDelete.customer_name}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Total Invoice Amount:</span>
                <span className="font-mono font-black text-rose-400 text-sm">
                  ₹{parseFloat(invoiceToDelete.total_amount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                </span>
              </div>
            </div>

            <div className="p-3 bg-rose-500/10 border border-rose-500/20 rounded-xl text-xs text-rose-300">
              Deleting this invoice will <strong>automatically restore all deducted product stock</strong> back to warehouse inventory and remove this bill from customer outstanding balance.
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-800">
              <button
                type="button"
                onClick={() => setDeleteModalOpen(false)}
                disabled={isDeletingInvoice}
                className="px-4 py-2 text-xs font-bold text-slate-400 hover:text-white bg-slate-800 hover:bg-slate-700 rounded-xl transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => handleDeleteInvoice(invoiceToDelete)}
                disabled={isDeletingInvoice}
                className="px-4 py-2 text-xs font-bold text-white bg-rose-600 hover:bg-rose-500 disabled:opacity-50 rounded-xl shadow-lg shadow-rose-600/30 transition-all flex items-center gap-1.5"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{isDeletingInvoice ? 'Restoring Stock & Deleting...' : 'Delete & Restore Stock'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit Bill Modal */}
      {editInvoiceModalOpen && invoiceToEdit && (
        <InvoiceBuilderModal
          isOpen={editInvoiceModalOpen}
          invoiceToEdit={invoiceToEdit}
          onClose={() => {
            setEditInvoiceModalOpen(false);
            setInvoiceToEdit(null);
          }}
          onInvoiceCreated={(updatedInv) => {
            setEditInvoiceModalOpen(false);
            setInvoiceToEdit(null);
            setNotification({
              type: 'success',
              message: `Bill ${updatedInv.invoice_number} updated successfully! Stock reconciled.`
            });
            setTimeout(() => setNotification(null), 4500);
            loadInvoices(updatedInv.id);
          }}
        />
      )}

      <CustomerReturnModal
        isOpen={returnModalOpen}
        onClose={() => setReturnModalOpen(false)}
        preselectedInvoice={selectedInvoiceDetails}
        onReturnCreated={(ret) => {
          setNotification({
            type: 'success',
            message: `Return ${ret.return_number} (₹${Number(ret.total_amount).toFixed(2)}) recorded.`,
          });
          setTimeout(() => setNotification(null), 4500);
          loadInvoices();
        }}
      />

      {/* Floating Notification (Clears Mobile Bottom Nav) */}
      {notification && (
        <div className={`fixed bottom-20 md:bottom-5 right-4 md:right-5 left-4 sm:left-auto z-[70] p-4 rounded-2xl border shadow-2xl flex items-center gap-3 text-xs font-semibold animate-fadeIn ${
          notification.type === 'success' 
            ? 'bg-emerald-950/90 border-emerald-500/50 text-emerald-300' 
            : 'bg-rose-950/90 border-rose-500/50 text-rose-300'
        }`}>
          {notification.type === 'success' ? <CheckCircle className="w-4 h-4 text-emerald-400 shrink-0" /> : <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />}
          <span>{notification.message}</span>
          {notification.actionFn && (
            <button
              onClick={notification.actionFn}
              className="ml-1 px-2.5 py-1 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold rounded-lg text-[11px] shadow transition active:scale-95 whitespace-nowrap"
            >
              {notification.actionLabel || 'View in Audit'}
            </button>
          )}
        </div>
      )}

    </div>
  );
};
