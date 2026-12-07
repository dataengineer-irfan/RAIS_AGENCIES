import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { 
  Sparkles, 
  MapPin, 
  Phone, 
  Search, 
  PanelLeftClose, 
  PanelLeftOpen, 
  LogOut, 
  User, 
  X, 
  ShieldCheck,
  Menu,
  Home,
  LayoutDashboard,
  Users,
  Package,
  Boxes,
  FileText,
  CreditCard,
  ShoppingBag,
  BarChart3,
  ChevronRight,
  Download,
  HardDrive,
  RefreshCw,
  Bell,
  Sun,
  Moon,
  Volume2,
  VolumeX,
  FileSpreadsheet,
  Compass
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { isSoundboxEnabled, setSoundboxEnabled } from '../utils/soundbox';
import { APP_BUILD_LABEL } from '../utils/appVersion';
import { backupApi } from '../services/api';
import { RaisLogo } from './RaisLogo';
import { ContinuousLiveTicker } from './DashboardLiveTicker';

export const Header = ({ 
  onToggleAI, 
  onGlobalSearch, 
  globalSearchTerm,
  sidebarOpen = true,
  onToggleSidebar,
  onHoverTopLeft,
  onLeaveTopLeft,
  activeTab = 'dashboard',
  onNavigate,
  onOpenInactiveReminder,
  alertsCount = 0
}) => {
  const { user, logout, hasRole } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const [soundboxActive, setSoundboxActive] = useState(isSoundboxEnabled);
  const [mobileSearchExpanded, setMobileSearchExpanded] = useState(false);
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [mobileNavDrawerOpen, setMobileNavDrawerOpen] = useState(false);
  const [isBackingUp, setIsBackingUp] = useState(false);
  const [backupMsg, setBackupMsg] = useState('');

  useEffect(() => {
    const handler = (e) => {
      if (e?.detail?.enabled !== undefined) {
        setSoundboxActive(e.detail.enabled);
      }
    };
    window.addEventListener('rais-soundbox-toggled', handler);
    return () => window.removeEventListener('rais-soundbox-toggled', handler);
  }, []);

  const handleMobileDownloadBackup = async () => {
    setIsBackingUp(true);
    try {
      const res = await backupApi.downloadExport();
      if (res?.filename === 'cancelled') {
        setIsBackingUp(false);
        return;
      }
      if (res?.method === 'share') {
        setBackupMsg('Backup shared! Check your selected app/folder.');
      } else {
        setBackupMsg('Downloading backup to your phone Downloads folder...');
      }
      setTimeout(() => setBackupMsg(''), 6000);
    } catch (err) {
      console.error('Backup failed:', err);
      alert('Could not download backup. Please check your network connection.');
    } finally {
      setIsBackingUp(false);
    }
  };

  return (
    <header className="bg-slate-900/95 backdrop-blur border-b border-slate-800 sticky top-0 z-20 transition-all pt-[env(safe-area-inset-top,0px)]">
      {/* ─── DESKTOP HEADER (md and above) ─── */}
      <div className="hidden md:flex h-16 px-4 sm:px-6 items-center justify-between gap-3">
        {/* Left section: Top-Left Toggle Bar + Continuous Scrolling Live Ticker (Expands to all available space) */}
        <div className="flex items-center gap-2 sm:gap-3 flex-1 min-w-0">
          {/* Top-Left Corner Toggle Bar Button */}
          <div 
            onMouseEnter={onHoverTopLeft}
            onMouseLeave={onLeaveTopLeft}
            className="flex relative group shrink-0"
          >
            <button
              onClick={onToggleSidebar}
              title={sidebarOpen ? "Collapse Navigation Panel (Ctrl+B)" : "Expand Navigation Panel (Ctrl+B)"}
              className={`p-2 rounded-xl border transition-all flex items-center justify-center ${
                sidebarOpen 
                  ? 'bg-slate-800/80 text-slate-300 hover:text-white hover:bg-slate-700 border-slate-700' 
                  : 'bg-amber-500 text-slate-950 hover:bg-amber-400 border-amber-400 shadow-md shadow-amber-500/20 scale-105'
              }`}
            >
              {sidebarOpen ? (
                <PanelLeftClose className="w-4 h-4" />
              ) : (
                <PanelLeftOpen className="w-4 h-4" />
              )}
            </button>
          </div>

          {/* Continuous Scrolling Live Operational Ticker */}
          <ContinuousLiveTicker className="w-full flex-1 min-w-0" />
        </div>

        {/* Compact Action Icons with Hover Tooltips (Icons Only) */}
        <div className="flex items-center gap-2 shrink-0">
          {/* 1. Depot Location & Order Desk (Only Icon with Tooltip) */}
          <div className="relative group">
            <button
              type="button"
              className="p-2 rounded-xl bg-slate-900/90 hover:bg-slate-800 border border-slate-800/80 hover:border-amber-500/50 text-slate-300 hover:text-amber-400 transition-all shadow-sm flex items-center justify-center active:scale-95"
              aria-label="Depot Location & Order Hotline"
            >
              <MapPin className="w-4 h-4 text-amber-500" />
            </button>
            {/* Hover Tooltip */}
            <div className="absolute right-0 top-full mt-2 hidden group-hover:flex flex-col gap-1 w-64 p-2.5 bg-slate-950 border border-slate-800 rounded-xl shadow-2xl z-50 pointer-events-none animate-in fade-in duration-150">
              <div className="flex items-center gap-1.5 text-xs font-bold text-amber-400">
                <MapPin className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                <span>RAIS Central Depot</span>
              </div>
              <p className="text-[11px] text-slate-300 leading-tight">
                Reddies Colony, Sundupalli Road, Rayachoty (516269), AP
              </p>
              <div className="flex items-center gap-1.5 text-[11px] text-emerald-400 font-mono font-bold mt-1 pt-1 border-t border-slate-800/80">
                <Phone className="w-3 h-3 text-emerald-400 shrink-0" />
                <span>Order Desk: 9347453135</span>
              </div>
            </div>
          </div>

          {/* 2. Global Alerts Bell (Only 🔔 Icon + 11 Counter Badge with Tooltip) */}
          {onOpenInactiveReminder && (
            <div className="relative group">
              <button
                onClick={onOpenInactiveReminder}
                className="relative p-2 rounded-xl bg-slate-900/90 hover:bg-slate-800 border border-slate-800/80 hover:border-amber-500/50 text-slate-300 hover:text-white transition-all shadow-sm flex items-center justify-center active:scale-95"
                aria-label="Stock & Outlet Re-Order Alerts"
              >
                <Bell className="w-4 h-4 text-amber-400" />
                {alertsCount > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-amber-500 text-slate-950 font-mono font-black text-[9px] flex items-center justify-center shadow-md">
                    {alertsCount > 99 ? '99+' : alertsCount}
                  </span>
                )}
              </button>
              {/* Hover Tooltip */}
              <div className="absolute right-0 top-full mt-2 hidden group-hover:block whitespace-nowrap px-2.5 py-1.5 bg-slate-950 border border-slate-800 rounded-lg shadow-xl z-50 pointer-events-none text-xs text-slate-200 animate-in fade-in duration-150">
                <span className="font-bold text-amber-400">{alertsCount}</span> Stock & Outlet Re-Order Alerts
              </div>
            </div>
          )}

          {/* 3. AI Assistant (Only ✨ Icon with Tooltip) */}
          <div className="relative group">
            <button
              onClick={onToggleAI}
              className="p-2 rounded-xl bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/30 text-amber-600 dark:text-amber-400 transition-all shadow-xs flex items-center justify-center active:scale-95"
              aria-label="Executive AI Assistant"
            >
              <Sparkles className="w-4 h-4 animate-pulse" />
            </button>
            {/* Hover Tooltip */}
            <div className="absolute right-0 top-full mt-2 hidden group-hover:block whitespace-nowrap px-2.5 py-1.5 bg-slate-950 border border-slate-800 rounded-lg shadow-xl z-50 pointer-events-none text-xs text-slate-200 animate-in fade-in duration-150">
              Executive AI Co-Pilot & Query Assistant
            </div>
          </div>

          {/* 4. 1-Click Dark/Light Theme Switcher (Clean Enclosure) */}
          <div className="relative group">
            <button
              onClick={toggleTheme}
              className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 dark:bg-slate-900/90 dark:hover:bg-slate-800 dark:text-slate-300 dark:border-slate-800/80 transition-all shadow-xs flex items-center justify-center active:scale-95"
              aria-label={theme === 'dark' ? "Switch to High-Clarity Light Theme" : "Switch to Executive Midnight Dark Theme"}
            >
              {theme === 'dark' ? (
                <Sun className="w-4 h-4 text-amber-400" />
              ) : (
                <Moon className="w-4 h-4 text-slate-700" />
              )}
            </button>
            {/* Hover Tooltip */}
            <div className="absolute right-0 top-full mt-2 hidden group-hover:block whitespace-nowrap px-2.5 py-1.5 bg-slate-950 border border-slate-800 rounded-lg shadow-xl z-50 pointer-events-none text-xs text-slate-200 animate-in fade-in duration-150">
              {theme === 'dark' ? "Switch to High-Clarity Light Theme" : "Switch to Executive Midnight Dark Theme"}
            </div>
          </div>

          {/* 5. Counter Soundbox Audio Chime Switcher */}
          <div className="relative group">
            <button
              onClick={() => {
                const next = !soundboxActive;
                setSoundboxActive(next);
                setSoundboxEnabled(next);
              }}
              className={`p-2 rounded-xl transition-all shadow-xs flex items-center justify-center active:scale-95 border ${
                soundboxActive
                  ? 'bg-emerald-500/10 text-emerald-600 border-emerald-500/30 dark:bg-emerald-500/20 dark:text-emerald-400 dark:border-emerald-500/40'
                  : 'bg-slate-100 text-slate-400 border-slate-200 dark:bg-slate-900/90 dark:text-slate-500 dark:border-slate-800/80'
              }`}
              aria-label={soundboxActive ? "Counter Soundbox: Active" : "Counter Soundbox: Muted"}
            >
              {soundboxActive ? (
                <Volume2 className="w-4 h-4 text-emerald-500 dark:text-emerald-400 animate-pulse" />
              ) : (
                <VolumeX className="w-4 h-4 text-slate-400 dark:text-slate-500" />
              )}
            </button>
            <div className="absolute right-0 top-full mt-2 hidden group-hover:block whitespace-nowrap px-2.5 py-1.5 bg-slate-950 border border-slate-800 rounded-lg shadow-xl z-50 pointer-events-none text-xs text-slate-200 animate-in fade-in duration-150">
              {soundboxActive ? "Soundbox Audio Chime: ACTIVE (Paytm/PhonePe Style)" : "Soundbox Audio Chime: MUTED"}
            </div>
          </div>
        </div>
      </div>

      {/* ─── NATIVE MOBILE APP BAR (< md) ─── */}
      <div className="md:hidden flex flex-col px-3 py-2">
        <div className="flex items-center justify-between gap-2 h-11">
          {/* Brand & Depot Identity + Mobile Menu Button */}
          <div className="flex items-center gap-1.5 min-w-0">
            <button
              onClick={() => setMobileNavDrawerOpen(true)}
              className="p-1.5 -ml-1 text-slate-300 hover:text-white hover:bg-slate-800 rounded-xl active:scale-95 transition shrink-0"
              title="Open Navigation Menu"
            >
              <Menu className="w-5 h-5 text-amber-400" />
            </button>
            <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-xl bg-[#0b1329] border border-amber-500/30 flex items-center justify-center p-0.5 shadow-md shadow-amber-500/10 shrink-0 overflow-hidden">
              <RaisLogo alt="RAIS" className="w-full h-full object-contain" />
            </div>
            <div className="flex items-center gap-1 min-w-0">
              <span className="text-[11px] sm:text-xs font-black tracking-wide text-white leading-tight truncate">RAIS</span>
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse shrink-0" />
            </div>
          </div>

          {/* Mobile Right Action Icons */}
          <div className="flex items-center gap-1 shrink-0">
            {/* Theme Toggle Button (Mobile) */}
            <button
              onClick={toggleTheme}
              className="p-1.5 sm:p-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 dark:bg-slate-800/80 dark:border-slate-700/80 dark:text-slate-300 shadow-xs transition-all active:scale-95 flex items-center justify-center"
              title="Toggle Theme"
            >
              {theme === 'dark' ? (
                <Sun className="w-4 h-4 text-amber-400" />
              ) : (
                <Moon className="w-4 h-4 text-slate-700" />
              )}
            </button>

            {/* Soundbox Toggle Button (Mobile) */}
            <button
              onClick={() => {
                const next = !soundboxActive;
                setSoundboxActive(next);
                setSoundboxEnabled(next);
              }}
              className={`p-1.5 sm:p-2 rounded-xl border transition-all active:scale-95 flex items-center justify-center ${
                soundboxActive
                  ? 'bg-emerald-500/10 text-emerald-600 border-emerald-500/30 dark:bg-emerald-500/20 dark:text-emerald-400'
                  : 'bg-slate-100 text-slate-400 border-slate-200 dark:bg-slate-800/80 dark:border-slate-700/80 dark:text-slate-500'
              }`}
              title={soundboxActive ? "Soundbox: Active" : "Soundbox: Muted"}
            >
              {soundboxActive ? (
                <Volume2 className="w-4 h-4 text-emerald-500 dark:text-emerald-400" />
              ) : (
                <VolumeX className="w-4 h-4 text-slate-400" />
              )}
            </button>

            {/* Search Expand Toggle */}
            <button
              onClick={() => setMobileSearchExpanded(!mobileSearchExpanded)}
              className={`p-1.5 sm:p-2 rounded-xl border transition-all ${
                mobileSearchExpanded || globalSearchTerm
                  ? 'bg-amber-500 text-slate-950 border-amber-400 shadow-sm'
                  : 'bg-slate-800/80 text-slate-300 border-slate-700/80 hover:text-white'
              }`}
              title="Search"
            >
              <Search className="w-4 h-4" />
            </button>

            {/* Global Re-Stock Alerts Notification Bell (Mobile) */}
            {onOpenInactiveReminder && (
              <button
                onClick={onOpenInactiveReminder}
                className="relative p-1.5 sm:p-2 rounded-xl bg-slate-800/80 border border-slate-700/80 text-amber-400 shadow-sm transition-all active:scale-95 flex items-center justify-center"
                title="Inactive Outlets & Re-Stock Alerts"
              >
                <Bell className="w-4 h-4 text-amber-400" />
                {alertsCount > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-amber-500 text-slate-950 font-mono font-black text-[9px] flex items-center justify-center shadow-md">
                    {alertsCount > 99 ? '99+' : alertsCount}
                  </span>
                )}
              </button>
            )}

            {/* AI Assistant Button */}
            <button
              onClick={onToggleAI}
              className="p-1.5 sm:p-2 rounded-xl bg-gradient-to-br from-amber-500/20 to-amber-600/20 border border-amber-500/40 text-amber-400 shadow-sm transition-all active:scale-95 flex items-center justify-center"
              title="AI Co-Pilot"
            >
              <Sparkles className="w-4 h-4 animate-pulse" />
            </button>

            {/* User Profile & Logout Avatar Button */}
            <button
              onClick={() => setProfileModalOpen(true)}
              className="w-8 h-8 rounded-xl bg-slate-800 border border-slate-700/80 text-amber-400 font-black text-xs flex items-center justify-center shadow-sm active:scale-95 transition-all hover:border-amber-500/50"
              title="Profile & Sign Out"
            >
              {user?.full_name?.charAt(0) || user?.username?.charAt(0) || 'A'}
            </button>
          </div>
        </div>

        {/* Continuous Scrolling Live Operational Ticker for Mobile */}
        <div className="pt-1.5 pb-1">
          <ContinuousLiveTicker className="w-full text-[11px]" />
        </div>

        {/* Collapsible Mobile Search Input */}
        {mobileSearchExpanded && (
          <div className="pt-2 pb-1 relative animate-in fade-in slide-in-from-top-2 duration-200">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              autoFocus
              value={globalSearchTerm}
              onChange={(e) => onGlobalSearch(e.target.value)}
              placeholder="Search outlets, SKUs, invoices..."
              className="w-full pl-8 pr-7 py-1.5 bg-slate-950 border border-amber-500/50 rounded-xl text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-amber-400"
            />
            {globalSearchTerm && (
              <button
                onClick={() => onGlobalSearch('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white text-xs font-bold"
              >
                ✕
              </button>
            )}
          </div>
        )}

        {/* ─── MOBILE USER PROFILE & SIGN OUT MODAL SHEET (PORTALED) ─── */}
        {profileModalOpen && typeof document !== 'undefined' && createPortal(
          <div 
            onClick={() => setProfileModalOpen(false)}
            className="fixed inset-0 z-[9999] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/80 backdrop-blur-sm animate-in fade-in duration-200"
          >
            <div 
              onClick={(e) => e.stopPropagation()}
              className="w-full sm:max-w-sm bg-slate-900 border border-slate-800 rounded-t-3xl sm:rounded-2xl p-5 shadow-2xl flex flex-col gap-4 animate-in slide-in-from-bottom-6 duration-200 max-h-[90vh] overflow-y-auto"
            >
              {/* Header */}
              <div className="flex items-center justify-between pb-3 border-b border-slate-800">
                <div className="flex items-center gap-3">
                  <div className="w-11 h-11 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-400 font-black text-base shadow-inner">
                    {user?.full_name?.charAt(0) || user?.username?.charAt(0) || 'A'}
                  </div>
                  <div>
                    <h3 className="text-sm font-black text-white">{user?.full_name || 'Admin User'}</h3>
                    <div className="flex items-center gap-1.5 mt-0.5">
                      <span className="whitespace-nowrap shrink-0 text-[10px] font-mono font-bold px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-400 uppercase tracking-wider">
                        {user?.role || 'ADMIN'}
                      </span>
                      <span className="text-[10px] text-slate-400">@{user?.username || 'admin'}</span>
                    </div>
                  </div>
                </div>
                <button
                  onClick={() => setProfileModalOpen(false)}
                  className="p-2 rounded-xl bg-slate-800 text-slate-400 hover:text-white active:scale-95 transition"
                  title="Close and Return to Main Screen"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* System Info */}
              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between py-2 px-3 bg-slate-950/70 rounded-xl border border-slate-800/80">
                  <span className="text-slate-400 text-xs">Primary Facility</span>
                  <span className="font-semibold text-slate-200 text-xs">Central Distribution (516269)</span>
                </div>
                <div className="flex items-center justify-between py-2 px-3 bg-slate-950/70 rounded-xl border border-slate-800/80">
                  <span className="text-slate-400 text-xs">Cloud Server</span>
                  <span className="font-mono text-emerald-400 text-[11px] flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                    Live (Render) • {APP_BUILD_LABEL}
                  </span>
                </div>
              </div>

              {/* Mobile 1-Click Backup & Audit Hub */}
              {(hasRole('ADMIN') || hasRole('OPERATOR')) && (
                <div className="flex flex-col gap-2 p-3 bg-slate-950/80 rounded-2xl border border-slate-800">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-200 text-xs font-bold flex items-center gap-1.5">
                      <HardDrive className="w-3.5 h-3.5 text-emerald-400" />
                      Data Vault & Backup
                    </span>
                    <span className="whitespace-nowrap shrink-0 text-[10px] text-emerald-400 font-semibold bg-emerald-500/10 px-2 py-0.5 rounded-full border border-emerald-500/20">
                      30-Day Rolling
                    </span>
                  </div>
                  
                  <div className="grid grid-cols-2 gap-2 mt-1">
                    <button
                      onClick={handleMobileDownloadBackup}
                      disabled={isBackingUp}
                      className="flex items-center justify-center gap-1.5 py-2 px-2 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-bold rounded-xl text-[11px] shadow-sm active:scale-95 transition disabled:opacity-50"
                      title="Direct GZIP Backup Download"
                    >
                      {isBackingUp ? (
                        <>
                          <RefreshCw className="w-3 h-3 animate-spin" />
                          <span>Saving...</span>
                        </>
                      ) : (
                        <>
                          <Download className="w-3 h-3" />
                          <span>Download .gz</span>
                        </>
                      )}
                    </button>

                    <button
                      onClick={() => {
                        setProfileModalOpen(false);
                        if (onNavigate) onNavigate('financial-audit');
                      }}
                      className="flex items-center justify-center gap-1.5 py-2 px-2 bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 font-bold rounded-xl text-[11px] border border-amber-500/30 active:scale-95 transition"
                      title="Open Financial Audit Hub"
                    >
                      <FileSpreadsheet className="w-3 h-3 text-amber-400" />
                      <span>Financial Audit</span>
                    </button>
                  </div>

                  {backupMsg && (
                    <p className="text-[10px] text-emerald-400 font-medium text-center animate-in fade-in">
                      ✓ {backupMsg}
                    </p>
                  )}
                </div>
              )}

              {/* Action Buttons: Return to Main Screen & Safe Sign Out */}
              <div className="flex flex-col gap-2 pt-2 border-t border-slate-800">
                <button
                  onClick={() => setProfileModalOpen(false)}
                  className="w-full flex items-center justify-center gap-2 py-2.5 px-4 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-bold rounded-xl text-xs uppercase tracking-wider transition-all active:scale-95 shadow-sm"
                >
                  ← Return to Main Screen
                </button>

                <button
                  onClick={() => {
                    if (window.confirm('Are you sure you want to sign out of RAIS Agencies workspace?')) {
                      setProfileModalOpen(false);
                      logout();
                    }
                  }}
                  className="w-full flex items-center justify-center gap-2 py-2.5 px-4 bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/40 text-rose-400 hover:text-rose-300 font-bold rounded-xl text-xs uppercase tracking-wider transition-all active:scale-95 shadow-sm"
                >
                  <LogOut className="w-4 h-4" />
                  <span>Sign Out of Workspace</span>
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

        {/* ─── MOBILE FULL NAVIGATION DRAWER (PORTALED) ─── */}
        {mobileNavDrawerOpen && typeof document !== 'undefined' && createPortal(
          <div 
            onClick={() => setMobileNavDrawerOpen(false)}
            className="md:hidden fixed inset-0 z-[9999] bg-slate-950/80 backdrop-blur-sm animate-in fade-in duration-200 flex"
          >
            <div 
              onClick={(e) => e.stopPropagation()}
              className="w-4/5 max-w-xs bg-slate-900 border-r border-slate-800 h-full flex flex-col p-4 pt-[max(1rem,env(safe-area-inset-top,0px))] pb-[max(1rem,env(safe-area-inset-bottom,0px))] shadow-2xl animate-in slide-in-from-left duration-200"
            >
              {/* Drawer Header */}
              <div className="flex items-center justify-between pb-3 border-b border-slate-800 shrink-0">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-[#0b1329] border border-amber-500/30 flex items-center justify-center p-0.5 shadow-md shadow-amber-500/10 shrink-0 overflow-hidden">
                    <RaisLogo alt="RAIS" className="w-full h-full object-contain" />
                  </div>
                  <div className="flex items-center gap-1.5">
                    <h3 className="text-xs font-black tracking-wider text-white">RAIS AGENCIES</h3>
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                  </div>
                </div>
                <button
                  onClick={() => setMobileNavDrawerOpen(false)}
                  className="p-1.5 rounded-lg bg-slate-800 text-slate-400 hover:text-white"
                  title="Close Navigation Menu"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Menu Items */}
              <div className="flex-1 overflow-y-auto py-3 space-y-1">
                {[
                  { id: 'dashboard', label: 'Operations Dashboard', icon: LayoutDashboard },
                  { id: 'customers', label: 'Outlets & Customers', icon: Users },
                  { id: 'catalogue', label: 'Product Catalogue', icon: Package },
                  { id: 'inventory', label: 'Inventory & Stock', icon: Boxes },
                  { id: 'billing', label: 'Billing & Invoices', icon: FileText },
                  { id: 'payments', label: 'Payment Settlements', icon: CreditCard, highlight: true },
                  { id: 'orders', label: 'Orders & Bookings', icon: ShoppingBag },
                  { id: 'reports', label: 'Financial Reports & Aging', icon: BarChart3 },
                  { id: 'ai', label: 'Executive AI Co-Pilot', icon: Sparkles },
                  ...(hasRole && (hasRole('ADMIN') || hasRole('OPERATOR')) ? [
                    { id: 'financial-audit', label: 'Financial Audit Hub (Excel/Dossiers)', icon: FileSpreadsheet, highlight: true },
                    { id: 'intelligence', label: 'Commercial Intelligence', icon: Compass, highlight: true },
                    { id: 'audit', label: 'Audit & Data Vault (Backup)', icon: ShieldCheck }
                  ] : [])
                ].map(item => {
                  const Icon = item.icon;
                  const isActive = activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      onClick={() => {
                        if (onNavigate) onNavigate(item.id);
                        setMobileNavDrawerOpen(false);
                      }}
                      className={`w-full flex items-center justify-between p-2.5 rounded-xl text-xs font-bold transition-all ${
                        isActive 
                          ? 'bg-amber-500 text-slate-950 shadow-md shadow-amber-500/20' 
                          : item.highlight 
                            ? 'text-emerald-400 hover:text-white hover:bg-emerald-500/10'
                            : 'text-slate-300 hover:text-white hover:bg-slate-800/60'
                      }`}
                    >
                      <div className="flex items-center gap-2.5">
                        <Icon className={`w-4 h-4 ${isActive ? 'text-slate-950' : item.highlight ? 'text-emerald-400' : 'text-slate-400'}`} />
                        <span>{item.label}</span>
                      </div>
                      <ChevronRight className={`w-3.5 h-3.5 ${isActive ? 'text-slate-950' : 'text-slate-600'}`} />
                    </button>
                  );
                })}
              </div>

              {/* Drawer Quick Backup CTA */}
              {(hasRole('ADMIN') || hasRole('OPERATOR')) && (
                <div className="pt-2 pb-1 shrink-0">
                  <button
                    onClick={handleMobileDownloadBackup}
                    disabled={isBackingUp}
                    className="w-full flex items-center justify-center gap-2 py-2.5 px-3 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-bold rounded-xl text-xs shadow-md active:scale-95 transition disabled:opacity-50"
                  >
                    {isBackingUp ? (
                      <>
                        <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                        <span>Generating Backup...</span>
                      </>
                    ) : (
                      <>
                        <Download className="w-3.5 h-3.5" />
                        <span>Download 1-Click Backup (.gz)</span>
                      </>
                    )}
                  </button>
                  {backupMsg && (
                    <p className="text-[10px] text-emerald-400 font-medium text-center mt-1">
                      ✓ {backupMsg}
                    </p>
                  )}
                </div>
              )}

              {/* Drawer Theme Switcher */}
              <div className="pt-2 pb-1 shrink-0">
                <button
                  onClick={toggleTheme}
                  className="w-full flex items-center justify-between p-2.5 bg-slate-950/80 hover:bg-slate-800 border border-slate-800 rounded-xl text-xs font-bold transition-all active:scale-95"
                >
                  <div className="flex items-center gap-2">
                    {theme === 'dark' ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4 text-indigo-500" />}
                    <span className="text-white">Appearance Theme</span>
                  </div>
                  <span className="whitespace-nowrap shrink-0 text-[10px] font-black uppercase px-2.5 py-0.5 rounded-full bg-amber-500 text-slate-950">
                    {theme === 'dark' ? '☀️ Switch to Light' : '🌙 Switch to Dark'}
                  </span>
                </button>
              </div>

              {/* Drawer Soundbox Toggle */}
              <div className="pt-1 pb-1 shrink-0">
                <button
                  onClick={() => {
                    const next = !soundboxActive;
                    setSoundboxActive(next);
                    setSoundboxEnabled(next);
                  }}
                  className="w-full flex items-center justify-between p-2.5 bg-slate-950/80 hover:bg-slate-800 border border-slate-800 rounded-xl text-xs font-bold transition-all active:scale-95"
                >
                  <div className="flex items-center gap-2">
                    {soundboxActive ? <Volume2 className="w-4 h-4 text-emerald-400" /> : <VolumeX className="w-4 h-4 text-slate-500" />}
                    <span className="text-white">Counter Soundbox</span>
                  </div>
                  <span className={`whitespace-nowrap shrink-0 text-[10px] font-black uppercase px-2.5 py-0.5 rounded-full ${
                    soundboxActive ? 'bg-emerald-500 text-slate-950' : 'bg-slate-800 text-slate-400'
                  }`}>
                    {soundboxActive ? '🔊 ACTIVE' : '🔇 MUTED'}
                  </span>
                </button>
              </div>

              {/* Return to Main Screen Button inside drawer */}
              <div className="pt-2 pb-1 shrink-0">
                <button
                  onClick={() => setMobileNavDrawerOpen(false)}
                  className="w-full flex items-center justify-center gap-2 py-2 px-3 bg-slate-800 hover:bg-slate-700 text-slate-300 font-semibold rounded-xl text-xs border border-slate-700/80 active:scale-95 transition"
                >
                  ← Return to Main Screen
                </button>
              </div>

              {/* Drawer Footer */}
              <div className="pt-3 border-t border-slate-800 text-[10px] text-slate-500 flex items-center justify-between shrink-0">
                <span>Near Reddies Colony</span>
                <span className="font-mono text-emerald-400">Hub Online • {APP_BUILD_LABEL}</span>
              </div>
            </div>
          </div>,
          document.body
        )}

      </div>
    </header>
  );
};
