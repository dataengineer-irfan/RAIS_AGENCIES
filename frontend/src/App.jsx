import React, { useState, useEffect, useRef } from 'react';
import { useAuth } from './context/AuthContext';
import { LoginPage } from './pages/LoginPage';
import { Sidebar } from './components/Sidebar';
import { Header } from './components/Header';
import { HomePage } from './pages/HomePage';
import { DashboardPage } from './pages/DashboardPage';
import { CustomersPage } from './pages/CustomersPage';
import { VendorsPage } from './pages/VendorsPage';
import { CataloguePage } from './pages/CataloguePage';
import { InventoryPage } from './pages/InventoryPage';
import { OrdersPage } from './pages/OrdersPage';
import { BillingPage } from './pages/BillingPage';
import { PaymentsPage } from './pages/PaymentsPage';
import { ReportsPage } from './pages/ReportsPage';
import { AIAssistantPage } from './pages/AIAssistantPage';
import { AuditPage } from './pages/AuditPage';
import { FinancialAuditPage } from './pages/FinancialAuditPage';
import { IntelligenceStudioPage } from './pages/IntelligenceStudioPage';
import { InvoiceBuilderModal } from './components/InvoiceBuilderModal';
import { OrderBuilderModal } from './components/OrderBuilderModal';
import { PaymentModal } from './components/PaymentModal';
import { CustomerModal } from './components/CustomerModal';
import { InactiveCustomerReminderModal } from './components/InactiveCustomerReminderModal';
import { AIAssistantDrawer } from './components/AIAssistantDrawer';
import { MobileBottomNav } from './components/MobileBottomNav';
import { MobileQuickActionFab } from './components/MobileQuickActionFab';
import { customerApi, API_BASE_URL } from './services/api';
import { emitDataUpdated } from './utils/eventBus';

