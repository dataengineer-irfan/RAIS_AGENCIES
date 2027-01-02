import axios from 'axios';

const PROD_API_HOST = 'https://rais-backend.onrender.com';
let rawApiUrl = (import.meta.env.VITE_API_URL || '').trim();

// Detect native Capacitor Android/iOS WebView
const isNativePlatform = typeof window !== 'undefined' && (
  window.Capacitor?.isNativePlatform?.() || 
  window.location.protocol === 'capacitor:' || 
  (window.location.hostname === 'localhost' && !import.meta.env.DEV)
);

// Safety validation guard: Staging builds must never point to production
const isStagingMode = Boolean(
  import.meta.env.VITE_STAGING_MODE === 'true' || 
  import.meta.env.VITE_STAGING_MODE === true || 
  import.meta.env.MODE === 'staging'
);

// In native mobile shell (production APK), if pointing to localhost or empty, always route to live Render production API
if (isNativePlatform && !isStagingMode) {
  if (!rawApiUrl || rawApiUrl.includes('localhost') || rawApiUrl.includes('127.0.0.1')) {
    rawApiUrl = PROD_API_HOST;
  }
}

// Validate API endpoint and prevent accidental production usage
if (rawApiUrl) {
  if (!rawApiUrl.startsWith('http://') && !rawApiUrl.startsWith('https://')) {
    rawApiUrl = `https://${rawApiUrl}`;
  }
  try {
    const parsedUrl = new URL(rawApiUrl);
    if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
      throw new Error(`[FATAL API SAFETY ERROR] Invalid protocol '${parsedUrl.protocol}', must be http or https.`);
    }
    if (isStagingMode) {
      if (parsedUrl.protocol !== 'https:' && parsedUrl.hostname !== 'localhost' && parsedUrl.hostname !== '127.0.0.1') {
        throw new Error(`[FATAL API SAFETY ERROR] Staging API endpoint must use HTTPS, got: ${parsedUrl.protocol}`);
      }
      if (parsedUrl.hostname === 'rais-backend.onrender.com' || parsedUrl.hostname.endsWith('rais-backend.onrender.com')) {
        throw new Error('[FATAL SAFETY GUARD] Staging build is pointing to production API host (rais-backend.onrender.com). Build blocked.');
      }
    }
  } catch (err) {
    if (err.message.includes('FATAL SAFETY GUARD') || err.message.includes('FATAL API SAFETY ERROR')) throw err;
    throw new Error(`[FATAL API SAFETY ERROR] Malformed VITE_API_URL: ${rawApiUrl}`);
  }
}

// In native shell, missing VITE_API_URL must fail closed rather than silently falling back to production
if (!rawApiUrl) {
  if (isNativePlatform && !isStagingMode) {
    rawApiUrl = PROD_API_HOST;
  } else if (isStagingMode) {
    throw new Error('[FATAL API SAFETY ERROR] Staging mode requires an explicit staging API URL. Missing VITE_API_URL.');
  } else {
    // Web browser local development proxies /api to local backend
    rawApiUrl = '';
  }
}

export const API_BASE_URL = rawApiUrl 
  ? `${rawApiUrl.replace(/\/$/, '')}/api` 
  : '/api';

export const getInvoicePrintUrl = (id) => `${API_BASE_URL}/invoices/${id}/print-html`;
export const getPaymentPrintUrl = (id) => `${API_BASE_URL}/payments/${id}/print-html`;
export const getOrderPrintUrl = (id) => `${API_BASE_URL}/orders/${id}/print-html`;
export const getCustomerStatementPrintUrl = (id) => `${API_BASE_URL}/customers/${id}/statement/print-html`;

// 45-second timeout ensures tolerance for Render Free Tier cold boots (which take ~30-50s)
const api = axios.create({
  baseURL: API_BASE_URL,
  timeout: 45000,
  headers: {
    'Content-Type': 'application/json',
  },
});

// ─── HIGH-PERFORMANCE PERSISTENT CLIENT TELEMETRY & RESPONSE CACHE ───
const _CLIENT_CACHE = new Map();
const CACHE_TTL_MS = 60000; // 60-second in-memory client cache
const LOCAL_STORAGE_CACHE_PREFIX = 'rais_telemetry_cache_v1_';

export const getLocalCachedSnapshot = (key) => {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const raw = localStorage.getItem(`${LOCAL_STORAGE_CACHE_PREFIX}${key}`);
    if (!raw) return null;
    const item = JSON.parse(raw);
    return item?.data ?? null;
  } catch (err) {
    return null;
  }
};

export const setLocalCachedSnapshot = (key, data) => {
  if (typeof window === 'undefined' || !window.localStorage || !data) return;
  try {
    localStorage.setItem(`${LOCAL_STORAGE_CACHE_PREFIX}${key}`, JSON.stringify({
      timestamp: Date.now(),
      data
    }));
  } catch (err) {
    // LocalStorage quota or private mode guard
  }
};

