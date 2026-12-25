import React, { useState, useEffect, useMemo } from 'react';
import {
  Building2, Plus, CheckCircle2, XCircle, AlertTriangle, Send, Search,
  IndianRupee, ArrowLeftRight, RotateCcw, Paperclip, X, FileText, TrendingUp,
  ChevronDown, ChevronUp, Pencil, Trash2, Boxes, Download, Share2, Calendar, Clock, GitMerge
} from 'lucide-react';
import api, { catalogueApi, clearApiCache } from '../services/api';
import { emitDataUpdated } from '../utils/eventBus';
import { PurchaseBuilderModal } from '../components/PurchaseBuilderModal';
import { EmptyState } from '../components/UiPolish';
import { downloadAndShareVendorAdvice } from '../utils/vendorPaymentImageGenerator';

const formatINR = (v) =>
  `₹${Number(v || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const parseCreditDays = (terms) => {
  if (!terms) return null;
  const m = String(terms).match(/(\d+)\s*(?:day|days|d\b)/i);
  if (!m) return null;
  const n = parseInt(m[1], 10);
  return Number.isFinite(n) && n > 0 ? n : null;
};

const computeBillDueInfo = (bill, vendorTerms) => {
  const invStr = String(bill?.invoice_date || '').slice(0, 10);
  const recStr = String(bill?.receipt_date || '').slice(0, 10);
  let dueDate = recStr && invStr && recStr > invStr ? recStr : '';
  if (!dueDate && invStr) {
    const days = parseCreditDays(vendorTerms);
    if (days) {
      const d = new Date(`${invStr}T00:00:00Z`);
      if (!Number.isNaN(d.getTime())) {
        d.setUTCDate(d.getUTCDate() + days);
        dueDate = d.toISOString().slice(0, 10);
      }
    }
  }
  if (!dueDate) return { dueDate: '', overdueDays: 0 };
  const todayStr = new Date().toISOString().slice(0, 10);
  if (todayStr > dueDate) {
    const diffMs = new Date(`${todayStr}T00:00:00Z`).getTime() - new Date(`${dueDate}T00:00:00Z`).getTime();
    return { dueDate, overdueDays: Math.max(1, Math.round(diffMs / 86400000)) };
  }
  return { dueDate, overdueDays: 0 };
};

const STATUS_BADGE = {
  DRAFT: 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300',
  SUBMITTED: 'bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300',
  APPROVED: 'bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300',
  REJECTED: 'bg-rose-100 dark:bg-rose-950/70 text-rose-800 dark:text-rose-300',
};

export const VendorsPage = ({ user, openPurchaseTrigger = false, onPurchaseTriggerHandled }) => {
  const [mainTab, setMainTab] = useState('dossier'); // dossier | approvals | intelligence | gst
  const [dossierTab, setDossierTab] = useState('ledger'); // ledger | bills
  const [vendors, setVendors] = useState([]);
  const [products, setProducts] = useState([]);
  const [purchases, setPurchases] = useState([]);
  const [pendingPayments, setPendingPayments] = useState([]);
  const [pendingContra, setPendingContra] = useState([]);
  const [pendingReturns, setPendingReturns] = useState([]);
  const [anomalies, setAnomalies] = useState([]);
  const [priceOverview, setPriceOverview] = useState([]);

  const [selectedVendorId, setSelectedVendorId] = useState('');
  const [ledgerData, setLedgerData] = useState(null);
  const [ledgerDateFilter, setLedgerDateFilter] = useState({ start_date: '', end_date: '' });
  const [billsUnpaidOnly, setBillsUnpaidOnly] = useState(false);
  const [search, setSearch] = useState('');
  const [partyFilter, setPartyFilter] = useState('ALL'); // ALL | BOTH | SUPPLIER
  const [sortBy, setSortBy] = useState('DUE_DESC'); // DUE_DESC | OVERDUE | NAME_ASC | REC_DESC
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');

  // GST Purchase Register (CA Export)
  const [gstMonth, setGstMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [gstRegister, setGstRegister] = useState(null);
  const [gstLoading, setGstLoading] = useState(false);

  // Modals
  const [purchaseModalOpen, setPurchaseModalOpen] = useState(false);
  const [editingPurchase, setEditingPurchase] = useState(null);
  const [expandedBillIds, setExpandedBillIds] = useState({});
  const [deleteConfirmBill, setDeleteConfirmBill] = useState(null);
  const [deletingBill, setDeletingBill] = useState(false);
  const [vendorModalOpen, setVendorModalOpen] = useState(false);
  const [editingVendor, setEditingVendor] = useState(null);
  const [actionModal, setActionModal] = useState(null); // { type: 'payment' | 'contra' | 'return', editId? }
  const [submittingAction, setSubmittingAction] = useState(false);
  const [attachmentPreview, setAttachmentPreview] = useState(null);
  const [mergeModalOpen, setMergeModalOpen] = useState(false);
  const [mergeCandidates, setMergeCandidates] = useState([]);
  const [mergeLoading, setMergeLoading] = useState(false);
  const [mergeSourceId, setMergeSourceId] = useState('');
  const [mergingParty, setMergingParty] = useState(false);
  const [mergeError, setMergeError] = useState('');

  const [vendorForm, setVendorForm] = useState({
    business_name: '',
    contact_person: '',
    phone: '',
    party_type: 'SUPPLIER',
    gstin: '',
    payment_terms: '',
    opening_payable_balance: '0',
  });
  const [actionForm, setActionForm] = useState({
    date: new Date().toISOString().slice(0, 10),
    amount: '',
    payment_mode: 'UPI',
    reference_number: '',
    reason: 'DAMAGED',
    purchase_id: '',
    notes: '',
  });

  const isAdmin = (user?.role || '').toUpperCase() === 'ADMIN';

  const openMergeModal = async () => {
    if (!selectedVendor) return;
    setMergeModalOpen(true);
    setMergeLoading(true);
    setMergeError('');
    setMergeSourceId('');
    try {
      const res = await api.get('/customers?limit=250');
      const allParties = Array.isArray(res.data) ? res.data : (res.data?.items || res.data?.customers || []);
      const targetPhone = String(selectedVendor.phone || '').replace(/\D/g, '').slice(-10);
      const others = allParties.filter((p) => p && p.id !== selectedVendor.id);
      others.sort((a, b) => {
        const aPhone = String(a.phone || '').replace(/\D/g, '').slice(-10);
        const bPhone = String(b.phone || '').replace(/\D/g, '').slice(-10);
        const aMatch = targetPhone && aPhone === targetPhone ? 0 : 1;
        const bMatch = targetPhone && bPhone === targetPhone ? 0 : 1;
        if (aMatch !== bMatch) return aMatch - bMatch;
        return String(a.business_name || '').localeCompare(String(b.business_name || ''));
      });
      setMergeCandidates(others);
      const phoneMatch = targetPhone
        ? others.find((p) => String(p.phone || '').replace(/\D/g, '').slice(-10) === targetPhone)
        : null;
      if (phoneMatch) setMergeSourceId(phoneMatch.id);
    } catch (err) {
      setMergeError(err?.response?.data?.detail || err?.message || 'Failed to load accounts');
    } finally {
      setMergeLoading(false);
    }
  };

  const handleMergeParty = async (e) => {
    e.preventDefault();
    if (!selectedVendor || !mergeSourceId) return;
    setMergingParty(true);
    setMergeError('');
    try {
      await api.post('/vendors/merge', {
        target_id: selectedVendor.id,
        source_id: mergeSourceId,
      });
      clearApiCache();
      emitDataUpdated('vendors');
      emitDataUpdated('customers');
      setMergeModalOpen(false);
      await loadCore();
      await loadPartyLedger(selectedVendor.id);
    } catch (err) {
      setMergeError(err?.response?.data?.detail || err?.message || 'Merge failed');
    } finally {
      setMergingParty(false);
    }
  };

  const loadCore = async () => {
    setLoading(true);
    setLoadError('');
    try {
      const safeGet = (url) => api.get(url).catch((e) => { console.warn('Optional vendor fetch failed:', url, e?.response?.status); return { data: [] }; });
      const [vRes, pRes, payRes, cRes, rRes, aRes, oRes, prodData] = await Promise.all([
        api.get('/vendors?party_type=SUPPLIER&limit=200'),
        safeGet('/purchases?limit=100'),
        safeGet('/vendor-accounting/payments?limit=100'),
        safeGet('/vendor-accounting/contra?limit=100'),
        safeGet('/vendor-accounting/returns?limit=100'),
        safeGet('/price-intelligence/anomalies?limit=50'),
        safeGet('/price-intelligence/overview?limit=50'),
        catalogueApi.listProducts({ active_only: true, limit: 200 }).catch(() => []),
      ]);
      const vList = vRes.data || [];
      setVendors(vList);
      setPurchases(pRes.data || []);
      setPendingPayments(payRes.data || []);
      setPendingContra(cRes.data || []);
      setPendingReturns(rRes.data || []);
      setAnomalies(aRes.data || []);
      setPriceOverview(oRes.data || []);
      setProducts(Array.isArray(prodData) ? prodData : (prodData?.products || prodData?.items || []));
      if (!selectedVendorId && vList.length > 0) {
        setSelectedVendorId(vList[0].id);
      }
    } catch (err) {
      console.error('VendorsPage load error:', err);
      setLoadError(err?.response?.data?.detail || err?.message || 'Failed to load vendors');
    } finally {
      setLoading(false);
    }
  };

  const loadPartyLedger = async (partyId, dateRange = ledgerDateFilter) => {
    if (!partyId) return setLedgerData(null);
    try {
      const params = new URLSearchParams({ limit: '150' });
      if (dateRange?.start_date) params.set('start_date', dateRange.start_date);
      if (dateRange?.end_date) params.set('end_date', dateRange.end_date);
      const res = await api.get(`/vendor-accounting/party/${partyId}/ledger?${params.toString()}`);
      setLedgerData(res.data);
    } catch (_) {
      setLedgerData(null);
    }
  };

  const loadGstRegister = async (monthStr = gstMonth) => {
    if (!monthStr) return;
    setGstLoading(true);
    try {
      const res = await api.get(`/vendor-accounting/gst-register?month=${encodeURIComponent(monthStr)}`);
      setGstRegister(res.data);
    } catch (err) {
      console.error('Failed to load GST register:', err);
      setGstRegister(null);
    } finally {
      setGstLoading(false);
    }
  };

  useEffect(() => {
    loadCore();
  }, []);

  useEffect(() => {
    if (selectedVendorId) {
      const emptyFilter = { start_date: '', end_date: '' };
      setLedgerDateFilter(emptyFilter);
      setBillsUnpaidOnly(false);
      loadPartyLedger(selectedVendorId, emptyFilter);
    }
  }, [selectedVendorId]);

  useEffect(() => {
    if (mainTab === 'gst') {
      loadGstRegister(gstMonth);
    }
  }, [mainTab, gstMonth]);

  useEffect(() => {
    if (openPurchaseTrigger) {
      setPurchaseModalOpen(true);
      if (onPurchaseTriggerHandled) onPurchaseTriggerHandled();
    }
  }, [openPurchaseTrigger]);

  const filteredVendors = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = vendors.filter((v) => {
      if (partyFilter !== 'ALL' && v.party_type !== partyFilter) return false;
      if (!q) return true;
      return (
        v.business_name?.toLowerCase().includes(q) ||
        v.customer_code?.toLowerCase().includes(q) ||
        v.phone?.toLowerCase().includes(q)
      );
    });
    return [...list].sort((a, b) => {
      if (sortBy === 'DUE_DESC') {
        const diff = Number(b.payable_by_rais || 0) - Number(a.payable_by_rais || 0);
        if (Math.abs(diff) > 0.01) return diff;
      } else if (sortBy === 'OVERDUE') {
        const ovDiff = Number(b.overdue_amount || 0) - Number(a.overdue_amount || 0);
        if (Math.abs(ovDiff) > 0.01) return ovDiff;
        const cntDiff = Number(b.overdue_bills_count || 0) - Number(a.overdue_bills_count || 0);
        if (cntDiff !== 0) return cntDiff;
      } else if (sortBy === 'REC_DESC') {
        const diff = Number(b.receivable_by_rais || 0) - Number(a.receivable_by_rais || 0);
        if (Math.abs(diff) > 0.01) return diff;
      }
      return String(a.business_name || '').localeCompare(String(b.business_name || ''));
    });
  }, [vendors, partyFilter, search, sortBy]);

  const selectedVendor = useMemo(
    () => vendors.find((v) => v.id === selectedVendorId) || null,
    [vendors, selectedVendorId]
  );

  const selectedVendorBills = useMemo(
    () => purchases.filter((p) => p.vendor_id === selectedVendorId),
    [purchases, selectedVendorId]
  );

  const visibleVendorBills = useMemo(() => {
    if (!billsUnpaidOnly) return selectedVendorBills;
    return selectedVendorBills.filter((p) => {
      const paid = parseFloat(p.paid_amount || 0);
      const grand = parseFloat(p.grand_total || 0);
      return p.status === 'APPROVED' && grand > 0 && paid < grand - 0.01;
    });
  }, [selectedVendorBills, billsUnpaidOnly]);

  const pendingApprovalsCount = useMemo(() => {
    const pCount = purchases.filter((p) => p.status === 'SUBMITTED').length;
    const payCount = pendingPayments.filter((x) => x.status === 'SUBMITTED').length;
    const cCount = pendingContra.filter((x) => x.status === 'SUBMITTED').length;
    const rCount = pendingReturns.filter((x) => x.status === 'SUBMITTED').length;
    return pCount + payCount + cCount + rCount;
  }, [purchases, pendingPayments, pendingContra, pendingReturns]);

  const openVendorModal = (vendorToEdit = null) => {
    setEditingVendor(vendorToEdit);
    if (vendorToEdit) {
      setVendorForm({
        business_name: vendorToEdit.business_name || '',
        contact_person: vendorToEdit.contact_person || '',
        phone: vendorToEdit.phone || '',
        party_type: vendorToEdit.party_type || 'SUPPLIER',
        gstin: vendorToEdit.gstin || '',
        payment_terms: vendorToEdit.payment_terms || '',
        opening_payable_balance: String(vendorToEdit.opening_payable_balance ?? '0'),
      });
    } else {
      setVendorForm({
        business_name: '', contact_person: '', phone: '', party_type: 'SUPPLIER',
        gstin: '', payment_terms: '', opening_payable_balance: '0',
      });
    }
    setVendorModalOpen(true);
  };

  const handleSaveVendor = async (e) => {
    e.preventDefault();
    try {
      let res;
      if (editingVendor?.id) {
        res = await api.put(`/vendors/${editingVendor.id}`, {
          ...vendorForm,
          opening_payable_balance: parseFloat(vendorForm.opening_payable_balance || 0) || 0,
        });
      } else {
        res = await api.post('/vendors', {
          ...vendorForm,
          opening_payable_balance: parseFloat(vendorForm.opening_payable_balance || 0) || 0,
        });
      }
      setVendorModalOpen(false);
      setEditingVendor(null);
      setVendorForm({
        business_name: '', contact_person: '', phone: '', party_type: 'SUPPLIER',
        gstin: '', payment_terms: '', opening_payable_balance: '0',
      });
      await loadCore();
      if (res.data?.id) {
        setSelectedVendorId(res.data.id);
        await loadPartyLedger(res.data.id, ledgerDateFilter);
      }
    } catch (err) {
      window.alert(err?.response?.data?.detail || 'Failed to save vendor.');
    }
  };

  const toggleBillExpand = (billId) => {
    setExpandedBillIds((prev) => ({ ...prev, [billId]: !prev[billId] }));
  };

  const handlePurchaseAction = async (id, action, options = {}) => {
    try {
      if (action === 'reject') {
        const reason = window.prompt('Reason for rejecting this purchase?') || 'Needs correction';
        await api.post(`/purchases/${id}/reject`, { reason });
      } else if (action === 'approve') {
        await api.post(`/purchases/${id}/approve`, {
          sync_stock: Boolean(options.sync_stock),
          update_cost: true,
          remember_aliases: true,
        });
      } else {
        await api.post(`/purchases/${id}/${action}`);
      }
      clearApiCache();
      emitDataUpdated('purchase-saved');
      await loadCore();
      if (selectedVendorId) await loadPartyLedger(selectedVendorId);
    } catch (err) {
      window.alert(err?.response?.data?.detail || `Failed to ${action} purchase bill.`);
    }
  };

  const handleConfirmDeleteBill = async () => {
    if (!deleteConfirmBill) return;
    setDeletingBill(true);
    try {
      await api.delete(`/purchases/${deleteConfirmBill.id}`);
      setDeleteConfirmBill(null);
      clearApiCache();
      emitDataUpdated('purchase-saved');
      await loadCore();
      if (selectedVendorId) await loadPartyLedger(selectedVendorId);
    } catch (err) {
      window.alert(err?.response?.data?.detail || 'Failed to delete purchase bill.');
    } finally {
      setDeletingBill(false);
    }
  };

  const handleAccountingApprove = async (kind, id) => {
    try {
      await api.post(`/vendor-accounting/${kind}/${id}/approve`);
      await loadCore();
      if (selectedVendorId) await loadPartyLedger(selectedVendorId);
    } catch (err) {
      window.alert(err?.response?.data?.detail || 'Approval failed.');
    }
  };

  const handleAccountingDelete = async (kind, id, label) => {
    if (!window.confirm(`Delete ${label}? This will update the vendor balance immediately.`)) return;
    try {
      await api.delete(`/vendor-accounting/${kind}/${id}`);
      await loadCore();
      if (selectedVendorId) await loadPartyLedger(selectedVendorId);
    } catch (err) {
      window.alert(err?.response?.data?.detail || 'Delete failed.');
    }
  };

  const handleViewAttachment = async (purchaseId) => {
    try {
      const res = await api.get(`/purchases/${purchaseId}/attachment`);
      setAttachmentPreview(res.data);
    } catch (_) {
      window.alert('Attachment could not be loaded.');
    }
  };

  const openActionModal = (type, purchase = null, existingEntry = null) => {
    if (existingEntry) {
      setActionForm({
        date: existingEntry.date || new Date().toISOString().slice(0, 10),
        amount: String(existingEntry.amount ?? ''),
        payment_mode: existingEntry.payment_mode || 'UPI',
        reference_number: existingEntry.reference_number || '',
        reason: existingEntry.reason || 'DAMAGED',
        purchase_id: existingEntry.purchase_id || '',
        notes: existingEntry.notes || '',
      });
      setActionModal({ type, editId: existingEntry.id, ref: existingEntry.ref });
      return;
    }
    const defaultPurId = purchase?.id || selectedVendorBills[0]?.id || '';
    const defaultAmt = purchase
      ? Math.max(0, parseFloat(purchase.grand_total || 0) - parseFloat(purchase.paid_amount || 0))
      : 0;
    const defaultContraAmt = ledgerData
      ? Math.min(Math.max(0, ledgerData.payable_by_rais), Math.max(0, ledgerData.receivable_by_rais))
      : '';
    setActionForm({
      date: new Date().toISOString().slice(0, 10),
      amount: type === 'contra' && defaultContraAmt > 0 ? String(defaultContraAmt) : (type === 'payment' && defaultAmt > 0 ? defaultAmt.toFixed(2) : ''),
      payment_mode: 'UPI',
      reference_number: '',
      reason: 'DAMAGED',
      purchase_id: defaultPurId,
      notes: '',
    });
    setActionModal({ type });
  };

  const handleSubmitAction = async (e) => {
    e.preventDefault();
    if (!selectedVendorId || !actionModal || submittingAction) return;
    setSubmittingAction(true);
    try {
      const isEdit = Boolean(actionModal.editId);
      if (actionModal.type === 'payment') {
        const payload = {
          vendor_id: selectedVendorId,
          purchase_id: actionForm.purchase_id || null,
          payment_date: actionForm.date,
          amount: parseFloat(actionForm.amount),
          payment_mode: actionForm.payment_mode,
          reference_number: actionForm.reference_number || null,
          notes: actionForm.notes || null,
          auto_approve: isAdmin,
        };
        if (isEdit) {
          await api.put(`/vendor-accounting/payments/${actionModal.editId}`, payload);
        } else {
          await api.post('/vendor-accounting/payments', payload);
        }
      } else if (actionModal.type === 'contra') {
        const payload = {
          party_id: selectedVendorId,
          settlement_date: actionForm.date,
          amount: parseFloat(actionForm.amount),
          notes: actionForm.notes || 'Mutual Contra Offset',
          auto_approve: isAdmin,
        };
        if (isEdit) {
          await api.put(`/vendor-accounting/contra/${actionModal.editId}`, payload);
        } else {
          await api.post('/vendor-accounting/contra', payload);
        }
      } else if (actionModal.type === 'return') {
        const payload = {
          purchase_id: actionForm.purchase_id,
          vendor_id: selectedVendorId,
          return_date: actionForm.date,
          reason: actionForm.reason,
          amount: parseFloat(actionForm.amount),
          notes: actionForm.notes || null,
          auto_approve: isAdmin,
        };
        if (isEdit) {
          await api.put(`/vendor-accounting/returns/${actionModal.editId}`, payload);
        } else {
          await api.post('/vendor-accounting/returns', payload);
        }
      }
      setActionModal(null);
      await loadCore();
      await loadPartyLedger(selectedVendorId, ledgerDateFilter);
    } catch (err) {
      window.alert(err?.response?.data?.detail || 'Failed to save entry.');
    } finally {
      setSubmittingAction(false);
    }
  };

  const handleDownloadGstCsv = () => {
    const rows = gstRegister?.rows || [];
    if (rows.length === 0) return;
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const header = [
      'Invoice Date', 'RAIS Bill No', 'Supplier Invoice No', 'Vendor Name', 'Vendor GSTIN',
      'Subtotal (INR)', 'Discount (INR)', 'Taxable Value (INR)', 'CGST (INR)', 'SGST (INR)',
      'Total ITC GST (INR)', 'Freight (INR)', 'Grand Total (INR)',
    ];
    const csvLines = [header.map(esc).join(',')];
    rows.forEach((r) => {
      csvLines.push([
        r.invoice_date, r.purchase_number, r.supplier_invoice_no, r.vendor_name, r.vendor_gstin,
        r.subtotal.toFixed(2), r.discount.toFixed(2), r.taxable_value.toFixed(2),
        r.cgst.toFixed(2), r.sgst.toFixed(2), r.total_gst.toFixed(2), r.freight.toFixed(2), r.grand_total.toFixed(2),
      ].map(esc).join(','));
    });
    const blob = new Blob(['\uFEFF' + csvLines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `RAIS_GST_Purchase_Register_${gstMonth || 'export'}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="p-3 sm:p-5 pb-24 md:pb-6 space-y-4 text-slate-900 dark:text-slate-100">
      {/* Header & Top Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-black tracking-tight flex items-center gap-2">
            <Building2 className="w-6 h-6 text-emerald-600 dark:text-emerald-400" />
            Vendors & Procurement Hub
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Supplier bills, camera/PDF upload, dual-role contra settlement & purchase rate intelligence
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => openVendorModal(null)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 text-white text-xs font-bold shadow-sm"
          >
            <Plus className="w-4 h-4" /> Add Vendor
          </button>
          <button
            onClick={() => setPurchaseModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-sm"
          >
            <Plus className="w-4 h-4" /> New Purchase Bill
          </button>
        </div>
      </div>

      {/* KPI Summary Cards */}
      {loadError && (
        <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs font-semibold flex items-center justify-between gap-2">
          <span>Error loading vendors: {loadError}</span>
          <button onClick={loadCore} className="px-2.5 py-1 rounded bg-rose-600 text-white font-bold">Retry</button>
        </div>
      )}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="p-3.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs">
          <div className="text-[11px] font-bold uppercase text-slate-500">Active Vendors</div>
          <div className="text-2xl font-black mt-0.5">{vendors.length}</div>
          <div className="text-[11px] text-emerald-600 dark:text-emerald-400 font-semibold">
            {vendors.filter((v) => v.party_type === 'BOTH').length} Dual-Role Parties
          </div>
        </div>
        <div className="p-3.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs">
          <div className="text-[11px] font-bold uppercase text-slate-500">Pending Approvals</div>
          <div className="text-2xl font-black mt-0.5 text-amber-600 dark:text-amber-400">{pendingApprovalsCount}</div>
          <div className="text-[11px] text-slate-500">Bills, payments & contra</div>
        </div>
        <div className="p-3.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs">
          <div className="text-[11px] font-bold uppercase text-slate-500">Price Hike Alerts</div>
          <div className="text-2xl font-black mt-0.5 text-rose-600 dark:text-rose-400">{anomalies.length}</div>
          <div className="text-[11px] text-slate-500">Above historical min/last rate</div>
        </div>
        <div className="p-3.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs">
          <div className="text-[11px] font-bold uppercase text-slate-500">
            {selectedVendor ? `${selectedVendor.business_name} Net` : 'Selected Party Net'}
          </div>
          <div className={`text-xl font-black mt-0.5 ${
            (ledgerData?.net_position || 0) < 0 ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'
          }`}>
            {ledgerData ? formatINR(Math.abs(ledgerData.net_position)) : '—'}
          </div>
          <div className="text-[11px] text-slate-500">
            {ledgerData ? (ledgerData.net_position < 0 ? 'RAIS Payable' : ledgerData.net_position > 0 ? 'RAIS Receivable' : 'Settled') : 'Select vendor'}
          </div>
        </div>
      </div>

      {/* Main Navigation Pills */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 dark:border-slate-800 pb-2">
        {[
          { id: 'dossier', label: 'Party Dossier & Ledger' },
          { id: 'approvals', label: `Approvals Queue (${pendingApprovalsCount})` },
          { id: 'intelligence', label: 'Rate Matrix & Price Alerts' },
          { id: 'gst', label: 'GST Register (CA)' },
        ].map((t) => (
          <button
            key={t.id}
            onClick={() => setMainTab(t.id)}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition ${
              mainTab === t.id
                ? 'bg-emerald-600 text-white shadow-sm'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* TAB 1: MASTER-DETAIL PARTY DOSSIER */}
      {mainTab === 'dossier' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Left Master List */}
          <div className="lg:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-3 space-y-3">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search vendor name or phone..."
                className="w-full pl-9 pr-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs"
              />
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {[
                { id: 'ALL', label: 'All' },
                { id: 'BOTH', label: 'Dual-Role' },
                { id: 'SUPPLIER', label: 'Suppliers' },
              ].map((f) => (
                <button
                  key={f.id}
                  onClick={() => setPartyFilter(f.id)}
                  className={`flex-1 py-1 px-2 rounded-lg text-[11px] font-bold ${
                    partyFilter === f.id
                      ? 'bg-slate-900 dark:bg-emerald-600 text-white'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {f.label}
                </button>
              ))}
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value)}
                className="py-1 px-2 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[11px] font-bold text-slate-700 dark:text-slate-200"
                title="Sort vendor list"
              >
                <option value="DUE_DESC">Sort: Highest Due</option>
                <option value="OVERDUE">Sort: Overdue First</option>
                <option value="NAME_ASC">Sort: A – Z</option>
                <option value="REC_DESC">Sort: Receivable</option>
              </select>
            </div>
            <div className="space-y-1.5 max-h-[460px] overflow-y-auto pr-0.5">
              {loading ? (
                <div className="space-y-2 animate-pulse">
                  {[1, 2, 3, 4].map((i) => (
                    <div key={i} className="h-20 rounded-xl bg-slate-200/70 dark:bg-slate-800/50" />
                  ))}
                </div>
              ) : filteredVendors.length === 0 && (
                <EmptyState
                  icon={Building2}
                  title="No vendors found"
                  subtitle='Click "+ Add Vendor" to onboard City Agencies, Jubilee, or Hyperpure.'
                />
              )}
              {filteredVendors.map((v) => {
                const active = v.id === selectedVendorId;
                const payDue = Number(v.payable_by_rais || 0);
                const recDue = Number(v.receivable_by_rais || 0);
                const ovCount = Number(v.overdue_bills_count || 0);
                return (
                  <button
                    key={v.id}
                    onClick={() => setSelectedVendorId(v.id)}
                    className={`w-full text-left p-3 rounded-xl border transition ${
                      active
                        ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-400 dark:border-emerald-700'
                        : 'bg-slate-50 dark:bg-slate-800/40 border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-sm truncate">{v.business_name}</span>
                      <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold shrink-0 ${
                        v.party_type === 'BOTH'
                          ? 'bg-purple-100 dark:bg-purple-950 text-purple-700 dark:text-purple-300'
                          : 'bg-sky-100 dark:bg-sky-950 text-sky-700 dark:text-sky-300'
                      }`}>
                        {v.party_type}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5">{v.contact_person} • {v.phone}</div>
                    <div className="flex flex-wrap items-center justify-between gap-1.5 mt-1.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {payDue > 0.01 ? (
                          <span className="text-[10px] px-2 py-0.5 rounded-md font-bold bg-rose-100 dark:bg-rose-950/70 text-rose-700 dark:text-rose-300">
                            Pay: {formatINR(payDue)}
                          </span>
                        ) : (
                          <span className="text-[10px] px-2 py-0.5 rounded-md font-semibold bg-slate-200/70 dark:bg-slate-800 text-slate-600 dark:text-slate-400">
                            Settled
                          </span>
                        )}
                        {recDue > 0.01 && (
                          <span className="text-[10px] px-2 py-0.5 rounded-md font-bold bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300">
                            Rec: {formatINR(recDue)}
                          </span>
                        )}
                      </div>
                      {ovCount > 0 && (
                        <span className="inline-flex items-center gap-0.5 text-[10px] px-1.5 py-0.5 rounded-md font-extrabold bg-rose-600 text-white">
                          <Clock className="w-2.5 h-2.5" /> {ovCount} Overdue
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Right Vendor Dossier */}
          <div className="lg:col-span-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-4">
            {!selectedVendor ? (
              <div className="py-12 text-center text-sm text-slate-400">Select a vendor on the left to manage bills, payments & contra settlements.</div>
            ) : (
              <>
                {/* Party Header & 3-Way Position */}
                <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="text-lg font-black">{selectedVendor.business_name}</h2>
                      <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800">
                        {selectedVendor.customer_code}
                      </span>
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5">
                      {selectedVendor.contact_person} • {selectedVendor.phone}
                      {selectedVendor.gstin ? ` • GSTIN: ${selectedVendor.gstin}` : ''}
                      {selectedVendor.payment_terms ? ` • ${selectedVendor.payment_terms}` : ''}
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => openVendorModal(selectedVendor)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 text-xs font-bold"
                      title="Edit Vendor Details, GSTIN or Terms"
                    >
                      <Pencil className="w-3.5 h-3.5" /> Edit
                    </button>
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={openMergeModal}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-100 dark:bg-amber-950/60 hover:bg-amber-200 dark:hover:bg-amber-900/60 text-amber-800 dark:text-amber-300 text-xs font-bold"
                        title="Merge a duplicate Customer or Vendor account into this account"
                      >
                        <GitMerge className="w-3.5 h-3.5" /> Merge
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => downloadAndShareVendorAdvice({ vendor: selectedVendor, ledgerData })}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-700 hover:bg-slate-800 text-white text-xs font-bold"
                      title="Download & Share Vendor Account Statement on WhatsApp"
                    >
                      <Share2 className="w-3.5 h-3.5" /> Statement
                    </button>
                    <button onClick={() => { setEditingPurchase(null); setPurchaseModalOpen(true); }} className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold">
                      <Plus className="w-3.5 h-3.5" /> Bill
                    </button>
                    <button onClick={() => openActionModal('payment')} className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-sky-600 text-white text-xs font-bold">
                      <IndianRupee className="w-3.5 h-3.5" /> Pay
                    </button>
                    {selectedVendor.party_type === 'BOTH' && (
                      <button onClick={() => openActionModal('contra')} className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-purple-600 text-white text-xs font-bold">
                        <ArrowLeftRight className="w-3.5 h-3.5" /> Contra
                      </button>
                    )}
                    <button onClick={() => openActionModal('return')} className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-600 text-white text-xs font-bold">
                      <RotateCcw className="w-3.5 h-3.5" /> Return
                    </button>
                  </div>
                </div>

                {/* Financial Position Strip */}
                {ledgerData && (
                  <div className="grid grid-cols-3 gap-2.5">
                    <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900">
                      <div className="text-[10px] font-bold uppercase text-rose-700 dark:text-rose-300">RAIS Payable</div>
                      <div className="text-base font-black text-rose-700 dark:text-rose-300">{formatINR(ledgerData.payable_by_rais)}</div>
                    </div>
                    <div className="p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900">
                      <div className="text-[10px] font-bold uppercase text-emerald-700 dark:text-emerald-300">RAIS Receivable</div>
                      <div className="text-base font-black text-emerald-700 dark:text-emerald-300">{formatINR(ledgerData.receivable_by_rais)}</div>
                    </div>
                    <div className="p-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                      <div className="text-[10px] font-bold uppercase text-slate-600 dark:text-slate-400">Net Position</div>
                      <div className="text-base font-black">
                        {formatINR(Math.abs(ledgerData.net_position))} {ledgerData.net_position < 0 ? 'Due' : ledgerData.net_position > 0 ? 'Rec' : ''}
                      </div>
                    </div>
                  </div>
                )}

                {/* Dossier Sub-Tabs */}
                <div className="flex gap-2">
                  {[
                    { id: 'ledger', label: `Unified Ledger (${ledgerData?.entries?.length || 0})` },
                    { id: 'bills', label: `Purchase Bills (${selectedVendorBills.length})` },
                  ].map((st) => (
                    <button
                      key={st.id}
                      onClick={() => setDossierTab(st.id)}
                      className={`px-3 py-1 rounded-lg text-xs font-bold ${
                        dossierTab === st.id
                          ? 'bg-slate-900 dark:bg-slate-700 text-white'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {st.label}
                    </button>
                  ))}
                </div>

                {dossierTab === 'ledger' && (
                  <div className="space-y-2.5">
                    {/* Date Filter Strip */}
                    <div className="flex flex-wrap items-center gap-2 p-2 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800 text-xs">
                      <Calendar className="w-3.5 h-3.5 text-slate-400" />
                      <input
                        type="date"
                        value={ledgerDateFilter.start_date}
                        onChange={(e) => setLedgerDateFilter((p) => ({ ...p, start_date: e.target.value }))}
                        className="px-2 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px]"
                        title="From Date"
                      />
                      <span className="text-slate-400 text-[11px]">to</span>
                      <input
                        type="date"
                        value={ledgerDateFilter.end_date}
                        onChange={(e) => setLedgerDateFilter((p) => ({ ...p, end_date: e.target.value }))}
                        className="px-2 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px]"
                        title="To Date"
                      />
                      <button
                        type="button"
                        onClick={() => loadPartyLedger(selectedVendorId, ledgerDateFilter)}
                        className="px-2.5 py-1 rounded-lg bg-slate-900 dark:bg-emerald-600 text-white text-[11px] font-bold"
                      >
                        Filter
                      </button>
                      {(ledgerDateFilter.start_date || ledgerDateFilter.end_date) && (
                        <button
                          type="button"
                          onClick={() => {
                            const clr = { start_date: '', end_date: '' };
                            setLedgerDateFilter(clr);
                            loadPartyLedger(selectedVendorId, clr);
                          }}
                          className="px-2 py-1 rounded-lg bg-slate-200 dark:bg-slate-700 text-[11px] font-semibold"
                        >
                          Clear
                        </button>
                      )}
                    </div>

                    <div className="space-y-2 max-h-[340px] overflow-y-auto pr-0.5">
                      {(ledgerData?.entries || []).length === 0 && (
                        <div className="text-center py-6 text-xs text-slate-400">No transactions recorded for this period.</div>
                      )}
                      {(ledgerData?.entries || []).map((e) => {
                        const acctKind = e.type === 'VENDOR_PAYMENT' ? 'payments' : e.type === 'CONTRA' ? 'contra' : e.type === 'PURCHASE_RETURN' ? 'returns' : null;
                        const modalType = e.type === 'VENDOR_PAYMENT' ? 'payment' : e.type === 'CONTRA' ? 'contra' : e.type === 'PURCHASE_RETURN' ? 'return' : null;
                        const canModify = acctKind && (isAdmin || e.status === 'SUBMITTED');
                        return (
                          <div key={`${e.type}-${e.id}`} className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
                            <div>
                              <div className="font-bold flex items-center flex-wrap gap-1.5">
                                <span>{e.ref}</span>
                                <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-700 font-semibold">{e.type}</span>
                                <span className={`text-[10px] px-1.5 py-0.5 rounded font-bold ${STATUS_BADGE[e.status] || STATUS_BADGE.APPROVED}`}>{e.status}</span>
                              </div>
                              <div className="text-[11px] text-slate-500">{e.date} {e.detail ? `• ${e.detail}` : ''}</div>
                            </div>
                            <div className="flex items-center gap-2 ml-auto">
                              {acctKind && (
                                <div className="flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => downloadAndShareVendorAdvice({ vendor: selectedVendor, entry: e, ledgerData })}
                                    className="p-1.5 rounded-lg bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-600 hover:text-white transition"
                                    title={`Share WhatsApp Advice for ${e.ref}`}
                                  >
                                    <Share2 className="w-3.5 h-3.5" />
                                  </button>
                                  {canModify && (
                                    <button
                                      type="button"
                                      onClick={() => openActionModal(modalType, null, e)}
                                      className="p-1.5 rounded-lg bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 hover:bg-amber-500 hover:text-white transition"
                                      title={`Edit ${e.ref}`}
                                    >
                                      <Pencil className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                  {isAdmin && e.status === 'SUBMITTED' && (
                                    <button
                                      type="button"
                                      onClick={() => handleAccountingApprove(acctKind, e.id)}
                                      className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold"
                                    >
                                      ✓ Approve
                                    </button>
                                  )}
                                  {isAdmin && (
                                    <button
                                      type="button"
                                      onClick={() => handleAccountingDelete(acctKind, e.id, e.ref)}
                                      className="p-1.5 rounded-lg bg-rose-100 dark:bg-rose-950/60 text-rose-600 dark:text-rose-300 hover:bg-rose-600 hover:text-white transition"
                                      title={`Delete ${e.ref}`}
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                </div>
                              )}
                              <div className="text-right font-black min-w-[100px]">
                                <div>{formatINR(e.amount)}</div>
                                <div className="text-[10px] text-slate-500">
                                  {e.direction}
                                  {e.running_payable !== undefined && ` • Bal: ${formatINR(e.running_payable)}`}
                                </div>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {dossierTab === 'bills' && (
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex gap-1.5">
                        <button
                          type="button"
                          onClick={() => setBillsUnpaidOnly(false)}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-bold ${!billsUnpaidOnly ? 'bg-slate-900 dark:bg-emerald-600 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400'}`}
                        >
                          All ({selectedVendorBills.length})
                        </button>
                        <button
                          type="button"
                          onClick={() => setBillsUnpaidOnly(true)}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-bold ${billsUnpaidOnly ? 'bg-rose-600 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400'}`}
                        >
                          Unpaid / Overdue
                        </button>
                      </div>
                    </div>

                    <div className="space-y-2.5 max-h-[420px] overflow-y-auto pr-0.5">
                      {visibleVendorBills.length === 0 && (
                        <div className="text-center py-6 text-xs text-slate-400">
                          {billsUnpaidOnly ? 'No unpaid bills for this vendor!' : 'No purchase bills for this vendor yet.'}
                        </div>
                      )}
                      {visibleVendorBills.map((p) => {
                        const isExpanded = Boolean(expandedBillIds[p.id]);
                        const paidAmt = parseFloat(p.paid_amount || 0);
                        const grandAmt = parseFloat(p.grand_total || 0);
                        const payStatus = paidAmt >= grandAmt - 0.01 && grandAmt > 0 ? 'PAID' : (paidAmt > 0.01 ? 'PARTIAL' : 'UNPAID');
                        const canEditOrDelete = p.status !== 'APPROVED' || isAdmin;
                        const { dueDate, overdueDays } = p.status === 'APPROVED' && payStatus !== 'PAID'
                          ? computeBillDueInfo(p, selectedVendor?.payment_terms)
                          : { dueDate: '', overdueDays: 0 };

                        return (
                          <div key={p.id} className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800 space-y-2">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div>
                                <div className="font-bold text-sm flex items-center flex-wrap gap-1.5">
                                  <span>{p.purchase_number}</span>
                                  {p.supplier_invoice_no && <span className="text-xs text-slate-500">({p.supplier_invoice_no})</span>}
                                  <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold ${STATUS_BADGE[p.status] || ''}`}>{p.status}</span>
                                  {p.stock_synced ? (
                                    <span className="inline-flex items-center gap-0.5 text-[10px] px-2 py-0.5 rounded-full font-bold bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300">
                                      <Boxes className="w-3 h-3" /> Stock Synced ✓
                                    </span>
                                  ) : p.status === 'APPROVED' && (
                                    <span className="inline-flex items-center gap-0.5 text-[10px] px-2 py-0.5 rounded-full font-bold bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300">
                                      <AlertTriangle className="w-3 h-3" /> Not Synced
                                    </span>
                                  )}
                                  {p.status === 'APPROVED' && (
                                    <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold ${
                                      payStatus === 'PAID'
                                        ? 'bg-sky-100 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300'
                                        : payStatus === 'PARTIAL'
                                          ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300'
                                          : 'bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300'
                                    }`}>
                                      {payStatus}{payStatus === 'PARTIAL' ? ` (₹${paidAmt.toFixed(0)} paid)` : ''}
                                    </span>
                                  )}
                                  {overdueDays > 0 ? (
                                    <span className="inline-flex items-center gap-0.5 text-[10px] px-2 py-0.5 rounded-full font-extrabold bg-rose-600 text-white">
                                      <Clock className="w-3 h-3" /> OVERDUE {overdueDays}d
                                    </span>
                                  ) : dueDate && (
                                    <span className="text-[10px] px-2 py-0.5 rounded-full font-bold bg-amber-100 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300">
                                      Due {dueDate}
                                    </span>
                                  )}
                                </div>
                                <div className="text-[11px] text-slate-500">{p.invoice_date} • {p.entry_mode} • {p.items?.length || 0} item(s)</div>
                              </div>
                              <div className="text-right font-black text-base">{formatINR(p.grand_total)}</div>
                            </div>

                          {/* Expandable Items Breakdown Table */}
                          {isExpanded && Array.isArray(p.items) && p.items.length > 0 && (
                            <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 overflow-x-auto">
                              <table className="w-full text-[11px] text-left">
                                <thead className="bg-slate-100 dark:bg-slate-800 text-slate-500 font-bold uppercase text-[10px]">
                                  <tr>
                                    <th className="py-1.5 px-2">Item</th>
                                    <th className="py-1.5 px-2 text-right">Qty</th>
                                    <th className="py-1.5 px-2 text-right">Stock +</th>
                                    <th className="py-1.5 px-2 text-right">Rate</th>
                                    <th className="py-1.5 px-2 text-right">Total</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                                  {p.items.map((it, i) => {
                                    const stockQty = it.stock_qty ?? (parseFloat(it.qty || 0) * parseFloat(it.units_per_pack || 1));
                                    return (
                                      <tr key={it.id || i}>
                                        <td className="py-1.5 px-2 font-semibold">
                                          {it.raw_description}
                                          {it.product_id && <span className="ml-1 text-[9px] text-emerald-600 dark:text-emerald-400 font-bold">SKU✓</span>}
                                          {it.price_anomaly_flag && <span className="ml-1 text-[9px] text-amber-600 font-bold">↑Hike</span>}
                                        </td>
                                        <td className="py-1.5 px-2 text-right font-mono">{it.qty} <span className="text-[10px] text-slate-400">{it.unit || ''}</span></td>
                                        <td className="py-1.5 px-2 text-right font-mono text-sky-600 dark:text-sky-400">+{Number(stockQty).toFixed(2).replace(/\.00$/, '')}</td>
                                        <td className="py-1.5 px-2 text-right font-mono">{formatINR(it.unit_price)}</td>
                                        <td className="py-1.5 px-2 text-right font-mono font-bold">{formatINR(it.line_total)}</td>
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              </table>
                            </div>
                          )}

                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-slate-200 dark:border-slate-700/60">
                            <div className="flex flex-wrap items-center gap-3">
                              <button
                                type="button"
                                onClick={() => toggleBillExpand(p.id)}
                                className="inline-flex items-center gap-1 text-xs font-bold text-slate-600 dark:text-slate-300 hover:text-emerald-600"
                              >
                                {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                                <span>{isExpanded ? 'Hide Items' : `Preview Items (${p.items?.length || 0})`}</span>
                              </button>
                              {p.has_attachment && (
                                <button onClick={() => handleViewAttachment(p.id)} className="inline-flex items-center gap-1 text-xs font-bold text-sky-600 dark:text-sky-400 hover:underline">
                                  <Paperclip className="w-3.5 h-3.5" /> View Bill ({p.attachment_name})
                                </button>
                              )}
                            </div>
                            <div className="flex flex-wrap gap-1.5">
                              {canEditOrDelete && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => { setEditingPurchase(p); setPurchaseModalOpen(true); }}
                                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-200 dark:bg-slate-700 hover:bg-amber-500 hover:text-white text-xs font-bold transition"
                                    title="Edit / Modify Bill & Items"
                                  >
                                    <Pencil className="w-3 h-3" /> Edit
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setDeleteConfirmBill(p)}
                                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 hover:bg-rose-600 hover:text-white text-xs font-bold transition"
                                    title="Delete Bill (Reverses Stock & Payable)"
                                  >
                                    <Trash2 className="w-3 h-3" /> Delete
                                  </button>
                                </>
                              )}
                              {p.status === 'APPROVED' && payStatus !== 'PAID' && (
                                <button
                                  type="button"
                                  onClick={() => openActionModal('payment', p)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold"
                                >
                                  <IndianRupee className="w-3 h-3" /> Pay Bill
                                </button>
                              )}
                              {(p.status === 'DRAFT' || p.status === 'REJECTED') && (
                                <>
                                  <button onClick={() => handlePurchaseAction(p.id, 'submit')} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-sky-600 text-white text-xs font-bold">
                                    <Send className="w-3 h-3" /> Submit
                                  </button>
                                  {isAdmin && (
                                    <button onClick={() => handlePurchaseAction(p.id, 'approve', { sync_stock: true })} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-xs font-bold">
                                      <CheckCircle2 className="w-3 h-3" /> Approve & Add Stock
                                    </button>
                                  )}
                                </>
                              )}
                              {isAdmin && p.status === 'SUBMITTED' && (
                                <>
                                  <button onClick={() => handlePurchaseAction(p.id, 'approve', { sync_stock: true })} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-xs font-bold">
                                    <CheckCircle2 className="w-3 h-3" /> Approve & Add Stock
                                  </button>
                                  <button onClick={() => handlePurchaseAction(p.id, 'approve', { sync_stock: false })} className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-600 text-white text-xs font-bold" title="Approve accounting only without modifying stock">
                                    Approve (No Stock)
                                  </button>
                                  <button onClick={() => handlePurchaseAction(p.id, 'reject')} className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-rose-600 text-white text-xs font-bold">
                                    <XCircle className="w-3 h-3" /> Reject
                                  </button>
                                </>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: GLOBAL APPROVALS QUEUE (With Full Vendor, Linked Bill & Item Previews) */}
      {mainTab === 'approvals' && (
        <div className="space-y-3">
          {pendingApprovalsCount === 0 && (
            <div className="p-8 text-center rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-sm text-slate-500">
              All purchases, vendor payments, contra settlements, and returns are up to date.
            </div>
          )}

          {purchases.filter((p) => p.status === 'SUBMITTED').map((p) => {
            const vObj = vendors.find((v) => String(v.id) === String(p.vendor_id));
            const isExp = Boolean(expandedBillIds[p.id]);
            return (
              <div key={p.id} className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-800 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex items-center flex-wrap gap-2">
                      <span className="px-2 py-0.5 rounded-md bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 text-[10px] font-black uppercase">
                        Purchase Bill
                      </span>
                      <span className="font-black text-sm">{vObj?.business_name || 'Vendor'}</span>
                      <span className="text-xs font-bold text-slate-500">• {p.purchase_number}</span>
                      {p.supplier_invoice_no && <span className="text-xs text-slate-500">(Inv: {p.supplier_invoice_no})</span>}
                    </div>
                    <div className="text-xs text-slate-600 dark:text-slate-300 flex flex-wrap gap-x-3 gap-y-1">
                      <span>Bill Total: <strong className="text-emerald-700 dark:text-emerald-400">{formatINR(p.grand_total)}</strong></span>
                      <span>• Date: <strong>{p.invoice_date}</strong></span>
                      <span>• Items: <strong>{p.items?.length || 0} row(s)</strong></span>
                      {parseFloat(p.freight_charges || 0) > 0 && <span>• Freight: <strong>{formatINR(p.freight_charges)}</strong></span>}
                    </div>
                    {p.notes && <div className="text-[11px] text-slate-500">Notes: {p.notes}</div>}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => toggleBillExpand(p.id)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs font-bold"
                    >
                      {isExp ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                      {isExp ? 'Hide Items' : `Preview Items (${p.items?.length || 0})`}
                    </button>
                    <button
                      type="button"
                      onClick={() => { setEditingPurchase(p); setPurchaseModalOpen(true); }}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs font-bold"
                    >
                      <Pencil className="w-3 h-3" /> Edit
                    </button>
                    {p.has_attachment && (
                      <button onClick={() => handleViewAttachment(p.id)} className="px-3 py-1.5 rounded-lg bg-sky-100 dark:bg-sky-950 text-sky-700 dark:text-sky-300 text-xs font-bold">
                        View Bill
                      </button>
                    )}
                    {isAdmin && (
                      <>
                        <button onClick={() => handlePurchaseAction(p.id, 'approve', { sync_stock: true })} className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold">Approve & Add Stock</button>
                        <button onClick={() => handlePurchaseAction(p.id, 'approve', { sync_stock: false })} className="px-2.5 py-1.5 rounded-lg bg-slate-600 text-white text-xs font-bold">No Stock</button>
                        <button onClick={() => handlePurchaseAction(p.id, 'reject')} className="px-3 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-bold">Reject</button>
                      </>
                    )}
                  </div>
                </div>
                {isExp && p.items && p.items.length > 0 && (
                  <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                    <table className="w-full text-left text-[11px]">
                      <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                        <tr>
                          <th className="py-1.5 px-2.5">Item</th>
                          <th className="py-1.5 px-2.5 text-right">Billed Qty</th>
                          <th className="py-1.5 px-2.5 text-right">Stock +</th>
                          <th className="py-1.5 px-2.5 text-right">Rate</th>
                          <th className="py-1.5 px-2.5 text-right">Total</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800">
                        {p.items.map((it, idx2) => {
                          const sq = it.stock_qty ?? (parseFloat(it.qty || 0) * parseFloat(it.units_per_pack || 1));
                          return (
                            <tr key={it.id || idx2}>
                              <td className="py-1.5 px-2.5 font-semibold">
                                {it.raw_description}
                                {it.product_id && <span className="ml-1 text-[9px] text-emerald-600 font-bold">SKU✓</span>}
                              </td>
                              <td className="py-1.5 px-2.5 text-right font-mono">{it.qty} {it.unit || ''}</td>
                              <td className="py-1.5 px-2.5 text-right font-mono text-sky-600 dark:text-sky-400">+{Number(sq).toFixed(2).replace(/\.00$/, '')}</td>
                              <td className="py-1.5 px-2.5 text-right font-mono">{formatINR(it.unit_price)}</td>
                              <td className="py-1.5 px-2.5 text-right font-mono font-bold">{formatINR(it.line_total)}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            );
          })}

          {pendingPayments.filter((x) => x.status === 'SUBMITTED').map((x) => {
            const vObj = vendors.find((v) => String(v.id) === String(x.vendor_id));
            const linkedBill = x.purchase_id ? purchases.find((p) => String(p.id) === String(x.purchase_id)) : null;
            return (
              <div key={x.id} className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-sky-300 dark:border-sky-800 space-y-2.5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex items-center flex-wrap gap-2">
                      <span className="px-2 py-0.5 rounded-md bg-sky-100 dark:bg-sky-950/60 text-sky-800 dark:text-sky-300 text-[10px] font-black uppercase">
                        Vendor Payment ({x.payment_mode})
                      </span>
                      <span className="font-black text-sm">{vObj?.business_name || 'Vendor'}</span>
                      <span className="text-xs font-bold text-slate-500">• {x.payment_number}</span>
                    </div>
                    <div className="text-xs text-slate-600 dark:text-slate-300 flex flex-wrap gap-x-3 gap-y-1">
                      <span>Amount Paying: <strong className="text-sm text-emerald-700 dark:text-emerald-400">{formatINR(x.amount)}</strong></span>
                      <span>• Date: <strong>{x.payment_date}</strong></span>
                      {x.reference_number && <span>• Ref / UTR: <strong>{x.reference_number}</strong></span>}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {vObj && (
                      <button
                        type="button"
                        onClick={() => { setSelectedVendorId(vObj.id); setMainTab('dossier'); setDossierTab('ledger'); }}
                        className="px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs font-bold"
                      >
                        Open Vendor
                      </button>
                    )}
                    {isAdmin && (
                      <>
                        <button onClick={() => handleAccountingApprove('payments', x.id)} className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold">
                          Confirm & Approve
                        </button>
                        <button onClick={() => handleAccountingDelete('payments', x.id, x.payment_number)} className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold">
                          Delete
                        </button>
                      </>
                    )}
                  </div>
                </div>
                <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 text-[11px] flex flex-wrap gap-x-4 gap-y-1 text-slate-600 dark:text-slate-300">
                  <span>
                    <strong>Linked Bill:</strong>{' '}
                    {linkedBill
                      ? `${linkedBill.purchase_number}${linkedBill.supplier_invoice_no ? ` (${linkedBill.supplier_invoice_no})` : ''} — Bill Total ${formatINR(linkedBill.grand_total)}`
                      : 'On-Account Settlement (No specific bill linked)'}
                  </span>
                  {x.notes && <span><strong>Notes:</strong> {x.notes}</span>}
                  {vObj?.phone && <span><strong>Phone:</strong> {vObj.phone}</span>}
                </div>
              </div>
            );
          })}

          {pendingContra.filter((x) => x.status === 'SUBMITTED').map((x) => {
            const vObj = vendors.find((v) => String(v.id) === String(x.party_id));
            return (
              <div key={x.id} className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-purple-300 dark:border-purple-800 space-y-2">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center flex-wrap gap-2">
                      <span className="px-2 py-0.5 rounded-md bg-purple-100 dark:bg-purple-950/60 text-purple-800 dark:text-purple-300 text-[10px] font-black uppercase">
                        Contra Offset
                      </span>
                      <span className="font-black text-sm">{vObj?.business_name || 'Dual-Role Party'}</span>
                      <span className="text-xs font-bold text-slate-500">• {x.contra_number}</span>
                    </div>
                    <div className="text-xs text-slate-600 dark:text-slate-300 mt-1">
                      Offset Amount: <strong>{formatINR(x.amount)}</strong> • Date: <strong>{x.settlement_date}</strong>
                      {x.notes ? ` • ${x.notes}` : ''}
                    </div>
                  </div>
                  {isAdmin && (
                    <div className="flex items-center gap-2">
                      <button onClick={() => handleAccountingApprove('contra', x.id)} className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold">Confirm & Approve</button>
                      <button onClick={() => handleAccountingDelete('contra', x.id, x.contra_number)} className="px-3 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-bold">Delete</button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}

          {pendingReturns.filter((x) => x.status === 'SUBMITTED').map((x) => {
            const vObj = vendors.find((v) => String(v.id) === String(x.vendor_id));
            const linkedBill = x.purchase_id ? purchases.find((p) => String(p.id) === String(x.purchase_id)) : null;
            return (
              <div key={x.id} className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-800 space-y-2">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center flex-wrap gap-2">
                      <span className="px-2 py-0.5 rounded-md bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 text-[10px] font-black uppercase">
                        Purchase Return ({x.reason})
                      </span>
                      <span className="font-black text-sm">{vObj?.business_name || 'Vendor'}</span>
                      <span className="text-xs font-bold text-slate-500">• {x.return_number}</span>
                    </div>
                    <div className="text-xs text-slate-600 dark:text-slate-300 mt-1">
                      Return Credit: <strong>{formatINR(x.amount)}</strong> • Date: <strong>{x.return_date}</strong>
                      {linkedBill ? ` • Against: ${linkedBill.purchase_number} (${formatINR(linkedBill.grand_total)})` : ''}
                      {x.notes ? ` • ${x.notes}` : ''}
                    </div>
                  </div>
                  {isAdmin && (
                    <div className="flex items-center gap-2">
                      <button onClick={() => handleAccountingApprove('returns', x.id)} className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold">Confirm & Approve</button>
                      <button onClick={() => handleAccountingDelete('returns', x.id, x.return_number)} className="px-3 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-bold">Delete</button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* TAB 3: RATE MATRIX & PRICE ALERTS */}
      {mainTab === 'intelligence' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
            <h3 className="text-sm font-black flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-emerald-600" /> Product Cost vs Margin Matrix
            </h3>
            {priceOverview.length === 0 && <div className="text-xs text-slate-400">Approve purchases mapped to RAIS SKUs to build rate comparisons.</div>}
            <div className="space-y-2">
              {priceOverview.map((o) => (
                <div key={o.product_id} className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800 space-y-2 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-bold flex items-center flex-wrap gap-1.5">
                        <span>{o.product_name}</span>
                        {o.potential_savings > 0.01 && (
                          <span className="text-[10px] px-2 py-0.5 rounded-full font-extrabold bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300">
                            Save {formatINR(o.potential_savings)}/unit
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500">Latest: {o.latest_vendor} ({o.effective_date}) • {o.vendor_count} supplier(s)</div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="font-black">Cost {formatINR(o.latest_rate)} • Sell {formatINR(o.selling_price)}</div>
                      <div className={`text-[11px] font-bold ${o.margin >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                        Margin {formatINR(o.margin)} (Min {formatINR(o.min_rate)})
                      </div>
                    </div>
                  </div>
                  {Array.isArray(o.supplier_comparison) && o.supplier_comparison.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-1 border-t border-slate-200 dark:border-slate-700/60">
                      {o.supplier_comparison.map((sc, idx) => (
                        <span
                          key={sc.vendor_id || idx}
                          className={`inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-md font-bold ${
                            idx === 0
                              ? 'bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-700'
                              : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700'
                          }`}
                        >
                          {idx === 0 && '★ Cheapest: '}
                          {sc.vendor_name} — {formatINR(sc.latest_rate)}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>

          <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
            <h3 className="text-sm font-black flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-500" /> Price Hike Alerts
            </h3>
            {anomalies.length === 0 && <div className="text-xs text-slate-400">No price anomalies detected yet.</div>}
            <div className="space-y-2">
              {anomalies.map((a) => (
                <div key={a.id} className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-xs">
                  <div className="font-bold">{a.raw_description} — {formatINR(a.unit_price)}</div>
                  <div className="text-[11px] text-slate-600 dark:text-slate-400">{a.purchase_number} • {a.status} {a.override_reason ? `• Reason: ${a.override_reason}` : ''}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: MONTHLY GST PURCHASE REGISTER (CA EXPORT) */}
      {mainTab === 'gst' && (
        <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-black flex items-center gap-2">
                <FileText className="w-4 h-4 text-emerald-600" /> Monthly GST Purchase Register (Input Tax Credit for CA)
              </h3>
              <p className="text-[11px] text-slate-500">Approved vendor bills with Taxable Value, CGST/SGST split & Supplier GSTIN</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="month"
                value={gstMonth}
                onChange={(e) => setGstMonth(e.target.value)}
                className="px-3 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-bold"
              />
              <button
                type="button"
                onClick={() => loadGstRegister(gstMonth)}
                className="px-3 py-1.5 rounded-xl bg-slate-200 dark:bg-slate-800 text-xs font-bold"
              >
                {gstLoading ? 'Loading...' : 'Refresh'}
              </button>
              <button
                type="button"
                disabled={!gstRegister?.rows?.length}
                onClick={handleDownloadGstCsv}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white text-xs font-bold"
              >
                <Download className="w-3.5 h-3.5" /> Download CA CSV
              </button>
            </div>
          </div>

          {gstRegister?.summary && (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
              <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                <div className="text-[10px] font-bold uppercase text-slate-500">Approved Bills</div>
                <div className="text-base font-black">{gstRegister.summary.total_bills}</div>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                <div className="text-[10px] font-bold uppercase text-slate-500">Taxable Value</div>
                <div className="text-base font-black">{formatINR(gstRegister.summary.total_taxable)}</div>
              </div>
              <div className="p-2.5 rounded-xl bg-sky-50 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-900">
                <div className="text-[10px] font-bold uppercase text-sky-700 dark:text-sky-300">CGST Input</div>
                <div className="text-base font-black text-sky-700 dark:text-sky-300">{formatINR(gstRegister.summary.total_cgst)}</div>
              </div>
              <div className="p-2.5 rounded-xl bg-sky-50 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-900">
                <div className="text-[10px] font-bold uppercase text-sky-700 dark:text-sky-300">SGST Input</div>
                <div className="text-base font-black text-sky-700 dark:text-sky-300">{formatINR(gstRegister.summary.total_sgst)}</div>
              </div>
              <div className="p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900">
                <div className="text-[10px] font-bold uppercase text-emerald-700 dark:text-emerald-300">Total ITC Claimable</div>
                <div className="text-base font-black text-emerald-700 dark:text-emerald-300">{formatINR(gstRegister.summary.total_itc)}</div>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-900 text-white border border-slate-700">
                <div className="text-[10px] font-bold uppercase text-slate-300">Total Invoice Val</div>
                <div className="text-base font-black">{formatINR(gstRegister.summary.total_invoice_value)}</div>
              </div>
            </div>
          )}

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-100 dark:bg-slate-800 text-slate-500 font-bold uppercase text-[10px]">
                <tr>
                  <th className="py-2 px-3">Date</th>
                  <th className="py-2 px-3">Bill / Inv #</th>
                  <th className="py-2 px-3">Vendor & GSTIN</th>
                  <th className="py-2 px-3 text-right">Taxable</th>
                  <th className="py-2 px-3 text-right">CGST</th>
                  <th className="py-2 px-3 text-right">SGST</th>
                  <th className="py-2 px-3 text-right">Total ITC</th>
                  <th className="py-2 px-3 text-right">Grand Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {(gstRegister?.rows || []).length === 0 && (
                  <tr>
                    <td colSpan={8} className="py-8 text-center text-slate-400">
                      {gstLoading ? 'Loading GST register...' : `No approved purchase bills found for ${gstMonth}.`}
                    </td>
                  </tr>
                )}
                {(gstRegister?.rows || []).map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="py-2 px-3 font-mono">{r.invoice_date}</td>
                    <td className="py-2 px-3">
                      <div className="font-bold">{r.purchase_number}</div>
                      {r.supplier_invoice_no && <div className="text-[10px] text-slate-500">Inv: {r.supplier_invoice_no}</div>}
                    </td>
                    <td className="py-2 px-3">
                      <div className="font-bold">{r.vendor_name}</div>
                      <div className="text-[10px] font-mono text-slate-500">{r.vendor_gstin || 'No GSTIN'}</div>
                    </td>
                    <td className="py-2 px-3 text-right font-mono">{formatINR(r.taxable_value)}</td>
                    <td className="py-2 px-3 text-right font-mono text-sky-600 dark:text-sky-400">{formatINR(r.cgst)}</td>
                    <td className="py-2 px-3 text-right font-mono text-sky-600 dark:text-sky-400">{formatINR(r.sgst)}</td>
                    <td className="py-2 px-3 text-right font-mono font-bold text-emerald-600 dark:text-emerald-400">{formatINR(r.total_gst)}</td>
                    <td className="py-2 px-3 text-right font-mono font-black">{formatINR(r.grand_total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Purchase Builder Modal */}
      <PurchaseBuilderModal
        isOpen={purchaseModalOpen}
        onClose={() => { setPurchaseModalOpen(false); setEditingPurchase(null); }}
        vendors={vendors}
        products={products}
        initialVendorId={selectedVendorId}
        purchaseToEdit={editingPurchase}
        isAdmin={isAdmin}
        onSaved={() => {
          loadCore();
          if (selectedVendorId) loadPartyLedger(selectedVendorId);
        }}
      />

      {/* Delete Purchase Bill Confirmation Modal */}
      {deleteConfirmBill && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-3">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl p-5 w-full max-w-sm space-y-3 shadow-2xl">
            <h3 className="font-black text-base text-rose-600 dark:text-rose-400 flex items-center gap-2">
              <Trash2 className="w-4 h-4" />
              Delete Bill {deleteConfirmBill.purchase_number}?
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              Total: <strong>{formatINR(deleteConfirmBill.grand_total)}</strong> ({deleteConfirmBill.status})
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {deleteConfirmBill.stock_synced
                ? 'This will remove the bill, erase its price history, and subtract synced quantities back out of Depot Inventory stock.'
                : 'This will remove the purchase bill and any linked price history from the ledger.'}
            </p>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                disabled={deletingBill}
                onClick={() => setDeleteConfirmBill(null)}
                className="px-3 py-1.5 rounded-lg bg-slate-200 dark:bg-slate-800 text-xs font-bold"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deletingBill}
                onClick={handleConfirmDeleteBill}
                className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold disabled:opacity-50"
              >
                {deletingBill ? 'Deleting...' : 'Confirm Delete'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add / Edit Vendor Modal */}
      {vendorModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-sm p-3">
          <form onSubmit={handleSaveVendor} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl p-5 w-full max-w-md space-y-3 shadow-2xl">
            <div className="flex justify-between items-center">
              <h3 className="font-black text-base">
                {editingVendor ? `Edit Vendor (${editingVendor.customer_code})` : 'Onboard Vendor / Dual-Role Party'}
              </h3>
              <button type="button" onClick={() => { setVendorModalOpen(false); setEditingVendor(null); }}><X className="w-5 h-5" /></button>
            </div>
            <input required placeholder="Business Name (e.g. City Agencies, Jubilee)" value={vendorForm.business_name} onChange={(e) => setVendorForm({ ...vendorForm, business_name: e.target.value })} className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-sm" />
            <div className="grid grid-cols-2 gap-2">
              <input required placeholder="Contact Person" value={vendorForm.contact_person} onChange={(e) => setVendorForm({ ...vendorForm, contact_person: e.target.value })} className="px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-sm" />
              <input required placeholder="Phone Number" value={vendorForm.phone} onChange={(e) => setVendorForm({ ...vendorForm, phone: e.target.value })} className="px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-sm" />
            </div>
            <select value={vendorForm.party_type} onChange={(e) => setVendorForm({ ...vendorForm, party_type: e.target.value })} className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-sm font-semibold">
              <option value="SUPPLIER">Supplier Only</option>
              <option value="BOTH">Both (Supplier & Customer — e.g. City Agencies)</option>
            </select>
            <div className="grid grid-cols-2 gap-2">
              <input placeholder="GSTIN (Optional)" value={vendorForm.gstin} onChange={(e) => setVendorForm({ ...vendorForm, gstin: e.target.value })} className="px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-sm" />
              <input placeholder="Payment Terms (e.g. 7 Days)" value={vendorForm.payment_terms} onChange={(e) => setVendorForm({ ...vendorForm, payment_terms: e.target.value })} className="px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-sm" />
            </div>
            <div>
              <label className="block text-[10px] font-bold text-slate-500 mb-1">Opening Payable Balance (₹)</label>
              <input type="number" step="0.01" placeholder="Opening Payable Balance (₹)" value={vendorForm.opening_payable_balance} onChange={(e) => setVendorForm({ ...vendorForm, opening_payable_balance: e.target.value })} className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-sm" />
            </div>
            <button type="submit" className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-sm">
              {editingVendor ? 'Update Vendor' : 'Save Vendor'}
            </button>
          </form>
        </div>
      )}

      {/* Record / Edit Payment / Contra / Return Modal */}
      {actionModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-sm p-3">
          <form onSubmit={handleSubmitAction} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl p-5 w-full max-w-md space-y-3 shadow-2xl">
            <div className="flex justify-between items-center">
              <h3 className="font-black text-base capitalize">
                {actionModal.editId ? `Edit ${actionModal.ref || ''}` : (actionModal.type === 'payment' ? 'Record Vendor Payment' : actionModal.type === 'contra' ? 'Contra Mutual Offset' : 'Record Purchase Return')}
              </h3>
              <button type="button" onClick={() => setActionModal(null)}><X className="w-5 h-5" /></button>
            </div>
            <input type="date" required value={actionForm.date} onChange={(e) => setActionForm({ ...actionForm, date: e.target.value })} className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-sm" />
            <input type="number" step="0.01" required placeholder="Amount (₹)" value={actionForm.amount} onChange={(e) => setActionForm({ ...actionForm, amount: e.target.value })} className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-sm font-bold" />
            {actionModal.type === 'payment' && (
              <>
                <select value={actionForm.payment_mode} onChange={(e) => setActionForm({ ...actionForm, payment_mode: e.target.value })} className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-sm">
                  <option value="UPI">UPI</option>
                  <option value="BANK">Bank Transfer</option>
                  <option value="CASH">Cash</option>
                </select>
                <input placeholder="UTR / Reference (Optional)" value={actionForm.reference_number} onChange={(e) => setActionForm({ ...actionForm, reference_number: e.target.value })} className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-sm" />
              </>
            )}
            {actionModal.type === 'return' && (
              <>
                <select required value={actionForm.purchase_id} onChange={(e) => setActionForm({ ...actionForm, purchase_id: e.target.value })} className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-sm">
                  <option value="">Select Original Purchase Bill *</option>
                  {selectedVendorBills.map((b) => <option key={b.id} value={b.id}>{b.purchase_number} ({formatINR(b.grand_total)})</option>)}
                </select>
                <select value={actionForm.reason} onChange={(e) => setActionForm({ ...actionForm, reason: e.target.value })} className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-sm">
                  <option value="DAMAGED">Damaged Goods</option>
                  <option value="SHORT">Short Supply</option>
                  <option value="EXPIRED">Expired Goods</option>
                  <option value="RATE_DISPUTE">Rate Dispute</option>
                  <option value="OTHER">Other</option>
                </select>
              </>
            )}
            <input placeholder="Notes" value={actionForm.notes} onChange={(e) => setActionForm({ ...actionForm, notes: e.target.value })} className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-sm" />
            <button type="submit" disabled={submittingAction} className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-sm disabled:opacity-50">
              {submittingAction ? 'Saving...' : (isAdmin ? 'Save & Approve Now' : 'Submit for Admin Approval')}
            </button>
          </form>
        </div>
      )}

      {/* Merge Duplicate Account Modal */}
      {mergeModalOpen && selectedVendor && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4">
          <form onSubmit={handleMergeParty} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 max-w-md w-full space-y-3">
            <div className="flex justify-between items-center">
              <h3 className="font-black text-base flex items-center gap-1.5">
                <GitMerge className="w-4 h-4 text-amber-600" /> Merge Duplicate Into {selectedVendor.business_name}
              </h3>
              <button type="button" onClick={() => setMergeModalOpen(false)}><X className="w-5 h-5" /></button>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              All sales bills, payments, purchase bills, and previous item rates from the duplicate account you pick below will be moved into <strong>{selectedVendor.business_name}</strong> ({selectedVendor.customer_code}), and the duplicate entry will be removed.
            </p>
            {mergeError && (
              <div className="p-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300">
                {mergeError}
              </div>
            )}
            {mergeLoading ? (
              <div className="py-4 text-center text-xs text-slate-400">Loading accounts...</div>
            ) : (
              <select
                required
                value={mergeSourceId}
                onChange={(e) => setMergeSourceId(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-sm"
              >
                <option value="">Select duplicate account to merge &amp; remove *</option>
                {mergeCandidates.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.business_name} ({c.customer_code}) • {c.phone || 'No phone'} • {c.party_type || 'CUSTOMER'}
                  </option>
                ))}
              </select>
            )}
            <button
              type="submit"
              disabled={mergingParty || mergeLoading || !mergeSourceId}
              className="w-full py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-sm disabled:opacity-50"
            >
              {mergingParty ? 'Merging...' : `Merge into ${selectedVendor.business_name}`}
            </button>
          </form>
        </div>
      )}

      {/* Attachment Preview Modal */}
      {attachmentPreview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 max-w-2xl w-full space-y-3">
            <div className="flex justify-between items-center">
              <div className="font-bold text-sm">{attachmentPreview.purchase_number} — {attachmentPreview.attachment_name}</div>
              <button onClick={() => setAttachmentPreview(null)}><X className="w-5 h-5" /></button>
            </div>
            {attachmentPreview.attachment_mime?.startsWith('image/') ? (
              <img src={attachmentPreview.attachment_data} alt="Supplier bill" className="max-h-[75vh] mx-auto rounded-lg" />
            ) : (
              <a href={attachmentPreview.attachment_data} download={attachmentPreview.attachment_name} className="inline-block px-4 py-2 rounded-xl bg-emerald-600 text-white font-bold text-xs">
                Download {attachmentPreview.attachment_name}
              </a>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