export const App = () => {
  const { isAuthenticated, user } = useAuth();
  const [activeTab, setActiveTab] = useState('billing');
  const [dashboardSubPage, setDashboardSubPage] = useState('overview');
  const [globalSearchTerm, setGlobalSearchTerm] = useState('');

  const [selectedCustomerIdForDossier, setSelectedCustomerIdForDossier] = useState(null);
  const [auditInitialParams, setAuditInitialParams] = useState(null);
  const [financialAuditInitialParams, setFinancialAuditInitialParams] = useState(null);
  const [openPurchaseTrigger, setOpenPurchaseTrigger] = useState(false);

  const handleNavigate = (target, payload = null) => {
    const dashboardSubPages = ['overview', 'forecast', 'targets', 'receivables', 'products', 'activity'];
    if (dashboardSubPages.includes(target)) {
      const sub = target === 'targets' ? 'forecast' : target;
      setDashboardSubPage(sub);
      setActiveTab('dashboard');
    } else {
      if (target === 'customers' && payload) {
        const custId = typeof payload === 'object' ? (payload.customer_id || payload.id) : payload;
        setSelectedCustomerIdForDossier(custId);
      }
      if (target === 'audit' && payload) {
        setAuditInitialParams(payload);
      }
      if (target === 'financial-audit' && payload) {
        setFinancialAuditInitialParams(payload);
      }
      setActiveTab(target);
    }
  };

  // ─── 24/7 KEEP-ALIVE CLIENT HEARTBEAT & APP RESUME WAKE-UP ───
  useEffect(() => {
    const pingBackend = () => {
      fetch(`${API_BASE_URL.replace(/\/api$/, '')}/health`).catch(() => {});
    };
    pingBackend();
    const interval = setInterval(pingBackend, 4 * 60 * 1000); // 4-minute heartbeat

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        pingBackend();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, []);

  // Contextual data refresh key
  const [dataRefreshKey, setDataRefreshKey] = useState(0);

  const handleDataRefresh = () => {
    setDataRefreshKey(k => k + 1);
    emitDataUpdated('app-data-refresh');
  };

  // Active re-order alerts count (reactive badge for Header & Dashboard)
  const [alertsCount, setAlertsCount] = useState(0);

  const fetchAlertsCount = () => {
    if (isAuthenticated) {
      customerApi.getReorderAlerts(5).then(res => {
        if (Array.isArray(res)) setAlertsCount(res.length);
      }).catch(() => {});
    }
  };

  useEffect(() => {
    fetchAlertsCount();
  }, [isAuthenticated, dataRefreshKey]);

  // ─── LEFT PANEL TOGGLE & TOP-LEFT CORNER HOVER ENGINE ───
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [sidebarPeeked, setSidebarPeeked] = useState(false);
  const peekTimeoutRef = useRef(null);

  // Modals state
  const [invoiceBuilderOpen, setInvoiceBuilderOpen] = useState(false);
  const [orderBuilderOpen, setOrderBuilderOpen] = useState(false);
  const [paymentModalOpen, setPaymentModalOpen] = useState(false);
  const [customerModalOpen, setCustomerModalOpen] = useState(false);
  const [inactiveReminderModalOpen, setInactiveReminderModalOpen] = useState(false);
  const [aiDrawerOpen, setAiDrawerOpen] = useState(false);
  const [childModalOpen, setChildModalOpen] = useState(false);

  // Contextual modal selections
  const [selectedCustForPayment, setSelectedCustForPayment] = useState(null);
  const [selectedInvForPayment, setSelectedInvForPayment] = useState(null);
  const [selectedCustForOrder, setSelectedCustForOrder] = useState(null);
  const [selectedCustForInvoice, setSelectedCustForInvoice] = useState(null);
  const [customerToEdit, setCustomerToEdit] = useState(null);

  const handleOpenInvoice = (cust = null) => {
    setSelectedCustForInvoice(cust);
    setInvoiceBuilderOpen(true);
  };

  const handleOpenPayment = (cust = null, inv = null) => {
    setSelectedCustForPayment(cust);
    setSelectedInvForPayment(inv);
    setPaymentModalOpen(true);
  };

  const handleOpenCustomerModal = (cust = null) => {
    setCustomerToEdit(cust);
    setCustomerModalOpen(true);
  };

  const handleOpenOrder = (cust = null) => {
    setSelectedCustForOrder(cust ? cust.id : null);
    setOrderBuilderOpen(true);
  };



  // Zero-Mouse Global Shortcuts (Vyapar / Khatabook / Tally style)
  // F2 or Alt+N: New Invoice
  // Alt+P: Record Payment
  // Alt+C: Add / Manage Customer
  // Ctrl+B / Cmd+B: Toggle Sidebar
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'F2') {
        e.preventDefault();
        handleOpenInvoice(null);
        return;
      }
      if (e.altKey && !e.ctrlKey && !e.metaKey) {
        const k = e.key.toLowerCase();
        if (k === 'n') {
          e.preventDefault();
          handleOpenInvoice(null);
          return;
        }
        if (k === 'p') {
          e.preventDefault();
          handleOpenPayment(null);
          return;
        }
        if (k === 'c') {
          e.preventDefault();
          handleOpenCustomerModal(null);
          return;
        }
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        setSidebarOpen(prev => !prev);
        setSidebarPeeked(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const handleToggleSidebar = () => {
    setSidebarOpen(prev => !prev);
    setSidebarPeeked(false);
  };

  const handleTopLeftHover = () => {
    if (!sidebarOpen) {
      if (peekTimeoutRef.current) clearTimeout(peekTimeoutRef.current);
      setSidebarPeeked(true);
    }
  };

  const handleTopLeftLeave = () => {
    if (!sidebarOpen) {
      peekTimeoutRef.current = setTimeout(() => {
        setSidebarPeeked(false);
      }, 400);
    }
  };

  const handleSidebarMouseEnter = () => {
    if (peekTimeoutRef.current) clearTimeout(peekTimeoutRef.current);
  };

  const handleSidebarMouseLeave = () => {
    if (!sidebarOpen && sidebarPeeked) {
      peekTimeoutRef.current = setTimeout(() => {
        setSidebarPeeked(false);
      }, 400);
    }
  };

  if (!isAuthenticated) {
    if (window.location.pathname.startsWith('/catalogue')) {
      window.location.replace('/catalogue.html');
      return null;
    }
    return <LoginPage />;
  }



  return (
    <div className="h-screen h-[100dvh] w-screen overflow-hidden bg-slate-950 flex relative">
      
      {/* ─── TOP-LEFT CORNER HOVER TRIGGER HOTSPOT (Active when collapsed on desktop) ─── */}
      {!sidebarOpen && (
        <div 
          onMouseEnter={handleTopLeftHover}
          onMouseLeave={handleTopLeftLeave}
          className="hidden md:block fixed top-0 left-0 w-20 h-16 z-50 pointer-events-auto cursor-pointer"
          title="Hover or Click Top-Left Corner to Peek Navigation"
        />
      )}

      {/* ─── FLOATING BACKDROP (When peeked over content) ─── */}
      {!sidebarOpen && sidebarPeeked && (
        <div 
          onClick={() => setSidebarPeeked(false)}
          className="fixed inset-0 bg-black/40 backdrop-blur-xs z-30 transition-opacity duration-300"
        />
      )}

      {/* ─── LEFT SIDEBAR PANEL ─── */}
      <Sidebar
        activeTab={activeTab}
        setActiveTab={(tab) => {
          handleNavigate(tab);
          if (sidebarPeeked) setSidebarPeeked(false);
        }}
        isOpen={sidebarOpen}
        isPeeked={sidebarPeeked}
        onToggle={handleToggleSidebar}
        onMouseEnter={handleSidebarMouseEnter}
        onMouseLeave={handleSidebarMouseLeave}
        onOpenInvoiceBuilder={() => setInvoiceBuilderOpen(true)}
      />

      {/* ─── MAIN CONTENT AREA ─── */}
      <div className="flex-1 flex flex-col min-w-0 h-screen h-[100dvh] overflow-hidden transition-all duration-300">
        <Header
          sidebarOpen={sidebarOpen}
          onToggleSidebar={handleToggleSidebar}
          onHoverTopLeft={handleTopLeftHover}
          onLeaveTopLeft={handleTopLeftLeave}
          onToggleAI={() => setAiDrawerOpen(!aiDrawerOpen)}
          globalSearchTerm={globalSearchTerm}
          onGlobalSearch={setGlobalSearchTerm}
          activeTab={activeTab}
          onNavigate={handleNavigate}
          onOpenInactiveReminder={() => setInactiveReminderModalOpen(true)}
          alertsCount={alertsCount}
        />

        <main className={`flex-1 flex flex-col pb-24 md:pb-0 ${activeTab === 'dashboard' ? 'p-2 sm:p-3 overflow-y-auto md:overflow-hidden' : 'px-2 py-2 sm:p-4 overflow-y-auto'} max-w-7xl w-full mx-auto`}>
          <div key={activeTab} className="animate-page-enter flex-1 flex flex-col min-h-0">
          {activeTab === 'home' && (
            <HomePage
              key={dataRefreshKey}
              dataRefreshKey={dataRefreshKey}
              onOpenInvoiceBuilder={() => handleOpenInvoice(null)}
              onOpenPaymentModal={() => handleOpenPayment()}
              onNavigate={handleNavigate}
            />
          )}

          {activeTab === 'dashboard' && (
            <DashboardPage
              onOpenInvoiceBuilder={() => handleOpenInvoice(null)}
              onOpenPaymentModal={() => handleOpenPayment()}
              onNavigate={handleNavigate}
              initialPage={dashboardSubPage}
              onOpenInactiveReminder={() => setInactiveReminderModalOpen(true)}
              onModalStateChange={setChildModalOpen}
              alertsCount={alertsCount}
            />
          )}

          {activeTab === 'intelligence' && (
            <IntelligenceStudioPage
              key={dataRefreshKey}
              onNavigate={handleNavigate}
              onOpenInvoiceBuilder={() => handleOpenInvoice(null)}
              onOpenPaymentModal={() => handleOpenPayment()}
            />
          )}

          {activeTab === 'customers' && (
            <CustomersPage
              key={dataRefreshKey}
              initialCustomerId={selectedCustomerIdForDossier}
              onOpenCustomerModal={handleOpenCustomerModal}
              onOpenPaymentForCustomer={(cust) => handleOpenPayment(cust, null)}
              onOpenInvoiceForCustomer={(cust) => handleOpenInvoice(cust)}
              onOpenOrderForCustomer={(cust) => handleOpenOrder(cust)}
            />
          )}

          {activeTab === 'vendors' && (
            <VendorsPage
              user={user}
              openPurchaseTrigger={openPurchaseTrigger}
              onPurchaseTriggerHandled={() => setOpenPurchaseTrigger(false)}
            />
          )}

          {activeTab === 'catalogue' && <CataloguePage key={dataRefreshKey} />}

          {activeTab === 'inventory' && <InventoryPage key={dataRefreshKey} />}

          {activeTab === 'orders' && (
            <OrdersPage
              key={dataRefreshKey}
              onOpenBillingForInvoice={(inv) => {
                handleDataRefresh();
                setActiveTab('billing');
              }}
            />
          )}

          {activeTab === 'billing' && (
            <BillingPage
              key={dataRefreshKey}
              onOpenInvoiceBuilder={() => handleOpenInvoice(null)}
              onOpenPaymentForInvoice={(inv) => handleOpenPayment({ id: inv.customer_id, business_name: inv.customer_name }, inv)}
              onNavigate={handleNavigate}
            />
          )}

          {activeTab === 'payments' && (
            <PaymentsPage
              key={dataRefreshKey}
              onOpenPaymentModal={handleOpenPayment}
              onNavigate={handleNavigate}
            />
          )}

          {activeTab === 'reports' && <ReportsPage key={dataRefreshKey} onNavigate={handleNavigate} />}

          {activeTab === 'ai' && <AIAssistantPage />}

          {activeTab === 'financial-audit' && (
            <FinancialAuditPage 
              key={dataRefreshKey} 
              onNavigate={handleNavigate} 
              initialParams={financialAuditInitialParams} 
            />
          )}

          {activeTab === 'audit' && (
            <AuditPage 
              initialParams={auditInitialParams} 
              onNavigate={handleNavigate} 
            />
          )}
          </div>
        </main>
      </div>

      {/* Global Modals */}
      <InvoiceBuilderModal
        isOpen={invoiceBuilderOpen}
        onClose={() => setInvoiceBuilderOpen(false)}
        onInvoiceCreated={handleDataRefresh}
        preselectedCustomer={selectedCustForInvoice}
      />

      <OrderBuilderModal
        isOpen={orderBuilderOpen}
        onClose={() => setOrderBuilderOpen(false)}
        onOrderCreated={handleDataRefresh}
        initialCustomerId={selectedCustForOrder}
      />

      <PaymentModal
        isOpen={paymentModalOpen}
        onClose={() => setPaymentModalOpen(false)}
        onPaymentSuccess={handleDataRefresh}
        preselectedCustomer={selectedCustForPayment}
        preselectedInvoice={selectedInvForPayment}
        initialCustomer={selectedCustForPayment}
        initialInvoice={selectedInvForPayment}
      />

      <CustomerModal
        isOpen={customerModalOpen}
        onClose={() => setCustomerModalOpen(false)}
        customerToEdit={customerToEdit}
      />

      <InactiveCustomerReminderModal
        isOpen={inactiveReminderModalOpen}
        onClose={() => setInactiveReminderModalOpen(false)}
        onSelectCustomerForOrder={(cust) => {
          setSelectedCustForOrder(cust.customer_id);
          setOrderBuilderOpen(true);
        }}
      />

      <AIAssistantDrawer
        isOpen={aiDrawerOpen}
        onClose={() => setAiDrawerOpen(false)}
      />

      {/* Mobile Floating Action Button (Quick Actions) */}
      <MobileQuickActionFab
        onOpenInvoice={() => handleOpenInvoice(null)}
        onOpenOrder={() => handleOpenOrder()}
        onOpenPurchase={() => {
          setOpenPurchaseTrigger(true);
          handleNavigate('vendors');
        }}
        onOpenCustomer={() => handleOpenCustomerModal()}
        onOpenAI={() => setAiDrawerOpen(true)}
        isOpenModal={invoiceBuilderOpen || orderBuilderOpen || paymentModalOpen || customerModalOpen || inactiveReminderModalOpen || aiDrawerOpen || childModalOpen || activeTab === 'payments'}
      />

      {/* Mobile Bottom Navigation (Visible on mobile screens) */}
      <MobileBottomNav
        activeTab={activeTab}
        setActiveTab={handleNavigate}
      />
    </div>
  );
};