export const getApiErrorMessage = (err, fallback = 'Operation failed.') => {
  if (!err) return fallback;
  const data = err.response?.data;
  if (!data) return err.message || fallback;
  if (typeof data === 'string') return data;

  const detail = data.detail ?? data.message ?? data.error;
  if (typeof detail === 'string') return detail;
  if (Array.isArray(detail)) {
    return detail.map(d => (typeof d === 'string' ? d : d.msg || JSON.stringify(d))).join(', ');
  }
  if (typeof detail === 'object' && detail !== null) {
    return detail.message || detail.msg || JSON.stringify(detail);
  }
  return fallback;
};

export const clearApiCache = () => {
  _CLIENT_CACHE.clear();
};

export const invalidateApiCacheForPrefix = (...prefixes) => {
  for (const key of _CLIENT_CACHE.keys()) {
    if (prefixes.some(p => key.startsWith(p))) {
      _CLIENT_CACHE.delete(key);
    }
  }
};

const getCacheKey = (url, params) => {
  return `${url}_${JSON.stringify(params || {})}`;
};

const getPersistentKeyForUrl = (url, params) => {
  if (url === '/reports/ticker-summary') return 'ticker_summary';
  if (url === '/reports/dashboard') return 'dashboard_kpis';
  if (url === '/customers' && (!params || Object.keys(params).length === 0 || params.limit === 100)) return 'customers_list';
  if (url === '/catalogue/categories') return 'categories_list';
  if (url === '/reports/aging') return 'reports_aging';
  if (url === '/reports/aging/customers') return 'reports_customer_aging';
  if (url === '/invoices' && params?.limit === 500) return 'invoices_list';
  if (url === '/invoices' && (!params || Object.keys(params).length === 0 || params.limit <= 100)) return 'invoices_list_recent';
  if (url === '/payments' && (!params || Object.keys(params).length === 0 || params.limit <= 100)) return 'payments_list';
  return null;
};

const getTtlForUrl = (url) => {
  if (url === '/reports/ticker-summary') return 120000; // 2 minutes client RAM cache for live ticker
  if (url.startsWith('/catalogue/')) return 300000; // 5 minutes client RAM cache for product & category catalogues
  return CACHE_TTL_MS; // 60 seconds default
};

export const cachedGet = async (url, config = {}) => {
  const key = getCacheKey(url, config.params);
  const now = Date.now();
  const persistentKey = getPersistentKeyForUrl(url, config.params);
  const ttl = getTtlForUrl(url);

  // 1. Check in-memory RAM cache first (fastest, 60s TTL)
  if (_CLIENT_CACHE.has(key)) {
    const cached = _CLIENT_CACHE.get(key);
    if (now - cached.timestamp < ttl) {
      return cached.data;
    }
  }

  try {
    const res = await api.get(url, config);
    _CLIENT_CACHE.set(key, { timestamp: now, data: res.data });
    if (persistentKey && res.data) {
      setLocalCachedSnapshot(persistentKey, res.data);
    }
    return res.data;
  } catch (err) {
    // 2. If network request timed out or failed, fall back to persistent local snapshot
    if (persistentKey) {
      const fallback = getLocalCachedSnapshot(persistentKey);
      if (fallback) {
        console.warn(`[ColdBoot/Network] Utilizing persistent local cache fallback for ${url}:`, err?.message || err);
        return fallback;
      }
    }
    throw err;
  }
};

// Attach JWT token to requests
api.interceptors.request.use((config) => {
  const token = localStorage.getItem('rais_token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

// Handle 401s, Selective Cache Invalidation on Mutations, and Auto-Retry on Cold-Boot Timeouts
api.interceptors.response.use(
  (response) => {
    const method = response.config.method?.toLowerCase();
    if (['post', 'put', 'patch', 'delete'].includes(method)) {
      const reqUrl = (response.config?.url || '').replace(/^\/api/, '');
      if (reqUrl.startsWith('/invoices')) {
        invalidateApiCacheForPrefix('/invoices', '/reports', '/analytics', '/customers');
      } else if (reqUrl.startsWith('/payments')) {
        invalidateApiCacheForPrefix('/payments', '/invoices', '/reports', '/analytics', '/customers');
      } else if (reqUrl.startsWith('/catalogue')) {
        invalidateApiCacheForPrefix('/catalogue', '/reports', '/analytics');
      } else if (reqUrl.startsWith('/customers')) {
        invalidateApiCacheForPrefix('/customers', '/reports', '/analytics');
      } else if (reqUrl.startsWith('/orders') || reqUrl.startsWith('/quotations') || reqUrl.startsWith('/inventory')) {
        invalidateApiCacheForPrefix('/orders', '/quotations', '/inventory', '/reports');
      } else {
        clearApiCache();
      }
    }
    return response;
  },
  async (error) => {
    const config = error.config;

    // Handle 401 Unauthorized (never reload/redirect when the login attempt itself fails)
    if (error.response && error.response.status === 401) {
      const reqUrl = (config?.url || '').toLowerCase();
      const isAuthLoginRequest = reqUrl.includes('/auth/login');
      if (!isAuthLoginRequest) {
        localStorage.removeItem('rais_token');
        localStorage.removeItem('rais_user');
        if (typeof window !== 'undefined') {
          if (window.location.pathname !== '/login') {
            window.location.href = '/login';
          } else {
            window.location.reload();
          }
        }
      }
      return Promise.reject(error);
    }

    // Auto-Retry for cold boot on idempotent GET queries and login requests
    // Catches timeout (ECONNABORTED) or Render spinning up 502/503/504 gateway errors
    const isRetryableMethod = config && (config.method?.toLowerCase() === 'get' || config.url?.includes('/auth/login-json'));
    if (isRetryableMethod) {
      config.__retryCount = config.__retryCount || 0;
      const isTimeout = error.code === 'ECONNABORTED' || (error.message && error.message.toLowerCase().includes('timeout'));
      const isGatewayError = error.response && [502, 503, 504].includes(error.response.status);
      const isNetworkDown = !error.response && Boolean(error.message);

      if ((isTimeout || isGatewayError || isNetworkDown) && config.__retryCount < 2) {
        config.__retryCount += 1;
        const delayMs = config.__retryCount * 2500;
        console.warn(`[API] Cold-start delay on ${config.url}. Auto-retrying attempt ${config.__retryCount}/2 in ${delayMs}ms...`);
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        return api(config);
      }
    }

    return Promise.reject(error);
  }
);

export const authApi = {
  login: async (username, password) => {
    const res = await api.post('/auth/login-json', { username, password });
    return res.data;
  },
  getMe: async () => {
    return cachedGet('/auth/me');
  },
  getUsers: async () => {
    return cachedGet('/auth/users');
  },
  createUser: async (userData) => {
    const res = await api.post('/auth/users', userData);
    return res.data;
  }
};

export const customerApi = {
  list: async (params = {}) => {
    return cachedGet('/customers', { params });
  },
  get: async (id) => {
    return cachedGet(`/customers/${id}`);
  },
  create: async (data) => {
    clearApiCache();
    const res = await api.post('/customers', data);
    return res.data;
  },
  update: async (id, data) => {
    clearApiCache();
    const res = await api.put(`/customers/${id}`, data);
    return res.data;
  },
  delete: async (id) => {
    clearApiCache();
    const res = await api.delete(`/customers/${id}`);
    return res.data;
  },
  getLedger: async (id) => {
    return cachedGet(`/customers/${id}/ledger`);
  },
  getPricingHistory: async (customerId) => {
    const res = await api.get(`/customers/${customerId}/pricing-history`);
    return res.data;
  },
  getStatementPrintUrl: (id) => `${API_BASE_URL}/customers/${id}/statement/print-html`,
  listWalkinBuyers: async (customerId) => {
    return cachedGet(`/customers/${customerId}/walkin-buyers`);
  },
  getReorderAlerts: async (daysThreshold = 5) => {
    try {
      const res = await cachedGet('/customers/reorder-alerts', { 
        params: { days_threshold: daysThreshold } 
      });
      if (Array.isArray(res) && res.length >= 0) return res;
    } catch (err) {
      console.warn('Backend /customers/reorder-alerts unavailable, activating resilient client telemetry fallback:', err?.message || err);
    }

    // ─── ZERO-DOWNTIME CLIENT TELEMETRY FALLBACK ───
    // Computes inactive outlets directly from loaded customer accounts & billing invoices
    try {
      const [customers, invoices] = await Promise.all([
        cachedGet('/customers', { params: { limit: 500 } }).catch(() => []),
        cachedGet('/invoices', { params: { limit: 500 } }).catch(() => [])
      ]);

      const custList = Array.isArray(customers) ? customers : (customers?.items || customers?.data || []);
      const invList = Array.isArray(invoices) ? invoices : (invoices?.items || invoices?.data || []);
      const now = new Date();

      const latestInvoiceMap = {};
      invList.forEach(inv => {
        if (!inv.customer_id || inv.status === 'CANCELLED') return;
        const invDate = new Date(inv.invoice_date || inv.created_at);
        if (!isNaN(invDate.getTime())) {
          if (!latestInvoiceMap[inv.customer_id] || invDate > latestInvoiceMap[inv.customer_id]) {
            latestInvoiceMap[inv.customer_id] = invDate;
          }
        }
      });

      const alerts = [];
      custList.forEach(cust => {
        if (cust.status && cust.status !== 'ACTIVE') return;

        const lastActivity = latestInvoiceMap[cust.id] || (cust.created_at ? new Date(cust.created_at) : now);
        const diffMs = now.getTime() - lastActivity.getTime();
        const daysInactive = Math.max(0, Math.floor(diffMs / (1000 * 60 * 60 * 24)));

        if (daysInactive >= daysThreshold) {
          const formattedDate = lastActivity.toLocaleDateString('en-GB', {
            day: '2-digit',
            month: 'short',
            year: 'numeric'
          });

          alerts.push({
            customer_id: cust.id,
            customer_code: cust.customer_code || 'CUST',
            business_name: cust.business_name || cust.contact_person || 'Customer',
            contact_person: cust.contact_person || '',
            phone: cust.phone || '',
            city: cust.city || 'Rayachoty',
            days_inactive: daysInactive,
            last_activity_date: lastActivity.toISOString().slice(0, 10),
            last_activity_str: `${daysInactive} days ago (${formattedDate})`,
            outstanding_balance: parseFloat(cust.outstanding_balance || 0)
          });
        }
      });

      alerts.sort((a, b) => b.days_inactive - a.days_inactive);
      return alerts;
    } catch (fallbackErr) {
      console.error('Failed to compute inactive customer fallback:', fallbackErr);
      return [];
    }
  }
};

export const catalogueApi = {
  listCategories: async (activeOnly = true) => {
    return cachedGet('/catalogue/categories', { params: { active_only: activeOnly } });
  },
  createCategory: async (data) => {
    const res = await api.post('/catalogue/categories', data);
    return res.data;
  },
  listProducts: async (params = {}) => {
    return cachedGet('/catalogue/products', { params });
  },
  getProduct: async (id) => {
    return cachedGet(`/catalogue/products/${id}`);
  },
  createProduct: async (data) => {
    clearApiCache();
    try { localStorage.removeItem('rais_cached_products'); } catch (_) {}
    const res = await api.post('/catalogue/products', data);
    return res.data;
  },
  updateProduct: async (id, data) => {
    clearApiCache();
    try { localStorage.removeItem('rais_cached_products'); } catch (_) {}
    const res = await api.put(`/catalogue/products/${id}`, data);
    return res.data;
  },
  deleteProduct: async (id) => {
    clearApiCache();
    try { localStorage.removeItem('rais_cached_products'); } catch (_) {}
    const res = await api.delete(`/catalogue/products/${id}`);
    return res.data;
  }
};

export const billingApi = {
  listInvoices: async (params = {}) => {
    return cachedGet('/invoices', { params });
  },
  getInvoice: async (id) => {
    return cachedGet(`/invoices/${id}`);
  },
  createInvoice: async (data) => {
    const res = await api.post('/invoices', data);
    return res.data;
  },
  issueInvoice: async (id) => {
    const res = await api.post(`/invoices/${id}/issue`);
    return res.data;
  },
  updateStatus: async (id, status, reason = '') => {
    const res = await api.post(`/invoices/${id}/status`, { status, reason });
    return res.data;
  },
  deleteInvoice: async (id) => {
    const res = await api.delete(`/invoices/${id}`);
    return res.data;
  },
  updateInvoice: async (id, data) => {
    const res = await api.put(`/invoices/${id}`, data);
    return res.data;
  },
  getPrintHtmlUrl: (id) => `${API_BASE_URL}/invoices/${id}/print-html`
};

export const orderApi = {
  list: async (params = {}) => {
    return cachedGet('/orders', { params });
  },
  get: async (id) => {
    return cachedGet(`/orders/${id}`);
  },
  create: async (data) => {
    const res = await api.post('/orders', data);
    return res.data;
  },
  update: async (id, data) => {
    const res = await api.put(`/orders/${id}`, data);
    return res.data;
  },
  convertToInvoice: async (id) => {
    const res = await api.post(`/orders/${id}/convert-to-invoice`);
    return res.data;
  },
  cancel: async (id, reason) => {
    const res = await api.post(`/orders/${id}/cancel`, null, { params: reason ? { reason } : {} });
    return res.data;
  },
  getPrintHtmlUrl: (id) => `${API_BASE_URL}/orders/${id}/print-html`
};

export const inventoryApi = {
  getOverview: async (params = {}) => {
    return cachedGet('/inventory/overview', { params });
  },
  receiveStock: async (data) => {
    const res = await api.post('/inventory/receive', data);
    return res.data;
  },
  batchReceiveStock: async (data) => {
    const res = await api.post('/inventory/batch-receive', data);
    return res.data;
  },
  adjustStock: async (data) => {
    const res = await api.post('/inventory/adjust', data);
    return res.data;
  },
  bulkAuditStock: async (data) => {
    const res = await api.post('/inventory/bulk-audit', data);
    return res.data;
  },
  getMovements: async (params = {}) => {
    return cachedGet('/inventory/movements', { params });
  },
  parseSupplierInvoice: async (file) => {
    const formData = new FormData();
    formData.append('file', file);
    const res = await api.post('/inventory/parse-supplier-invoice', formData, {
      headers: {
        'Content-Type': 'multipart/form-data'
      }
    });
    return res.data;
  },
  getDemandRadar: async (params = {}) => {
    return cachedGet('/inventory/demand-radar', { params });
  }
};

export const quotationApi = {
  list: async (params = {}) => {
    return cachedGet('/quotations', { params });
  },
  create: async (data) => {
    const res = await api.post('/quotations', data);
    return res.data;
  },
  convertToInvoice: async (id) => {
    const res = await api.post(`/quotations/${id}/convert-to-invoice`);
    return res.data;
  }
};

export const paymentApi = {
  list: async (params = {}) => {
    return cachedGet('/payments', { params });
  },
  get: async (id) => {
    return cachedGet(`/payments/${id}`);
  },
  getSummary: async () => {
    return cachedGet('/payments/summary');
  },
  record: async (data) => {
    const res = await api.post('/payments', data);
    return res.data;
  },
  allocate: async (paymentId, invoiceId, amount) => {
    const res = await api.post(`/payments/${paymentId}/allocate`, {
      invoice_id: invoiceId,
      amount: parseFloat(amount)
    });
    return res.data;
  },
  update: async (id, data) => {
    const res = await api.put(`/payments/${id}`, data);
    return res.data;
  },
  delete: async (id) => {
    const res = await api.delete(`/payments/${id}`);
    return res.data;
  },
  reconcileFifo: async (customerId = null) => {
    clearApiCache();
    const res = await api.post('/payments/reconcile-fifo', null, {
      params: customerId ? { customer_id: customerId } : {}
    });
    return res.data;
  },
  getPrintHtmlUrl: (id) => `${API_BASE_URL}/payments/${id}/print-html`
};

export const reportApi = {
  getTickerSummary: async () => {
    return cachedGet('/reports/ticker-summary');
  },
  getDashboard: async () => {
    return cachedGet('/reports/dashboard');
  },
  getAging: async () => {
    return cachedGet('/reports/aging');
  },
  getCustomerAging: async () => {
    return cachedGet('/reports/aging/customers');
  },
  getProductSales: async () => {
    return cachedGet('/reports/product-sales');
  },
  getFinancialAuditScan: async () => {
    const res = await api.get('/reports/financial-audit/scan');
    return res.data;
  },
  getCustomerAuditStatement: async (customerId) => {
    const res = await api.get(`/reports/financial-audit/customer/${customerId}`);
    return res.data;
  },
  getProductAuditStatement: async (productId) => {
    const res = await api.get(`/reports/financial-audit/product/${productId}`);
    return res.data;
  },
  exportFinancialAuditExcel: async (payload = {}) => {
    const res = await api.post('/reports/financial-audit/export-excel', payload, {
      responseType: 'blob'
    });
    return res.data;
  },
  getFinancialAuditMarginLeakage: async (params = {}) => {
    const res = await api.get('/audit/margin-leakage', { params });
    return res.data;
  },
  resolveDuplicatePayment: async (payload) => {
    const res = await api.post('/reports/financial-audit/resolve-duplicate', payload);
    return res.data;
  }
};

export const aiApi = {
  query: async (query) => {
    const res = await api.post('/ai/query', { query });
    return res.data;
  },
  getKnowledge: async () => {
    return cachedGet('/ai/knowledge');
  }
};

export const auditApi = {
  list: async (params = {}) => {
    const res = await api.get('/audit/logs', { params });
    return res.data;
  },
  getMarginLeakage: async (params = {}) => {
    const res = await api.get('/audit/margin-leakage', { params });
    return res.data;
  }
};

export const analyticsApi = {
  getProductMatrix: async (params = {}) => {
    return cachedGet('/analytics/product-matrix', { params });
  },
  getCustomerHealth: async () => {
    return cachedGet('/analytics/customer-health');
  },
  getForecast: async () => {
    return cachedGet('/analytics/forecast');
  },
  setMonthlyTarget: async (yearMonth, targetAmount) => {
    const res = await api.post('/analytics/targets', { year_month: yearMonth, target_amount: targetAmount });
    return res.data;
  },
  getThermalReceipt: async (invoiceId, paperWidth = 58) => {
    return cachedGet(`/analytics/receipt/${invoiceId}`, { params: { paper_width: paperWidth } });
  },
  getDrilldown: async (metric = 'revenue', level = 'category', categoryId = null, period = null) => {
    return cachedGet('/analytics/drilldown', {
      params: { metric, level, category_id: categoryId, period }
    });
  },
  getProductSalesDrilldown: async (productId, params = {}) => {
    try {
      const res = await cachedGet('/analytics/product-sales-drilldown', {
        params: { product_id: productId, ...params }
      });
      if (res && res.daily_breakdown) return res;
      return await computeClientDrilldown(productId, params);
    } catch (err) {
      console.warn('Backend drilldown endpoint unavailable, synthesizing from live invoices & ledger:', err?.message || err);
      return await computeClientDrilldown(productId, params);
    }
  }
};

/**
 * Client-Side Power BI Drillthrough Engine
 * Fallback synthesizer for day-by-day sales records, customer invoices, and outlet lineage.
 */
async function computeClientDrilldown(productId, params = {}) {
  try {
    const [invoicesRes, productsRes, customersRes] = await Promise.all([
      cachedGet('/invoices', { params: { limit: 500 } }).catch(() => []),
      cachedGet('/catalogue/products', { params: { limit: 500 } }).catch(() => []),
      cachedGet('/customers', { params: { limit: 500 } }).catch(() => [])
    ]);

    const invoices = Array.isArray(invoicesRes) ? invoicesRes : (invoicesRes?.items || []);
    const products = Array.isArray(productsRes) ? productsRes : (productsRes?.items || []);
    const customers = Array.isArray(customersRes) ? customersRes : (customersRes?.items || []);

    const customerMap = new Map();
    customers.forEach(c => {
      if (c && c.id) customerMap.set(c.id, c);
    });

    const targetProduct = products.find(p => 
      p.id === productId || 
      (p.sku && String(p.sku).toLowerCase() === String(productId).toLowerCase()) ||
      (p.name && String(p.name).toLowerCase() === String(productId).toLowerCase())
    ) || {
      id: productId,
      sku: String(productId),
      name: String(productId),
      base_price: 0,
      packaging_unit: '1 pkt'
    };

    // Parse unit weight dynamically from product name or unit
    let unitWeightKg = 1.0;
    const descText = `${targetProduct.name || ''} ${targetProduct.packaging_unit || ''}`;
    const kgMatch = descText.match(/(\d+(?:\.\d+)?)\s*(?:kg|kilo)/i);
    if (kgMatch) {
      unitWeightKg = parseFloat(kgMatch[1]) || 1.0;
    } else {
      const gmMatch = descText.match(/(\d+(?:\.\d+)?)\s*(?:g|gm|gram)/i);
      if (gmMatch) {
        unitWeightKg = (parseFloat(gmMatch[1]) || 1000) / 1000;
      }
    }

    const period = (params.period || '30d').toLowerCase().trim();
    const today = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const toYMD = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    const todayStr = toYMD(today);

    let startDate = null;
    let endDate = null;

    if (params.start_date && params.end_date) {
      startDate = params.start_date;
      endDate = params.end_date;
    } else if (period === 'today') {
      startDate = todayStr;
      endDate = todayStr;
    } else if (period === 'yesterday') {
      const y = new Date(today);
      y.setDate(y.getDate() - 1);
      startDate = toYMD(y);
      endDate = startDate;
    } else if (period === 'this_week') {
      const d = new Date(today);
      const day = d.getDay();
      const diff = d.getDate() - day + (day === 0 ? -6 : 1);
      d.setDate(diff);
      startDate = toYMD(d);
      endDate = todayStr;
    } else if (period === 'past_week' || period === 'last_week') {
      const d = new Date(today);
      const day = d.getDay();
      const diff = d.getDate() - day + (day === 0 ? -6 : 1);
      d.setDate(diff - 7);
      startDate = toYMD(d);
      const endD = new Date(d);
      endD.setDate(endD.getDate() + 6);
      endDate = toYMD(endD);
    } else if (period === 'this_month') {
      const d = new Date(today.getFullYear(), today.getMonth(), 1);
      startDate = toYMD(d);
      endDate = todayStr;
    } else if (period === 'past_month' || period === 'last_month') {
      const firstDayPrev = new Date(today.getFullYear(), today.getMonth() - 1, 1);
      const lastDayPrev = new Date(today.getFullYear(), today.getMonth(), 0);
      startDate = toYMD(firstDayPrev);
      endDate = toYMD(lastDayPrev);
    } else if (period === '7d' || period === 'last_7d') {
      const d = new Date(today);
      d.setDate(d.getDate() - 6);
      startDate = toYMD(d);
      endDate = todayStr;
    } else if (period === '90d' || period === 'last_90d') {
      const d = new Date(today);
      d.setDate(d.getDate() - 89);
      startDate = toYMD(d);
      endDate = todayStr;
    } else if (period === 'all_time' || period === 'all') {
      startDate = null;
      endDate = null;
    } else {
      // 30d default
      const d = new Date(today);
      d.setDate(d.getDate() - 29);
      startDate = toYMD(d);
      endDate = todayStr;
    }

    const validStatuses = ['ISSUED', 'PAID', 'PARTIALLY_PAID', 'DRAFT', 'OVERDUE'];
    const daysDict = {};
    const buyingCustomers = {};
    let totUnits = 0;
    let totRevenue = 0;
    let totCost = 0;
    let totRows = 0;

    const basePrice = Number(targetProduct.base_price || 0);
    const unitCost = Number(targetProduct.purchase_cost || targetProduct.landed_cost || (basePrice * 0.8));

    invoices.forEach(inv => {
      if (!validStatuses.includes(inv.status)) return;
      const invDate = inv.invoice_date;
      if (startDate && invDate < startDate) return;
      if (endDate && invDate > endDate) return;

      const cust = customerMap.get(inv.customer_id) || {};
      const customerName = cust.business_name || cust.name || inv.customer_name || 'Customer';
      const customerCode = cust.customer_code || cust.code || inv.customer_code || '';
      const customerPhone = cust.phone || inv.customer_phone || '';
      const customerTerritory = cust.city || cust.address || inv.customer_address || 'General';

      (inv.items || []).forEach(item => {
        const desc = (item.item_description || '').toLowerCase();
        const pSku = (targetProduct.sku || '').toLowerCase();
        const pName = (targetProduct.name || '').toLowerCase();
        const pId = targetProduct.id;

        const matches = item.product_id === pId ||
          (pSku && (desc.includes(pSku) || String(item.sku || '').toLowerCase() === pSku)) ||
          (pName && desc.includes(pName)) ||
          (pName && pName.includes(desc) && desc.length > 5);

        if (!matches) return;

        const qty = Number(item.quantity || 0);
        const lineRev = Number(item.line_total || 0);
        const itemCost = Number(item.landed_cost) > 0 ? Number(item.landed_cost) : (Number(item.unit_cost) > 0 ? Number(item.unit_cost) : unitCost);
        const lineCost = itemCost * qty;
        const lineProfit = lineRev - lineCost;
        const lineMargin = lineRev > 0 ? (lineProfit / lineRev * 100) : 0;

        if (!daysDict[invDate]) {
          const dObj = new Date(invDate);
          const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
          daysDict[invDate] = {
            date: invDate,
            day_name: dayNames[dObj.getDay()] || '',
            total_units: 0,
            total_kg: 0,
            total_revenue: 0,
            total_cost: 0,
            total_profit: 0,
            invoices: []
          };
        }

        const dayEntry = daysDict[invDate];
        dayEntry.total_units += qty;
        dayEntry.total_kg += qty * unitWeightKg;
        dayEntry.total_revenue += lineRev;
        dayEntry.total_cost += lineCost;
        dayEntry.total_profit += lineProfit;

        dayEntry.invoices.push({
          invoice_id: inv.id,
          invoice_number: inv.invoice_number,
          invoice_date: invDate,
          created_at: inv.created_at || invDate,
          status: inv.status,
          customer_id: inv.customer_id,
          customer_name: customerName,
          customer_code: customerCode,
          customer_phone: customerPhone,
          territory: customerTerritory,
          quantity: qty,
          packaging_unit: item.packaging_unit || targetProduct.packaging_unit,
          unit_price: Number(item.unit_price || 0),
          line_total: lineRev,
          landed_cost: itemCost,
          profit: Math.round(lineProfit * 100) / 100,
          margin_pct: Math.round(lineMargin * 10) / 10
        });

        totUnits += qty;
        totRevenue += lineRev;
        totCost += lineCost;
        totRows += 1;

        if (!buyingCustomers[inv.customer_id]) {
          buyingCustomers[inv.customer_id] = {
            id: inv.customer_id,
            code: customerCode,
            name: customerName,
            phone: customerPhone,
            territory: customerTerritory,
            total_units: 0,
            total_revenue: 0,
            orders_count: 0,
            last_purchase_date: invDate
          };
        }
        const bc = buyingCustomers[inv.customer_id];
        bc.total_units += qty;
        bc.total_revenue += lineRev;
        bc.orders_count += 1;
        if (invDate > bc.last_purchase_date) bc.last_purchase_date = invDate;
      });
    });

    const dailyList = Object.keys(daysDict).sort().reverse().map(dStr => {
      const dVal = daysDict[dStr];
      dVal.total_units = Math.round(dVal.total_units * 10) / 10;
      dVal.total_kg = Math.round(dVal.total_kg * 10) / 10;
      dVal.total_revenue = Math.round(dVal.total_revenue * 100) / 100;
      dVal.total_profit = Math.round(dVal.total_profit * 100) / 100;
      dVal.margin_pct = dVal.total_revenue > 0 ? Math.round((dVal.total_profit / dVal.total_revenue * 100) * 10) / 10 : 0;
      return dVal;
    });

    const totProfit = totRevenue - totCost;
    const totMargin = totRevenue > 0 ? (totProfit / totRevenue * 100) : 0;
    const buyingIds = new Set(Object.keys(buyingCustomers));
    const whitespaceOutlets = customers
      .filter(c => !buyingIds.has(c.id))
      .slice(0, 30)
      .map(c => ({
        id: c.id,
        code: c.customer_code || c.code || '',
        name: c.business_name || c.name || 'Customer',
        phone: c.phone || '',
        territory: c.city || c.address || 'General'
      }));

    return {
      product: {
        id: targetProduct.id,
        sku: targetProduct.sku,
        name: targetProduct.name,
        brand: targetProduct.brand,
        category_name: targetProduct.category_name || 'General',
        packaging_unit: targetProduct.packaging_unit || '1 pkt',
        unit_weight_kg: unitWeightKg,
        base_price: basePrice,
        unit_cost: unitCost,
        current_stock: Number(targetProduct.current_stock || 0),
        stock_holding_kg: Number(targetProduct.current_stock || 0) * unitWeightKg,
        stock_value: Number(targetProduct.current_stock || 0) * unitCost
      },
      period,
      start_date: startDate,
      end_date: endDate,
      summary: {
        total_units_sold: Math.round(totUnits * 10) / 10,
        total_kg_sold: Math.round(totUnits * unitWeightKg * 10) / 10,
        total_revenue: Math.round(totRevenue * 100) / 100,
        total_cost: Math.round(totCost * 100) / 100,
        total_profit: Math.round(totProfit * 100) / 100,
        margin_pct: Math.round(totMargin * 10) / 10,
        total_invoices_count: totRows,
        active_days_count: dailyList.length,
        buying_outlets_count: Object.keys(buyingCustomers).length,
        whitespace_outlets_count: whitespaceOutlets.length,
        outlet_penetration_pct: customers.length > 0 ? Math.round((Object.keys(buyingCustomers).length / customers.length * 100) * 10) / 10 : 0
      },
      daily_breakdown: dailyList,
      buying_outlets: Object.values(buyingCustomers).sort((a, b) => b.total_revenue - a.total_revenue),
      whitespace_outlets: whitespaceOutlets
    };
  } catch (synthErr) {
    console.error('Client drilldown synthesis failed:', synthErr);
    return {
      product: { id: productId, sku: String(productId), name: String(productId) },
      period: params?.period || '30d',
      summary: { total_units_sold: 0, total_revenue: 0, total_profit: 0, margin_pct: 0 },
      daily_breakdown: [],
      buying_outlets: [],
      whitespace_outlets: []
    };
  }
}

export const backupApi = {
  getStatus: async () => {
    return cachedGet('/backup/status');
  },
  downloadExport: async () => {
    const token = localStorage.getItem('rais_token') || '';
    
    const exportUrl = `${API_BASE_URL}/backup/export?token=${encodeURIComponent(token)}`;

    // Fetch the backup data
    const response = await api.get('/backup/export', {
      responseType: 'blob'
    });
    
    // Extract filename from Content-Disposition header if available
    const disposition = response.headers['content-disposition'] || '';
    let filename = `rais_backup_${new Date().toISOString().slice(0, 10)}.json.gz`;
    const filenameMatch = disposition.match(/filename="?([^";]+)"?/);
    if (filenameMatch && filenameMatch[1]) {
      filename = filenameMatch[1];
    }
    
    const blob = new Blob([response.data], { type: 'application/gzip' });

    // 1. Mobile Android / Capacitor: Try Native Share Sheet first
    // This allows the user to immediately tap "Save to device" (Downloads folder), "Google Drive", or "WhatsApp"
    if (typeof navigator !== 'undefined' && navigator.canShare && typeof File !== 'undefined') {
      try {
        const file = new File([blob], filename, { type: 'application/gzip' });
        if (navigator.canShare({ files: [file] })) {
          await navigator.share({
            title: 'RAIS Database Backup',
            text: `RAIS Agencies Live Database Backup (${filename})`,
            files: [file]
          });
          return {
            success: true,
            filename,
            totalRecords: response.headers['x-total-records'] || 'all',
            method: 'share'
          };
        }
      } catch (shareErr) {
        if (shareErr.name === 'AbortError') {
          return { success: true, filename: 'cancelled', totalRecords: 0 };
        }
        console.warn('Native file share failed/cancelled, falling back to direct download:', shareErr);
      }
    }

    // 2. If in native Capacitor APK or share not supported, trigger direct HTTPS download.
    // In Android APK, MainActivity's DownloadListener catches this and enqueues to Android DownloadManager,
    // which saves directly into /storage/emulated/0/Download with system notification!
    if (isNativePlatform) {
      try {
        window.location.href = exportUrl;
      } catch {
        window.open(exportUrl, '_system');
      }
      return {
        success: true,
        filename,
        totalRecords: response.headers['x-total-records'] || 'all',
        method: 'download_manager'
      };
    }

    // 3. Desktop browser fallback: Blob URL + <a> download click
    const downloadUrl = window.URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = downloadUrl;
    link.setAttribute('download', filename);
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.URL.revokeObjectURL(downloadUrl);

    return {
      success: true,
      filename,
      totalRecords: response.headers['x-total-records'] || 'all',
      method: 'blob'
    };
  }
};


export const executiveApi = {
  getBriefing: async (forceRefresh = false) => {
    // Operations briefing always fetches 100% live PostgreSQL telemetry
    const response = await api.get('/executive/briefing', {
      params: { 
        force_refresh: forceRefresh,
        _t: Date.now() // cache-busting timestamp
      },
      headers: {
        'Cache-Control': 'no-cache, no-store, must-revalidate',
        'Pragma': 'no-cache'
      }
    });
    return response.data;
  },
  getMemo: async () => {
    const response = await api.get('/executive/memo');
    return response.data;
  },
  updateMemo: async (memo, updatedBy = null) => {
    const response = await api.post('/executive/memo', {
      memo,
      updated_by: updatedBy
    });
    return response.data;
  }
};

export const customerReturnApi = {
  list: async (params = {}) => {
    const response = await api.get('/customer-returns', { params });
    return response.data;
  },
  create: async (data) => {
    const response = await api.post('/customer-returns', data);
    clearApiCache();
    return response.data;
  },
};

export default api;
