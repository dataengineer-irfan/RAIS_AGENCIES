/**
 * RAIS AGENCIES — High-Resolution Canvas Invoice Image Generator
 * Generates an ultra-crisp, branded PNG invoice receipt card client-side
 * with zero external dependencies for direct WhatsApp image sharing.
 */

import { getProductImageUrl, preloadImage, getTeluguCompanionPhrase } from './productMediaMap.js';
import { saveOrShareBlob } from './mobileHelpers.js';
import { summarizeInvoiceSettlement, resolveInvoiceBuyerInfo, isAnyCashOrWalkInAccount } from './creditAccountHelpers.js';
import { groupInvoiceItemsForDisplay } from './comboHelpers.js';
import { getActiveSeason, drawSeasonalBannerStrip } from './seasonalInvoice.js';
import {
  SANS_FONT,
  cleanDisplayText,
  formatDisplayTitleCase,
  formatCrossSellDisplayName,
  formatCrossSellUnit,
  getDynamicSkuLabel,
  polishTeluguText,
  drawRaisBrandHeaderLeft,
  drawQuickLinksAndQrBanner,
  drawThankYouFooter,
  numberToIndianWords,
  fitTextToWidth,
  buildPersonalThankYouText,
  drawSlantedStatusStamp,
  drawThreeCrossSellCardsStrip,
  CATALOGUE_QR_URL
} from './receiptCanvasHelpers.js';

export const deriveNextDispatchLabel = (invoiceDate, createdAt) => {
  try {
    const now = new Date();
    const todayIst = now.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    const invDateStr = invoiceDate ? String(invoiceDate).slice(0, 10) : todayIst;
    if (invDateStr !== todayIst) return '';

    let ref = now;
    if (createdAt) {
      let iso = String(createdAt).trim();
      if (!iso.endsWith('Z') && !iso.includes('+') && iso.includes('T')) iso += 'Z';
      const parsed = new Date(iso);
      if (!isNaN(parsed.getTime())) ref = parsed;
    }
    const hourStr = ref.toLocaleString('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', hour12: false });
    const hour = parseInt(hourStr, 10);
    if (isNaN(hour)) return '';
    if (hour < 11) return 'Next dispatch: Today 11 AM • Reorder before 10:30 AM';
    if (hour < 17) return 'Next dispatch: Today 5 PM • Reorder before 4:30 PM';
    return 'Next dispatch: Tomorrow 11 AM • Reorder before 10:30 AM';
  } catch {
    return '';
  }
};

export const formatInvoiceDateTime = (invoiceDate, createdAt) => {
  let datePart = invoiceDate || '';
  let timePart = '';

  if (createdAt) {
    try {
      let iso = String(createdAt).trim();
      // If server returned ISO datetime without timezone (e.g. '2026-09-12T08:11:00'), force UTC interpretation
      if (!iso.endsWith('Z') && !iso.includes('+') && !iso.includes('-') && iso.length > 10) {
        iso += 'Z';
      } else if (!iso.endsWith('Z') && !iso.includes('+') && iso.includes('T')) {
        iso += 'Z';
      }
      const d = new Date(iso);
      if (!isNaN(d.getTime())) {
        // Explicitly format to Indian Standard Time (IST / Asia/Kolkata)
        datePart = d.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric' });
        timePart = d.toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: true });
      }
    } catch {
      // fallback
    }
  }

  if (!timePart && datePart) {
    try {
      const d = new Date(datePart);
      if (!isNaN(d.getTime())) {
        datePart = d.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric' });
      }
    } catch {
      // fallback
    }
  }

  return { datePart, timePart, fullText: timePart ? `${datePart} • ${timePart}` : datePart };
};

export const formatCustomerDisplayName = (businessName, contactPerson) => {
  let bName = (businessName || '').trim();
  // Deduplicate any immediate consecutive duplicate parenthesized strings like "(Foo) (Foo)"
  bName = bName.replace(/\(([^)]+)\)\s*\(\1\)/gi, '($1)').trim();
  const cPerson = (contactPerson || '').trim();
  if (!bName) return cPerson || 'Valued Customer';
  if (!cPerson) return bName;
  if (bName.toLowerCase().includes(cPerson.toLowerCase())) return bName;
  return `${bName} (${cPerson})`;
};

const _isCashOrWalkInAccount = (customerContextText = '') => {
  const txt = String(customerContextText || '').trim();
  if (!txt) return false;
  return /\bcash\b|\bwalk[-\s]*in\b|\bcounter\s*(sale|account|customer)\b|\bretail\s*(account|customer)\b/i.test(txt);
};

const _isBulkCommercialItem = (name = '', sku = '', unit = '') => {
  const cn = String(name || '').toUpperCase();
  const cs = String(sku || '').toUpperCase().trim();
  const cu = String(unit || '').toUpperCase();
  if (/\bBOX(ES)?\b|BUCKET|BUKET|CONTAINER/i.test(cn)) return true;
  if (/^RAIS-(BOX|BKT)-|^RAIS-PAC-(PIZZ|PLAI|BUKE)/i.test(cs)) return true;
  if (/BUTTER\s*PAPER|GREASEPROOF|1000\s*SHEETS|MAYONIES\s*CUP|MAYO.*CUP/i.test(cn)) return true;
  if (/^RAIS-(PKG|PAC-MAYO|PAC-01|PAC-08|PAC-BUT|BUT-01)/i.test(cs)) return true;
  if (/\b(5\s*KG|5\s*LTR|2\.9\s*KG|1000\s*SHEETS)\b/i.test(`${cn} ${cu}`)) return true;
  return false;
};

const _getCrossSellFamily = (name = '', sku = '') => {
  const cn = String(name || '').toUpperCase();
  const cs = String(sku || '').toUpperCase().trim();
  if (/PIZZA\s*BOX/i.test(cn) || cs.startsWith('RAIS-PAC-PIZZ') || cs.startsWith('RAIS-PAC-PLAI') || cs === 'RAIS-BOX-01' || cs === 'RAIS-BOX-03' || cs === 'RAIS-BOX-06') return 'PIZZA_BOX';
  if (/BURGER\s*BOX/i.test(cn) || cs === 'RAIS-BOX-04' || cs === 'RAIS-BOX-05') return 'BURGER_BOX';
  if (/BUCKET|BUKET|CHICKEN\s*BOX/i.test(cn) || cs.startsWith('RAIS-BKT-') || cs.startsWith('RAIS-PAC-BUKE') || cs === 'RAIS-BOX-02') return 'BUCKET_BOX';
  if (/\bBOX(ES)?\b/i.test(cn) || cs.startsWith('RAIS-BOX-')) return 'BOX_OTHER';
  if (/TORTILLA|TORTILLAH|WRAP/i.test(cn)) return 'TORTILLA';
  if (/FRIES/i.test(cn)) return 'FRIES';
  if (/KETCHUP|KECHUP/i.test(cn)) return 'KETCHUP';
  if (/MAYO|MAYONNAISE|MAYONIES/i.test(cn)) return 'MAYO';
  if (/CHEESE\s*SHOT/i.test(cn)) return 'CHEESE_SHOTS';
  if (/CHEESY.*TRIANGLE|CORN\s*TRIANGLE/i.test(cn)) return 'CORN_TRIANGLE';
  if (/VEGGIE\s*BITE|VEGGIE\s*BALL/i.test(cn)) return 'VEGGIE_BITES';
  if (/MOZZARELLA|MOZEROLLA|CHEESE\s*SLICE|DICED\s*CHEESE|CREAMY\s*CHEESE/i.test(cn)) return 'CHEESE';
  if (/PERI\s*PERI/i.test(cn)) return 'PERI_PERI';
  if (/OREGANO/i.test(cn)) return 'OREGANO';
  if (/CHILLI\s*FLAKES|CHILLY\s*FLAKES/i.test(cn)) return 'CHILLI_FLAKES';
  if (/BUTTER\s*PAPER|GREASEPROOF/i.test(cn)) return 'BUTTER_PAPER';
  if (/TISSUE/i.test(cn)) return 'TISSUE';
  if (/MOMO/i.test(cn)) return 'MOMOS';
  if (/NUGGET/i.test(cn)) return 'NUGGETS';
  if (/PATTY|PATTIES/i.test(cn)) return 'PATTY';
  if (/BREADING|MARINADE/i.test(cn)) return 'BREADING';
  if (/PIZZA.*SAUCE|PASTA.*SAUCE/i.test(cn)) return 'PIZZA_SAUCE';
  if (/SWEET\s*CORN|BABY\s*CORN/i.test(cn)) return 'CORN';
  if (/MOJITO|CURACAO|BLUECUR|CRUSH|LIME\s*(AND|&)\s*MINT/i.test(cn) || cs.startsWith('RAIS-MOJ-')) return 'SYRUP';
  if (/SMILES/i.test(cn)) return 'SMILES';
  if (/SPRING\s*ROLL/i.test(cn)) return 'SPRING_ROLL';
  return cs || cn.replace(/[^A-Z0-9]+/g, '_');
};

const _isBoxFamily = (fam) => fam === 'PIZZA_BOX' || fam === 'BURGER_BOX' || fam === 'BUCKET_BOX' || fam === 'BOX_OTHER';

export const deriveRestockSuggestion = (
  items = [], 
  products = [], 
  explicitSuggestion = null, 
  customerContextText = '',
  recentPurchases = null
) => {
  const isCashAccount = _isCashOrWalkInAccount(customerContextText);
  const billHasBox = (items || []).some((it) => _isBoxFamily(_getCrossSellFamily(it?.item_description || it?.product_name || it?.name, it?.sku)));

  if (explicitSuggestion) {
    const expName = explicitSuggestion.name || '';
    const expSku = explicitSuggestion.sku || '';
    const expFam = _getCrossSellFamily(expName, expSku);
    const sameItemOnBill = (items || []).some((it) =>
      (explicitSuggestion.id && String(it?.product_id) === String(explicitSuggestion.id)) ||
      (expSku && it?.sku && String(it.sku).toUpperCase().trim() === expSku.toUpperCase().trim()) ||
      (_isBoxFamily(expFam) && billHasBox)
    );
    const blockedForCash = isCashAccount && _isBulkCommercialItem(expName, expSku, explicitSuggestion.packaging_unit);
    if (!sameItemOnBill && !blockedForCash) {
      const s = { ...explicitSuggestion };
      if (!s.image_url) s.image_url = getProductImageUrl(s);
      if (!s.telugu_note) s.telugu_note = getTeluguCompanionPhrase(s.name);
      // Sanitize packaging unit if box has KG
      if (/BOX|BUCKET|CONTAINER/i.test(s.name || '') && /KG/i.test(s.packaging_unit || '')) {
        s.packaging_unit = '100 NOS';
      }
      return s;
    }
  }

  // Fallback to cached product catalogue from localStorage if not provided
  if ((!products || !products.length) && typeof window !== 'undefined') {
    try {
      const cached = JSON.parse(localStorage.getItem('rais_cached_products') || '[]');
      if (Array.isArray(cached) && cached.length > 0) {
        products = cached;
      }
    } catch (_) {}
  }

  // 1. Analyze all items on the current or settled transaction
  const purchasedProductIds = new Set();
  const purchasedSkus = new Set();
  const transactionTexts = [];

  (items || []).forEach(item => {
    if (item.product_id) purchasedProductIds.add(String(item.product_id));
    const p = (products || []).find(x => String(x?.id) === String(item.product_id));
    if (p?.sku) purchasedSkus.add(p.sku.toUpperCase().trim());
    if (item.sku) purchasedSkus.add(item.sku.toUpperCase().trim());
    const combined = `${p?.name || ''} ${item.item_description || ''} ${item.product_name || ''} ${item.name || ''}`.toUpperCase();
    transactionTexts.push(combined);
  });

  if (customerContextText) {
    transactionTexts.push(customerContextText.toUpperCase());
  }

  const allTxText = transactionTexts.join(' ');

  // 1b. Analyze customer historical purchases (e.g. last 7 days) to disqualify already purchased items
  const recentProductIds = new Set();
  const recentSkus = new Set();
  const recentTexts = [];

  if (recentPurchases) {
    const now = new Date();
    // 7-day cutoff (YYYY-MM-DD)
    const cutoffDate = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];

    if (Array.isArray(recentPurchases)) {
      recentPurchases.forEach(item => {
        if (!item) return;
        if (typeof item === 'string') {
          recentSkus.add(item.toUpperCase().trim());
          recentProductIds.add(String(item));
        } else if (typeof item === 'object') {
          const itemDate = item.invoice_date || item.created_at || item.date;
          if (itemDate && String(itemDate).substring(0, 10) < cutoffDate) {
            return; // older than 7 days, allow re-recommendation
          }
          if (item.product_id) recentProductIds.add(String(item.product_id));
          if (item.sku) recentSkus.add(String(item.sku).toUpperCase().trim());
          const name = item.product_name || item.item_description || item.name || '';
          if (name) recentTexts.push(name.toUpperCase());
        }
      });
    } else if (typeof recentPurchases === 'object') {
      // Pricing history map format: { [productId]: { invoice_date, ... } }
      Object.entries(recentPurchases).forEach(([pid, info]) => {
        if (!info) return;
        const invDate = info.invoice_date || info.date;
        if (invDate && String(invDate).substring(0, 10) < cutoffDate) {
          return; // older than 7 days
        }
        recentProductIds.add(String(pid));
        const p = (products || []).find(x => String(x?.id) === String(pid));
        if (p?.sku) recentSkus.add(p.sku.toUpperCase().trim());
        if (p?.name) recentTexts.push(p.name.toUpperCase());
      });
    }
  }

  // 2. Detect Specific Category Purchases (to STRICTLY DISQUALIFY identical items)
  const hasPizzaBox = /PIZZA\s*BOX/i.test(allTxText);
  const hasBurgerBox = /BURGER\s*BOX/i.test(allTxText);
  const hasChickenBucket = /BUCKET|CHICKEN\s*BOX/i.test(allTxText);
  const hasButterPaper = /BUTTER\s*PAPER|GREASEPROOF/i.test(allTxText);
  const hasKetchup = /KETCHUP/i.test(allTxText);
  const hasMayo = /MAYO|MAYONNAISE/i.test(allTxText);
  const hasOregano = /OREGANO|PIZZA\s*SEASONING/i.test(allTxText);
  const hasCheese = /CHEESE|MOZZARELLA|MOZEROLLA/i.test(allTxText);
  const hasPizzaSauce = /PIZZA\s*SAUCE|PASTA\s*SAUCE|PIZZA\s*PASTA/i.test(allTxText);
  const hasFries = /FRIES|FRENCH\s*FRIES/i.test(allTxText);
  const hasPeriPeri = /PERI\s*PERI/i.test(allTxText);
  const hasBreading = /BREADING|MARINADE/i.test(allTxText);
  const hasTortilla = /TORTILLA|TORTILLAH|WRAP/i.test(allTxText);
  const hasPatty = /PATTY|PATTIES/i.test(allTxText);
  const hasMomosNuggets = /MOMO|NUGGET|POPS|POPCORN/i.test(allTxText);
  const hasAnyBox = hasPizzaBox || hasBurgerBox || hasChickenBucket || /BOX|BUCKET/i.test(allTxText);

  // Combined checks including recent 7-day purchases
  const recentAllText = recentTexts.join(' ');
  const hasRecentPeriPeri = hasPeriPeri || /PERI\s*PERI/i.test(recentAllText);
  const hasRecentMayo = hasMayo || /MAYO/i.test(recentAllText);
  const hasRecentOregano = hasOregano || /OREGANO/i.test(recentAllText);
  const hasRecentCheese = hasCheese || /CHEESE|MOZZARELLA|MOZEROLLA/i.test(recentAllText);
  const hasRecentKetchup = hasKetchup || /KETCHUP/i.test(recentAllText);
  const hasRecentFries = hasFries || /FRIES/i.test(recentAllText);
  const hasRecentBreading = hasBreading || /BREADING|MARINADE/i.test(recentAllText);
  const hasRecentTortilla = hasTortilla || /TORTILLA|WRAP/i.test(recentAllText);
  const hasRecentPatty = hasPatty || /PATTY/i.test(recentAllText);

  // General vertical affinity detection
  const isPizza = hasPizzaBox || hasCheese || hasPizzaSauce || /PIZZA|MOZEROLLA|MOZZARELLA|BASE\s*9|BASE\s*8/i.test(allTxText);
  const isBurger = hasBurgerBox || hasPatty || hasMayo || /BURGER|PATTY|BUN/i.test(allTxText);
  const isSnack = hasFries || hasMomosNuggets || /FRIES|MOMO|NUGGET|POPCORN|POPS|CHICKEN/i.test(allTxText);
  const isChicken = hasBreading || hasChickenBucket || /BREADING|MARINADE|CAJUN|CRISPY\s*CHICKEN/i.test(allTxText);
  const isWrap = hasTortilla || hasButterPaper || /TORTILLA|TORTILLAH|WRAP|SHAWARMA/i.test(allTxText);
  const isBeverage = /MOJITO|SYRUP|CRUSH|LIME|CURACAO|BLUECUR/i.test(allTxText);

  // 3. Strict Negative Disqualification Function
  const isDisqualified = (candidate) => {
    if (!candidate) return true;
    const candId = String(candidate.id || '');
    if (purchasedProductIds.has(candId) || recentProductIds.has(candId)) return true;
    const cSku = (candidate.sku || '').toUpperCase().trim();
    if (cSku && (purchasedSkus.has(cSku) || recentSkus.has(cSku))) return true;

    const cName = (candidate.name || '').toUpperCase();
    // Service fees like Delivery Charges should never be recommended as products
    if (cSku === 'RAIS-VEG-DELI' || /DELIVERY\s*CHARGE/i.test(cName)) return true;
    // Cash/walk-in accounts: never suggest wholesale takeaway boxes or bulk B2B catering packaging
    if (isCashAccount && _isBulkCommercialItem(cName, cSku, candidate.packaging_unit)) return true;

    // SKU-prefix family & Takeaway Box exclusion: if customer bought ANY box, block ALL takeaway boxes/buckets
    const isTakeawayBox = (/BOX|BUCKET|BUKET/i.test(cName) || cSku.startsWith('RAIS-BOX-') || cSku.startsWith('RAIS-BKT-') || cSku.startsWith('RAIS-PAC-PIZZ') || cSku.startsWith('RAIS-PAC-PLAI') || cSku.startsWith('RAIS-PAC-BUKE')) && !/BUTTER\s*PAPER|GREASEPROOF|TISSUE/i.test(cName);
    if (hasAnyBox && isTakeawayBox) return true;

    if (hasPizzaBox && /PIZZA\s*BOX/i.test(cName)) return true;
    if (hasBurgerBox && /BURGER\s*BOX/i.test(cName)) return true;
    if (hasChickenBucket && /BUCKET|CHICKEN\s*BOX/i.test(cName)) return true;
    if (hasButterPaper && /BUTTER\s*PAPER|GREASEPROOF/i.test(cName)) return true;
    if (hasRecentKetchup && /KETCHUP/i.test(cName)) return true;
    if (hasRecentMayo && /MAYO/i.test(cName)) return true;
    if (hasRecentOregano && /OREGANO/i.test(cName)) return true;
    if (hasRecentCheese && /CHEESE|MOZZARELLA|MOZEROLLA/i.test(cName)) return true;
    if (hasPizzaSauce && /PIZZA\s*SAUCE|PASTA\s*SAUCE/i.test(cName)) return true;
    if (hasRecentFries && /FRIES/i.test(cName)) return true;
    if (hasRecentPeriPeri && /PERI\s*PERI/i.test(cName)) return true;
    if (hasRecentBreading && /BREADING|MARINADE/i.test(cName)) return true;
    if (hasRecentTortilla && /TORTILLA|TORTILLAH|WRAP/i.test(cName)) return true;
    if (hasRecentPatty && /PATTY/i.test(cName)) return true;

    return false;
  };

  // 4. Fallback if product catalogue is not loaded
  if (!products || !products.length) {
    if (isCashAccount) {
      if (!hasRecentFries) {
        const pName = 'AMUL FRENCH FRIES 6MM';
        return {
          sku: 'RAIS-VEG-01',
          name: pName,
          packaging_unit: '2.5 KG PACKET',
          context_note: 'Best-Selling Snack Side',
          image_url: getProductImageUrl('RAIS-VEG-01', pName),
          telugu_note: getTeluguCompanionPhrase(pName),
          display_text: `📦 *BEST-SELLING SNACK SIDE:* ${pName} (2.5 KG PACKET) — _Ready for immediate delivery_`
        };
      }
      if (!hasRecentPeriPeri) {
        const pName = 'VKL PERI PERI SPRINKLER';
        return {
          sku: 'RAIS-BRD-03',
          name: pName,
          packaging_unit: '250 GRAMS PACKET',
          context_note: 'Top Seasoning for Fries',
          image_url: getProductImageUrl('RAIS-BRD-03', pName),
          telugu_note: getTeluguCompanionPhrase(pName),
          display_text: `📦 *TOP SEASONING FOR FRIES:* ${pName} (250G) — _Ready for immediate delivery_`
        };
      }
      const pName = 'DELMONTE TANDOORI MAYO';
      return {
        sku: 'RAIS-SAU-04',
        name: pName,
        packaging_unit: '1 KG PACKET',
        context_note: 'Popular Dip for Snacks',
        image_url: getProductImageUrl('RAIS-SAU-04', pName),
        telugu_note: getTeluguCompanionPhrase(pName),
        display_text: `📦 *POPULAR DIP FOR SNACKS:* ${pName} (1 KG) — _Ready for immediate delivery_`
      };
    }
    if (isPizza) {
      if (!hasRecentOregano) {
        const pName = 'BIG BELL OREGANO SEASONING';
        return {
          sku: 'RAIS-SAU-06',
          name: pName,
          packaging_unit: '1 PACKET',
          context_note: 'In Stock for your Pizzas',
          image_url: getProductImageUrl('RAIS-SAU-06', pName),
          telugu_note: getTeluguCompanionPhrase(pName),
          display_text: `📦 *IN STOCK FOR YOUR PIZZAS:* ${pName} (1 PACKET) — _Ready for immediate delivery_`
        };
      }
      if (!hasRecentCheese) {
        const pName = 'MILKY MIST MOZZARELLA CHEESE';
        return {
          sku: 'RAIS-CHS-01',
          name: pName,
          packaging_unit: '1 KG PACKET',
          context_note: 'Premium Pizza Mozzarella',
          image_url: getProductImageUrl('RAIS-CHS-01', pName),
          telugu_note: getTeluguCompanionPhrase(pName),
          display_text: `📦 *PREMIUM PIZZA MOZZARELLA:* ${pName} (1 KG) — _Ready for immediate delivery_`
        };
      }
    }
    if (isBurger) {
      if (!hasRecentMayo) {
        const pName = 'DELMONTE TANDOORI MAYO';
        return {
          sku: 'RAIS-SAU-04',
          name: pName,
          packaging_unit: '1 KG PACKET',
          context_note: 'In Stock for your Burgers',
          image_url: getProductImageUrl('RAIS-SAU-04', pName),
          telugu_note: getTeluguCompanionPhrase(pName),
          display_text: `📦 *IN STOCK FOR YOUR BURGERS:* ${pName} (1 KG) — _Ready for immediate delivery_`
        };
      }
      if (!hasRecentFries) {
        const pName = 'AMUL FRENCH FRIES 6MM';
        return {
          sku: 'RAIS-VEG-01',
          name: pName,
          packaging_unit: '2.5 KG PACKET',
          context_note: 'Best-Selling Burger Side',
          image_url: getProductImageUrl('RAIS-VEG-01', pName),
          telugu_note: getTeluguCompanionPhrase(pName),
          display_text: `📦 *BEST-SELLING BURGER SIDE:* ${pName} (2.5 KG) — _Ready for immediate delivery_`
        };
      }
      if (!hasRecentPeriPeri) {
        const pName = 'VKL PERI PERI SPRINKLER';
        return {
          sku: 'RAIS-BRD-03',
          name: pName,
          packaging_unit: '1 PACKET',
          context_note: 'Top Seasoning for Fries',
          image_url: getProductImageUrl('RAIS-BRD-03', pName),
          telugu_note: getTeluguCompanionPhrase(pName),
          display_text: `📦 *TOP SEASONING FOR FRIES:* ${pName} (1 PACKET) — _Ready for immediate delivery_`
        };
      }
    }
    if (isWrap) {
      if (hasTortilla && !hasButterPaper) {
        const pName = 'PRINTED GREASEPROOF BUTTER PAPER';
        return {
          sku: 'RAIS-BOX-08',
          name: pName,
          packaging_unit: '1000 SHEETS',
          context_note: 'Greaseproof Wrapping Paper',
          image_url: getProductImageUrl('RAIS-BOX-08', pName),
          telugu_note: getTeluguCompanionPhrase(pName),
          display_text: `📦 *GREASEPROOF WRAPPING PAPER:* ${pName} (1000 SHEETS) — _Ready for immediate delivery_`
        };
      }
    }
    if (!hasRecentPeriPeri) {
      const defaultName = 'VKL PERI PERI SPRINKLER';
      return {
        sku: 'RAIS-BRD-03',
        name: defaultName,
        packaging_unit: '1 PACKET',
        context_note: 'In Stock for your Kitchen',
        image_url: getProductImageUrl('RAIS-BRD-03', defaultName),
        telugu_note: getTeluguCompanionPhrase(defaultName),
        display_text: `📦 *IN STOCK FOR YOUR KITCHEN:* ${defaultName} (1 PACKET) — _Ready for immediate delivery_`
      };
    } else {
      const defaultName = 'PRINTED GREASEPROOF BUTTER PAPER';
      return {
        sku: 'RAIS-BOX-08',
        name: defaultName,
        packaging_unit: '1000 SHEETS',
        context_note: 'Depot Fast-Moving Essential',
        image_url: getProductImageUrl('RAIS-BOX-08', defaultName),
        telugu_note: getTeluguCompanionPhrase(defaultName),
        display_text: `📦 *DEPOT FAST-MOVING ESSENTIAL:* ${defaultName} (1000 SHEETS) — _Ready for immediate delivery_`
      };
    }
  }

  // 5. Available products: active, in-stock, and NOT disqualified
  const available = products.filter(p => {
    const stock = parseFloat(p.current_stock || 0);
    return stock > 0 && p.is_active !== false && !isDisqualified(p);
  });

  if (!available.length) return null;

  let candidate = null;
  let contextNote = 'In Stock at Depot';

  // ── Cash / Walk-In Retail Account Ladder (Zero Boxes / Bulk Catering Packaging) ──
  if (isCashAccount) {
    if (isPizza && !hasRecentCheese) {
      candidate = available.find(p => /MOZZARELLA|MOZEROLLA|CHEESE\s*SLICE/i.test(p.name));
      if (candidate) contextNote = 'Premium Pizza Mozzarella';
    }
    if (!candidate && isPizza) {
      candidate = available.find(p => /OREGANO|CHILLI\s*FLAKES/i.test(p.name)) ||
                  available.find(p => /PIZZA.*SAUCE|PASTA.*SAUCE/i.test(p.name)) ||
                  available.find(p => /FRIES/i.test(p.name));
      if (candidate) contextNote = 'In Stock for Homemade Pizzas';
    }
    if (!candidate) {
      candidate = available.find(p => /FRIES/i.test(p.name)) ||
                  available.find(p => /PERI\s*PERI/i.test(p.name)) ||
                  available.find(p => /MOMO/i.test(p.name)) ||
                  available.find(p => /NUGGET|VEGGIE\s*BITE|CHEESY.*TRIANGLE/i.test(p.name)) ||
                  available.find(p => /KETCHUP|MAYO/i.test(p.name)) ||
                  available[0];
      if (candidate) contextNote = 'Popular Ready-to-Cook Choice';
    }
  }

  // ── True Complementary Cross-Sell Ladders (B2B Outlets) ──
  // A. PIZZA LADDER
  if (!candidate && isPizza) {
    if (hasPizzaBox) {
      // Bought Pizza Boxes -> Suggest Oregano, Mozzarella, or Pizza Sauce
      candidate = available.find(p => /OREGANO/i.test(p.name)) ||
                  available.find(p => /MOZZARELLA|CHEESE/i.test(p.name)) ||
                  available.find(p => /PIZZA.*SAUCE|PASTA.*SAUCE/i.test(p.name));
      if (candidate) {
        contextNote = /OREGANO/i.test(candidate.name)
          ? 'In Stock for your Pizzas'
          : /MOZZARELLA|CHEESE/i.test(candidate.name)
          ? 'Premium Pizza Mozzarella'
          : 'Rich Pizza Sauce in Stock';
      }
    } else {
      // Bought Pizza Ingredients -> Suggest Pizza Boxes first, then Seasonings
      candidate = available.find(p => /PIZZA\s*BOX/i.test(p.name)) ||
                  available.find(p => /OREGANO/i.test(p.name)) ||
                  available.find(p => /MOZZARELLA|CHEESE/i.test(p.name));
      if (candidate) contextNote = 'In Stock for your Pizzas';
    }
  }

  // B. BURGER LADDER
  if (!candidate && isBurger) {
    if (hasBurgerBox) {
      // Bought Burger Boxes -> Suggest Mayo, French Fries, Peri Peri, or Patties
      candidate = available.find(p => /MAYO/i.test(p.name)) ||
                  available.find(p => /FRIES/i.test(p.name)) ||
                  available.find(p => /PERI\s*PERI/i.test(p.name)) ||
                  available.find(p => /PATTY/i.test(p.name));
      if (candidate) {
        contextNote = /MAYO/i.test(candidate.name)
          ? 'In Stock for your Burgers'
          : /FRIES/i.test(candidate.name)
          ? 'Best-Selling Burger Side'
          : /PERI\s*PERI/i.test(candidate.name)
          ? 'Top Seasoning for Fries'
          : 'Crispy Patties in Stock';
      }
    } else {
      // Bought Patties/Mayo -> Suggest Burger Boxes first, then Fries
      candidate = available.find(p => /BURGER\s*BOX/i.test(p.name)) ||
                  available.find(p => /MAYO/i.test(p.name)) ||
                  available.find(p => /FRIES/i.test(p.name));
      if (candidate) contextNote = 'In Stock for your Burgers';
    }
  }

  // C. FRIED CHICKEN LADDER
  if (!candidate && isChicken) {
    if (hasChickenBucket) {
      candidate = available.find(p => /BREADING|MARINADE/i.test(p.name)) ||
                  available.find(p => /PERI\s*PERI/i.test(p.name));
      if (candidate) contextNote = 'Crispy Broasted Breading in Stock';
    } else {
      candidate = available.find(p => /BUCKET/i.test(p.name)) ||
                  available.find(p => /PERI\s*PERI/i.test(p.name));
      if (candidate) contextNote = 'Fried Chicken Takeaway Buckets';
    }
  }

  // D. SHAWARMA / WRAP LADDER
  if (!candidate && isWrap) {
    if (hasTortilla) {
      candidate = available.find(p => /BUTTER\s*PAPER|GREASEPROOF|TISSUE/i.test(p.name)) ||
                  available.find(p => /MAYO/i.test(p.name)) ||
                  available.find(p => /MOZZARELLA|CHEESE/i.test(p.name));
      if (candidate) contextNote = /MAYO/i.test(candidate.name) ? 'Creamy Wrap Mayo in Stock' : /MOZZARELLA|CHEESE/i.test(candidate.name) ? 'Rich Melted Wrap Cheese' : 'Greaseproof Wrapping Paper';
    } else {
      candidate = available.find(p => /TORTILLA|TORTILLAH/i.test(p.name)) ||
                  available.find(p => /MAYO/i.test(p.name));
      if (candidate) contextNote = 'Fresh Tortilla Wraps in Stock';
    }
  }

  // E0. BEVERAGE / CAFE LADDER
  if (!candidate && isBeverage) {
    candidate = available.find(p => (/MOJITO|CURACAO|BLUECUR|CRUSH|LIME|STRAWBERRY/i.test(p.name)) && !purchasedProductIds.has(String(p.id))) ||
                available.find(p => /CUP/i.test(p.name));
    if (candidate) contextNote = /CUP/i.test(candidate.name) ? 'Takeaway Cups in Stock' : 'Popular Beverage Flavor';
  }

  // E. SNACKS / SIDES LADDER
  if (!candidate && isSnack) {
    candidate = available.find(p => /PERI\s*PERI/i.test(p.name)) ||
                available.find(p => /KETCHUP/i.test(p.name));
    if (candidate) contextNote = 'Top Seasoning for Sides';
  }

  // F. UNIVERSAL HIGH-MARGIN FAST-MOVING DEPOT STAPLES
  if (!candidate) {
    candidate = available.find(p => /PERI\s*PERI/i.test(p.name)) ||
                available.find(p => /MAYO/i.test(p.name)) ||
                available.find(p => /MOZZARELLA|CHEESE/i.test(p.name)) ||
                available.find(p => /FRIES/i.test(p.name)) ||
                available[0];
    if (candidate) contextNote = 'Fast Moving Depot Companion';
  }

  if (!candidate) return null;

  // Sanitize packaging unit: boxes/buckets must NEVER say 'KG'
  let cleanUnit = (candidate.packaging_unit || 'PACKET').trim();
  const isBoxCandidate = /BOX|BUCKET|CONTAINER/i.test(candidate.name) || (candidate.sku && candidate.sku.startsWith('RAIS-BOX-'));
  if (isBoxCandidate && /KG/i.test(cleanUnit)) {
    cleanUnit = '100 NOS';
  } else if (!cleanUnit || cleanUnit.toUpperCase() === 'NONE') {
    cleanUnit = isBoxCandidate ? '100 NOS' : 'PACKET';
  }

  const imgUrl = getProductImageUrl(candidate);
  const teluguNote = getTeluguCompanionPhrase(candidate.name);

  return {
    id: candidate.id,
    sku: candidate.sku,
    name: candidate.name,
    packaging_unit: cleanUnit,
    context_note: contextNote,
    image_url: imgUrl,
    telugu_note: teluguNote,
    display_text: `📦 *${contextNote.toUpperCase()}:* ${candidate.name} (${cleanUnit}) — _Ready for immediate delivery_`
  };
};

const _sanitizeCrossSellUnit = (p) => {
  let cleanUnit = (p?.packaging_unit || 'PACKET').trim();
  const isBox = /BOX|BUCKET|CONTAINER/i.test(p?.name || '') || (p?.sku && p.sku.startsWith('RAIS-BOX-'));
  if (isBox && /KG/i.test(cleanUnit)) return '100 NOS';
  if (!cleanUnit || cleanUnit.toUpperCase() === 'NONE') return isBox ? '100 NOS' : 'PACKET';
  return cleanUnit;
};

const formatShortDueDate = (dateInput) => {
  if (!dateInput) return '';
  try {
    const raw = String(dateInput).trim();
    const d = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? new Date(`${raw}T00:00:00Z`) : new Date(raw);
    if (isNaN(d.getTime())) return raw;
    return d.toLocaleDateString('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  } catch {
    return String(dateInput);
  }
};

const formatCompactInvRef = (inv) => {
  const num = String(inv?.invoice_number || '').trim();
  if (!num) return '';
  const m = num.match(/^(INV-)\d{6}-(\d+)$/i);
  const shortNum = m ? `${m[1].toUpperCase()}${m[2]}` : num;
  const dt = inv?.invoice_date || inv?.created_at;
  if (!dt) return shortNum;
  try {
    const raw = String(dt).trim();
    const d = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? new Date(`${raw}T00:00:00Z`) : new Date(raw);
    if (!isNaN(d.getTime())) {
      const shortDate = d.toLocaleDateString('en-IN', {
        timeZone: 'Asia/Kolkata',
        day: 'numeric',
        month: 'short',
      });
      return `${shortNum}, ${shortDate}`;
    }
  } catch {}
  return shortNum;
};

const derivePreviousDueLabel = (invoice, customer, currentInvNumber) => {
  const candidates =
    invoice?.prior_due_invoices ||
    customer?.open_invoices ||
    customer?.invoices ||
    [];
  if (!Array.isArray(candidates) || candidates.length === 0) {
    return 'Previous Due Balance:';
  }
  const openOnes = candidates.filter((c) => {
    if (!c) return false;
    const num = String(c.invoice_number || '').trim();
    if (currentInvNumber && num && num === String(currentInvNumber).trim()) return false;
    const st = String(c.status || '').toUpperCase();
    if (st === 'CANCELLED' || st === 'VOID' || st === 'DRAFT' || st === 'PAID') return false;
    const rem = parseFloat(c.outstanding_amount ?? c.balance_due ?? 0);
    return rem > 0.01;
  });
  if (openOnes.length === 0) return 'Previous Due Balance:';

  openOnes.sort((a, b) => new Date(b.invoice_date || b.created_at || 0) - new Date(a.invoice_date || a.created_at || 0));
  if (openOnes.length === 1) {
    const ref = formatCompactInvRef(openOnes[0]);
    return ref ? `Previous due (${ref}):` : 'Previous Due Balance:';
  }
  const refs = openOnes.slice(0, 2).map((c) => {
    const num = String(c.invoice_number || '').trim();
    const m = num.match(/^(INV-)\d{6}-(\d+)$/i);
    return m ? `${m[1].toUpperCase()}${m[2]}` : num;
  }).filter(Boolean);
  if (refs.length === 0) return 'Previous Due Balance:';
  const suffix = openOnes.length > 2 ? ' + others' : '';
  return `Previous due (${refs.join(', ')}${suffix}):`;
};

/**
 * Derives 3 category-diversified, strictly IN-STOCK complementary cross-sell cards
 * using only already-loaded client catalogue & bill items (zero DB egress).
 * For regulars, prioritizes past favorites from recentPurchases (>10 days old, not on bill).
 */
const _stableHash = (str) => {
  let h = 5381;
  for (let i = 0; i < str.length; i++) {
    h = ((h << 5) + h) ^ str.charCodeAt(i);
  }
  return Math.abs(h);
};

const _isSameFamilyDuplicate = (candidateName = '', candidateSku = '', txUpper = '') => {
  const cn = candidateName.toUpperCase();
  const cs = candidateSku.toUpperCase();
  const hasAnyBox = /PIZZA\s*BOX|BURGER\s*BOX|CHICKEN\s*BOX|BUCKET|BUKET|\bBOX\b/i.test(txUpper);
  const isBoxCand = (/BOX|BUCKET|BUKET/i.test(cn) || cs.startsWith('RAIS-BOX-') || cs.startsWith('RAIS-BKT-') || cs.startsWith('RAIS-PAC-PIZZ') || cs.startsWith('RAIS-PAC-PLAI') || cs.startsWith('RAIS-PAC-BUKE')) && !/BUTTER\s*PAPER|GREASEPROOF|TISSUE/i.test(cn);
  if (hasAnyBox && isBoxCand) return true;
  if (/TORTILLA|TORTILLAH|WRAP/i.test(txUpper) && /TORTILLA|TORTILLAH|WRAP/i.test(cn)) return true;
  if (/FRIES|FRENCH\s*FRIES/i.test(txUpper) && /FRIES/i.test(cn)) return true;
  if (/KETCHUP|KECHUP/i.test(txUpper) && /KETCHUP|KECHUP/i.test(cn)) return true;
  if (/MAYO|MAYONNAISE|MAYONIES/i.test(txUpper) && /MAYO|MAYONNAISE|MAYONIES/i.test(cn)) return true;
  if (/MOZZARELLA|MOZEROLLA|DICED\s*CHEESE|CHEESE\s*SLICE/i.test(txUpper) && /MOZZARELLA|MOZEROLLA|DICED\s*CHEESE|CHEESE\s*SLICE/i.test(cn)) return true;
  if (/PERI\s*PERI/i.test(txUpper) && /PERI\s*PERI/i.test(cn)) return true;
  if (/OREGANO/i.test(txUpper) && /OREGANO/i.test(cn)) return true;
  if (/BUTTER\s*PAPER|GREASEPROOF/i.test(txUpper) && /BUTTER\s*PAPER|GREASEPROOF/i.test(cn)) return true;
  if (/SWEET\s*CORN|BABY\s*CORN/i.test(txUpper) && /SWEET\s*CORN|BABY\s*CORN/i.test(cn)) return true;
  if (/MOMO/i.test(txUpper) && /MOMO/i.test(cn)) return true;
  if (/NUGGET/i.test(txUpper) && /NUGGET/i.test(cn)) return true;
  return false;
};

const _scoreCrossSellCandidate = (candidate, txUpper, billSeed = '', isCashAccount = false) => {
  const cn = (candidate?.name || '').toUpperCase();
  const cs = (candidate?.sku || '').toUpperCase();
  let score = 0;

  if (isCashAccount) {
    if (_isBulkCommercialItem(cn, cs, candidate?.packaging_unit)) return -999;
    const boughtPizzaItems = /PIZZA|MOZZARELLA|MOZEROLLA|BASE/i.test(txUpper);
    const boughtSnacks = /FRIES|MOMO|NUGGET|PATTY|SMILES|BITE|SHOTZ|TRIANGLE/i.test(txUpper);
    if (boughtPizzaItems) {
      if (/OREGANO|CHILLI\s*FLAKES/i.test(cn)) score += 86;
      if (/PIZZA.*SAUCE|PASTA.*SAUCE/i.test(cn)) score += 84;
      if (/FRIES/i.test(cn)) score += 80;
      if (/MOMO|VEGGIE\s*BITE|CHEESY.*TRIANGLE|SHOTZ|NUGGET/i.test(cn)) score += 76;
    } else if (boughtSnacks) {
      if (/PERI\s*PERI/i.test(cn)) score += 88;
      if (/KETCHUP|KECHUP/i.test(cn)) score += 84;
      if (/MAYO|CREAMY\s*CHEESE/i.test(cn)) score += 80;
      if (/MOMO|NUGGET|VEGGIE\s*BITE|SMILES|SHOTZ|TRIANGLE|PATTY/i.test(cn)) score += 74;
    }
    if (/FRIES|MOMO|NUGGET|VEGGIE\s*BITE|CHEESY.*TRIANGLE|SHOTZ|PATTY|SMILES|PERI\s*PERI|KETCHUP|MAYO|OREGANO|MOZZARELLA|CHEESE\s*SLICE/i.test(cn)) {
      score += 30;
    }
    if (/MOJITO|SYRUP|CURACAO|BLUECURCO|CRUSH/i.test(cn) || cs.startsWith('RAIS-MOJ-')) {
      score -= 10;
    }
    const tieBreaker = _stableHash(`${billSeed}|CASH|${cs}|${cn}`) % 17;
    return score + tieBreaker;
  }

  const isWrapOrCorn = /TORTILLA|TORTILLAH|WRAP|SHAWARMA|ROLL|SWEET\s*CORN/i.test(txUpper);
  const isPizza = /PIZZA|MOZZARELLA|MOZEROLLA|OREGANO|CHILLI\s*FLAKES|PASTA\s*SAUCE/i.test(txUpper);
  const isBurgerOrFries = /BURGER|PATTY|FRIES|NUGGET|MOMO|POPCORN|SMILES|ALOO\s*TIKKI|BREADING|MARINADE|BUCKET|FINGER/i.test(txUpper);
  const isBeverage = /MOJITO|SYRUP|CRUSH|LIME|CURACAO|BLACKCURRANT|BLUEBERRY|STRAWBERRY/i.test(txUpper);

  if (isWrapOrCorn) {
    if (/MAYO|TANDOORI\s*MAYO|EGGLESS/i.test(cn)) score += 85;
    if (/BUTTER\s*PAPER|GREASEPROOF|TISSUE/i.test(cn)) score += 80;
    if (/MOZZARELLA|CHEESE\s*SLICE|CREAMY\s*CHEESE/i.test(cn)) score += 74;
    if (/MOMO|NUGGET|CHICKEN\s*PATTY|PANEER\s*PATTY|CHICKEN\s*FINGER|POPCORN/i.test(cn)) score += 68;
    if (/JALAPENO|OREGANO/i.test(cn)) score += 58;
    if (/CHICKEN\s*BOX|BURGER\s*BOX/i.test(cn)) score += 52;
  }
  if (isPizza) {
    if (/PIZZA\s*BOX/i.test(cn)) score += 86;
    if (/MOZZARELLA|CHEESE/i.test(cn)) score += 82;
    if (/PIZZA.*SAUCE|PASTA.*SAUCE/i.test(cn)) score += 78;
    if (/OREGANO|CHILLI\s*FLAKES/i.test(cn)) score += 72;
    if (/CORN|JALAPENO|PANEER/i.test(cn)) score += 62;
  }
  if (isBurgerOrFries) {
    if (/MAYO|TANDOORI|CREAMY\s*CHEESE/i.test(cn)) score += 84;
    if (/BURGER\s*BOX|CHICKEN\s*BOX|BUCKET/i.test(cn)) score += 78;
    if (/PERI\s*PERI/i.test(cn)) score += 72;
    if (/CHEESE\s*SLICE/i.test(cn)) score += 68;
    if (/KETCHUP|BARBEQUE|BBQ/i.test(cn)) score += 64;
    if (/MOMO|NUGGET|SMILES|SHOTZ|CHEESY\s*TRIANGLE|POPCORN/i.test(cn)) score += 56;
  }
  if (isBeverage) {
    if (/CUP|STRAW/i.test(cn)) score += 88;
    if (/MOJITO|CURACAO|LIME|BLACKCURRANT|BLUEBERRY|STRAWBERRY|CRUSH/i.test(cn)) score += 76;
    if (/FRIES|MOMO|NUGGET|SMILES|CHEESY/i.test(cn)) score += 62;
  }

  // Slight universal staple boost for core B2B essentials (without locking into index 0 Aloo Tikki / Curacao)
  if (/MOZZARELLA|MAYO|KETCHUP|FRIES|MOMO|NUGGET|BUTTER\s*PAPER|BOX|OREGANO|PERI\s*PERI|CORN|CHEESE/i.test(cn)) {
    score += 24;
  }
  // Deprioritize slow niche syrups/spices unless customer bought beverages or spices
  if (!isBeverage && (/MOJITO|SYRUP|CURACAO|BLUECURCO|CRUSH/i.test(cn) || cs.startsWith('RAIS-MOJ-'))) {
    score -= 20;
  }

  const tieBreaker = _stableHash(`${billSeed}|${cs}|${cn}`) % 17;
  return score + tieBreaker;
};

export const deriveThreeCrossSells = (
  items = [],
  products = [],
  explicitSuggestion = null,
  customerContextText = '',
  recentPurchases = null,
  billSeed = ''
) => {
  let prodList = products;
  if ((!prodList || !prodList.length) && typeof window !== 'undefined') {
    try {
      const cached = JSON.parse(localStorage.getItem('rais_cached_products') || '[]');
      if (Array.isArray(cached) && cached.length > 0) prodList = cached;
    } catch (_) {}
  }

  const isCashAccount = _isCashOrWalkInAccount(customerContextText);
  const picks = [];
  const usedIds = new Set();
  const usedSkus = new Set();
  const usedNames = new Set();
  const usedCategories = new Set();
  const usedFamilies = new Set();
  let usedBoxCard = false;

  const itemsUpper = (items || [])
    .map((it) => `${it?.item_description || ''} ${it?.product_name || ''} ${it?.name || ''} ${it?.sku || ''}`)
    .join(' ')
    .toUpperCase();

  (items || []).forEach((it) => {
    if (it.product_id) usedIds.add(String(it.product_id));
    if (it.sku) usedSkus.add(String(it.sku).toUpperCase());
    const n = (it.item_description || it.product_name || it.name || '').trim().toUpperCase();
    if (n) usedNames.add(n);
    const fam = _getCrossSellFamily(n, it.sku);
    if (fam) {
      usedFamilies.add(fam);
      if (_isBoxFamily(fam)) usedBoxCard = true;
    }
  });

  const inStockPool = (prodList || []).filter((p) => {
    if (!p || p.is_active === false) return false;
    const pSkuUp = String(p.sku || '').toUpperCase().trim();
    const pNameUp = String(p.name || '').toUpperCase();
    if (pSkuUp === 'RAIS-VEG-DELI' || /DELIVERY\s*CHARGE/i.test(pNameUp)) return false;
    const stock = p.current_stock ?? p.stock_qty ?? p.available_stock;
    if (stock !== undefined && stock !== null && Number(stock) <= 0) return false;
    if (isCashAccount && _isBulkCommercialItem(p.name, p.sku, p.packaging_unit)) return false;
    if (usedIds.has(String(p.id))) return false;
    if (p.sku && usedSkus.has(String(p.sku).toUpperCase())) return false;
    if (p.name && usedNames.has(String(p.name).trim().toUpperCase())) return false;
    if (_isSameFamilyDuplicate(p.name, p.sku, itemsUpper)) return false;
    const candFam = _getCrossSellFamily(p.name, p.sku);
    if (usedFamilies.has(candFam)) return false;
    return true;
  });

  const effectiveSeed = billSeed || `${customerContextText}|${itemsUpper.slice(0, 60)}`;
  const effectiveMenuContext = itemsUpper || String(customerContextText || '').toUpperCase();
  const scoredPool = [...inStockPool]
    .map((p) => ({ p, score: _scoreCrossSellCandidate(p, effectiveMenuContext, effectiveSeed, isCashAccount) }))
    .sort((a, b) => b.score - a.score)
    .map((x) => x.p);

  const tryAddPick = (candidate, enforceDistinctCategory = true) => {
    if (!candidate || picks.length >= 3) return false;
    const cSkuUp = String(candidate.sku || '').toUpperCase().trim();
    const cNameUp = String(candidate.name || '').toUpperCase();
    if (cSkuUp === 'RAIS-VEG-DELI' || /DELIVERY\s*CHARGE/i.test(cNameUp)) return false;
    if (isCashAccount && _isBulkCommercialItem(candidate.name, candidate.sku, candidate.packaging_unit)) return false;
    if (candidate.id && usedIds.has(String(candidate.id))) return false;
    const skuUp = (candidate.sku || '').trim().toUpperCase();
    const nameUp = (candidate.name || '').trim().toUpperCase();
    if (skuUp && usedSkus.has(skuUp)) return false;
    if (nameUp && usedNames.has(nameUp)) return false;

    const fam = _getCrossSellFamily(nameUp, skuUp);
    if (usedFamilies.has(fam)) return false;
    if (_isBoxFamily(fam) && usedBoxCard) return false;

    const catKey = String(candidate.category_id || candidate.category_name || (skuUp ? skuUp.split('-').slice(0, 2).join('-') : '') || fam);
    if (enforceDistinctCategory && usedCategories.has(catKey) && scoredPool.length > 4) return false;

    usedCategories.add(catKey);
    usedFamilies.add(fam);
    if (_isBoxFamily(fam)) usedBoxCard = true;
    if (candidate.id) usedIds.add(String(candidate.id));
    if (skuUp) usedSkus.add(skuUp);
    if (nameUp) usedNames.add(nameUp);

    picks.push({
      ...candidate,
      id: candidate.id,
      sku: candidate.sku,
      name: candidate.name,
      packaging_unit: _sanitizeCrossSellUnit(candidate),
    });
    return true;
  };

  // 1. Prioritize regular customers' earlier favorites (> 10 days ago, not bought today)
  const tenDaysAgoMs = Date.now() - 10 * 24 * 60 * 60 * 1000;
  if (Array.isArray(recentPurchases) && recentPurchases.length > 0) {
    const favPool = recentPurchases
      .filter((rp) => {
        if (!rp) return false;
        const dtStr = rp.last_purchased_at || rp.invoice_date || rp.purchased_at || rp.date;
        if (!dtStr) return true;
        const dt = new Date(dtStr).getTime();
        return isNaN(dt) || dt <= tenDaysAgoMs;
      })
      .map((rp) => {
        const match = scoredPool.find(
          (p) =>
            (rp.product_id && String(p.id) === String(rp.product_id)) ||
            (rp.sku && p.sku && String(p.sku).toUpperCase() === String(rp.sku).toUpperCase()) ||
            (rp.name && p.name && String(p.name).trim().toUpperCase() === String(rp.name).trim().toUpperCase())
        );
        return match || null;
      })
      .filter(Boolean);

    for (const p of favPool) {
      if (picks.length >= 2) break;
      tryAddPick(p, false);
    }
  }

  // 2. Include context-aware primary companion only if it fits the bill cleanly
  const primary = deriveRestockSuggestion(items, prodList, explicitSuggestion, customerContextText, recentPurchases);
  if (primary && !_isSameFamilyDuplicate(primary.name, primary.sku, itemsUpper)) {
    tryAddPick(primary, false);
  }

  // 3. Pick highest-scoring complementary items from distinct categories & distinct product families
  for (const p of scoredPool) {
    if (picks.length >= 3) break;
    tryAddPick(p, true);
  }

  // 4. Backfill up to 3 from scoredPool (relax category uniqueness, NEVER relax product-family uniqueness or cash box guard)
  for (const p of scoredPool) {
    if (picks.length >= 3) break;
    tryAddPick(p, false);
  }

  // 5. Curated fallback when local catalogue cache wasn't populated
  const isWrapOrPizza = /TORTILLA|WRAP|PIZZA|MOZZARELLA|CHEESE/i.test(itemsUpper);
  const curatedFallbacks = isCashAccount
    ? [
        { sku: 'RAIS-VEG-01', name: 'Amul French Fries 6mm', packaging_unit: '2.5 KG PACKET' },
        { sku: 'RAIS-BRD-03', name: 'VKL Peri Peri Powder', packaging_unit: '250G PACKET' },
        { sku: 'RAIS-SAU-04', name: 'Delmonte Tandoori Mayo', packaging_unit: '1 KG PACKET' },
        { sku: 'RAIS-VEG-03', name: 'ITC Veg Momos', packaging_unit: '1 PACKET' },
      ]
    : isWrapOrPizza
    ? [
        { sku: 'RAIS-SAU-04', name: 'Delmonte Tandoori Mayo', packaging_unit: '1 KG PACKET' },
        { sku: 'RAIS-PAC-01', name: 'Butter Paper Pack', packaging_unit: '1 PACKET' },
        { sku: 'RAIS-CHS-01', name: 'Milky Mist Mozzarella Cheese', packaging_unit: '1 KG PACKET' },
      ]
    : [
        { sku: 'RAIS-BOX-02', name: 'Burger Box Printed', packaging_unit: '100 NOS' },
        { sku: 'RAIS-SAU-04', name: 'Delmonte Tandoori Mayo', packaging_unit: '1 KG PACKET' },
        { sku: 'RAIS-BRD-03', name: 'VKL Peri Peri Powder', packaging_unit: '250G PACKET' },
      ];
  for (const fb of curatedFallbacks) {
    if (picks.length >= 3) break;
    if (tryAddPick(fb, false)) {
      picks[picks.length - 1].image_url = getProductImageUrl(fb);
    }
  }

  return picks.slice(0, 3).map((p) => ({
    ...p,
    image_url: p.image_url || getProductImageUrl(p),
  }));
};

export const generateInvoiceCanvas = ({
  invoice,
  customer,
  items = [],
  products = [],
  recentPurchases = null,
  restockSuggestion = null,
  includeRestockSuggestion = true,
  preloadedSuggestionImage = null,
  preloadedImagesMap = {}
}) => {
  const invNumber = invoice?.invoice_number || 'INV-DRAFT';
  const buyer = resolveInvoiceBuyerInfo(invoice, customer);
  const bName = buyer.businessName;
  const cPerson = buyer.contactPerson;
  const custName = formatDisplayTitleCase(formatCustomerDisplayName(bName, cPerson));
  const custPhone = cleanDisplayText(buyer.phone || '');
  const custAddress = cleanDisplayText(buyer.address || '');
  const custCode = customer?.customer_code || invoice?.customer_code || '';
  const terms = invoice?.payment_terms || 'Cash on Delivery';
  const status = (invoice?.status || 'ISSUED').toUpperCase();
  const docBadgeLabel = parseFloat(invoice?.tax_amount || 0) > 0 ? 'TAX INVOICE' : 'WHOLESALE BILL';

  const {
    totalAmount,
    discountAmount,
    subtotal,
    outstandingAmount,
    overallDue,
    closingBalance,
    receivedAmount,
    paymentMethod,
    isPaid,
    isSettled,
    priorBalance,
    advanceCredit
  } = summarizeInvoiceSettlement(invoice, customer);

  const { fullText: invoiceDateTimeStr } = formatInvoiceDateTime(invoice?.invoice_date, invoice?.created_at);

  // Normalize line items
  const processedItems = (items && items.length > 0) ? items : [
    { item_description: 'Wholesale Frozen Food & Supplies', quantity: 1, packaging_unit: 'UNIT', unit_price: totalAmount, line_total: totalAmount }
  ];

  // Always identify retail/walk-in Cash Accounts via account code (CUST-0044/CUST-0051),
  // even when buyer name like "Asma" replaces businessName on the printed receipt.
  const isRetailCash = isAnyCashOrWalkInAccount(customer) || isAnyCashOrWalkInAccount(invoice);
  const crossSellCustomerCtx = isRetailCash ? 'Cash account' : bName;
  const activeSeason = getActiveSeason(invoice?.invoice_date, isRetailCash);

  // Derive 3 diverse IN-STOCK cross-sell items ONLY off-season (hidden during active festival)
  const crossSells = (!activeSeason && includeRestockSuggestion !== false)
    ? deriveThreeCrossSells(
        processedItems,
        products,
        restockSuggestion || invoice?.restock_suggestion,
        crossSellCustomerCtx,
        recentPurchases || customer?.recent_purchases || customer?.customerPricingHistory || invoice?.recent_purchases,
        `${invNumber}|${bName}`
      )
    : [];
  const restockStripHeight = crossSells.length > 0 ? 116 : 0;
  const seasonalStripHeight = activeSeason ? 72 : 0;

  const isFullyClearedStamp = isPaid && (closingBalance === null || closingBalance <= 0.01);
  const isClearedCleanly = isSettled && (closingBalance === null || closingBalance <= 0.01) && priorBalance <= 0.01 && advanceCredit <= 0.01;

  const headerDueAmount = isFullyClearedStamp
    ? 0
    : isSettled
      ? Math.max(0, closingBalance || 0)
      : Math.max(0, (overallDue !== null && overallDue !== undefined) ? overallDue : outstandingAmount);

  const isPartialPaidStamp = !isFullyClearedStamp && receivedAmount > 0.01 && headerDueAmount > 0.01;

  // Exact Pixel-Tight Canvas Sizing (Zero empty bottom band)
  const invNotes = (invoice?.notes || '').trim();
  const customerBoxExtra = invNotes ? 18 : 0;
  const custBoxHeight = 68 + customerBoxExtra;
  const scale = 2; // 2x for Retina / Mobile High-DPI
  const width = 800;
  const headerHeight = 160;
  const tableHeaderHeight = 34;
  const rowHeight = 36;
  const comboSubHeight = 18;
  const groupedItems = groupInvoiceItemsForDisplay(processedItems, products);
  const tableRowsHeight = groupedItems.reduce((acc, entry) => (
    acc + (entry.kind === 'combo' ? rowHeight + (entry.members.length * comboSubHeight) + 8 : rowHeight)
  ), 0);
  const tableHeight = tableHeaderHeight + tableRowsHeight;
  const boxHeight = isClearedCleanly ? 122 : 176;
  const wordsStripHeight = isClearedCleanly ? 0 : 22;
  const linksHeight = 186;
  const footerHeight = 132;
  const height = headerHeight + 14 + seasonalStripHeight + custBoxHeight + 14 + tableHeight + restockStripHeight + 14 + boxHeight + wordsStripHeight + 12 + linksHeight + 12 + footerHeight;

  const canvas = document.createElement('canvas');
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);

  // Background
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);

  // Outer Border
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1;
  ctx.strokeRect(1, 1, width - 2, height - 2);

  // 1. Header Banner (Deep Navy #0f172a with Standee Metallic Gold #e5b84b)
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, width, headerHeight);

  // Gold accent bar
  ctx.fillStyle = '#e5b84b';
  ctx.fillRect(0, headerHeight - 4, width, 4);

  // Brand Header Left
  drawRaisBrandHeaderLeft(ctx, {
    accentColor: '#e5b84b',
    contactLine: 'Order Desk: +91 93474 53135 • 95732 61696  •  Email: Rais.frozenfoods@gmail.com',
  });

  // Right Side Header Badge
  ctx.fillStyle = '#1e293b';
  if (ctx.roundRect) {
    ctx.beginPath();
    ctx.roundRect(width - 240, 22, 210, 115, 8);
    ctx.fill();
    ctx.strokeStyle = '#334155';
    ctx.stroke();
  } else {
    ctx.fillRect(width - 240, 22, 210, 115);
  }

  ctx.fillStyle = '#f8fafc';
  ctx.font = `bold 12px ${SANS_FONT}`;
  ctx.fillText(docBadgeLabel, width - 225, 48);

  ctx.fillStyle = '#e5b84b';
  ctx.font = `bold 14.5px ${SANS_FONT}`;
  ctx.fillText(`#${invNumber}`, width - 225, 68);

  ctx.fillStyle = '#cbd5e1';
  ctx.font = `500 11px ${SANS_FONT}`;
  ctx.fillText(`Date: ${invoiceDateTimeStr}`, width - 225, 88);

  const itemCount = processedItems.length;
  const totalUnitsRaw = processedItems.reduce((sum, itm) => sum + parseFloat(itm?.quantity || 1), 0);
  const totalUnitsStr = Number.isInteger(totalUnitsRaw) ? String(totalUnitsRaw) : totalUnitsRaw.toFixed(2).replace(/\.00$/, '');

  if (!isFullyClearedStamp) {
    if (headerDueAmount > 0.01) {
      ctx.fillStyle = '#fbbf24';
      ctx.font = `900 17px ${SANS_FONT}`;
      const dueStr = `DUE ₹${headerDueAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`;
      ctx.fillText(fitTextToWidth(ctx, dueStr, 185), width - 225, 117);
    } else {
      const statusColor = status === 'OVERDUE' ? '#ef4444' : '#60a5fa';
      ctx.fillStyle = statusColor;
      ctx.font = `bold 11.5px ${SANS_FONT}`;
      ctx.fillText(`STATUS: ${status}`, width - 225, 115);
    }
  } else {
    const comboGroups = groupedItems.filter((g) => g.kind === 'combo');
    const regularCount = groupedItems.filter((g) => g.kind !== 'combo').length;
    let metaLine;
    if (comboGroups.length > 0) {
      const totalComboSets = comboGroups.reduce((sum, g) => sum + (parseFloat(g.combo_qty) || 1), 0);
      const comboSetsStr = Number.isInteger(totalComboSets) ? String(totalComboSets) : String(totalComboSets);
      const comboLabel = `${comboSetsStr} ${totalComboSets === 1 ? 'Combo' : 'Combos'}`;
      metaLine = regularCount > 0
        ? `${comboLabel} + ${regularCount} ${regularCount === 1 ? 'Item' : 'Items'}  •  ${itemCount} Total`
        : `${comboLabel}  •  ${itemCount} ${itemCount === 1 ? 'Item' : 'Items'}`;
    } else {
      metaLine = `${itemCount} ${itemCount === 1 ? 'Item' : 'Items'}  •  ${totalUnitsStr} Units`;
    }
    ctx.fillStyle = '#cbd5e1';
    ctx.font = `600 11px ${SANS_FONT}`;
    ctx.fillText(fitTextToWidth(ctx, metaLine, 185), width - 225, 116);
  }

  // Slanted Header Status Stamp: PAID / PARTIAL PAID / ISSUED
  {
    const stampCfg = isFullyClearedStamp
      ? { text: 'PAID', w: 84, font: '900 15px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif', border: '#10b981', fill: 'rgba(16, 185, 129, 0.14)', textCol: '#34d399', cx: width - 296 }
      : isPartialPaidStamp
        ? { text: 'PARTIAL PAID', w: 126, font: '900 13px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif', border: '#f59e0b', fill: 'rgba(245, 158, 11, 0.16)', textCol: '#fbbf24', cx: width - 314 }
        : {
            text: status === 'OVERDUE' ? 'OVERDUE' : 'ISSUED',
            w: 96,
            font: '900 14px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
            border: status === 'OVERDUE' ? '#ef4444' : '#60a5fa',
            fill: status === 'OVERDUE' ? 'rgba(239, 68, 68, 0.15)' : 'rgba(96, 165, 250, 0.14)',
            textCol: status === 'OVERDUE' ? '#fca5a5' : '#93c5fd',
            cx: width - 302,
          };
    drawSlantedStatusStamp(ctx, stampCfg);
  }

  // 1b. Seasonal / Festival Greeting Strip (directly below header, driven by BILL date)
  let curY = headerHeight + 14;
  if (activeSeason) {
    curY += drawSeasonalBannerStrip(ctx, { curY, width, season: activeSeason });
  }

  // 2. Compact Customer Info Section (Darker readable typography)
  ctx.fillStyle = '#f8fafc';
  if (ctx.roundRect) {
    ctx.beginPath();
    ctx.roundRect(30, curY, width - 60, custBoxHeight, 8);
    ctx.fill();
    ctx.strokeStyle = '#cbd5e1';
    ctx.stroke();
  } else {
    ctx.fillRect(30, curY, width - 60, custBoxHeight);
  }

  ctx.fillStyle = '#475569';
  ctx.font = 'bold 10px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.fillText('BILLED TO:', 46, curY + 20);

  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 15px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  const topCustLine = [custName, custPhone].filter(Boolean).join('  •  ');
  ctx.fillText(topCustLine, 46, curY + 40);

  ctx.fillStyle = '#334155';
  ctx.font = '500 11.5px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  let subInfo = [];
  if (custCode) subInfo.push(`Code: ${custCode}`);
  if (custAddress) subInfo.push(custAddress);
  const subFallback = buyer.isWalkInCash ? 'Cash Retail Counter Sale' : 'Wholesale Registered Outlet';
  ctx.fillText(subInfo.join('  •  ') || subFallback, 46, curY + 58);

  if (invNotes) {
    ctx.fillStyle = '#92400e';
    ctx.font = 'bold 11px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    ctx.fillText(`Party / Notes: ${invNotes.slice(0, 72)}`, 46, curY + 76);
  }

  ctx.fillStyle = '#475569';
  ctx.font = '600 11px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText(`Terms: ${terms}`, width - 46, curY + 20);
  ctx.textAlign = 'left';

  // 3. Line Items Table
  curY += custBoxHeight + 14;
  const tableX = 30;
  const tableWidth = width - 60; // 740px
  const tableRightX = tableX + tableWidth - 18; // 752px (18px clean padding inside table border)

  // Table Header
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(tableX, curY, tableWidth, tableHeaderHeight);

  ctx.fillStyle = '#f8fafc';
  ctx.font = 'bold 11px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('#', 42, curY + 22);
  ctx.fillText('ITEM DESCRIPTION', 75, curY + 22);
  ctx.fillText('UNIT', 425, curY + 22);

  ctx.textAlign = 'right';
  ctx.fillText('QTY', 535, curY + 22);
  ctx.fillText('RATE (₹)', 635, curY + 22);
  ctx.fillText('AMOUNT (₹)', tableRightX, curY + 22);
  ctx.textAlign = 'left';

  curY += tableHeaderHeight;

  // Table Rows (grouped combos hide individual item rates, matching existing invoice fonts & colors)
  groupedItems.forEach((entry, idx) => {
    if (entry.kind === 'combo') {
      const cRowH = rowHeight + (entry.members.length * comboSubHeight) + 8;
      const isEvenCombo = idx % 2 === 0;
      ctx.fillStyle = isEvenCombo ? '#ffffff' : '#f8fafc';
      ctx.fillRect(tableX, curY, tableWidth, cRowH);
      ctx.strokeStyle = '#f1f5f9';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(tableX, curY + cRowH);
      ctx.lineTo(tableX + tableWidth, curY + cRowH);
      ctx.stroke();

      ctx.fillStyle = '#64748b';
      ctx.font = '500 11px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(`${idx + 1}`, 42, curY + 22);

      const comboTitle = formatCrossSellDisplayName(entry.combo_label);
      ctx.fillStyle = '#1e293b';
      ctx.font = 'bold 12px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
      const fittedTitle = fitTextToWidth(ctx, comboTitle, 290);
      ctx.fillText(fittedTitle, 64, curY + 22);
      const titleW = ctx.measureText(fittedTitle).width;

      // Subtle brand-amber "COMBO" pill matching the footer thank-you strip & header gold
      const pillX = 64 + titleW + 8;
      const pillY = curY + 10;
      ctx.fillStyle = '#fef3c7';
      ctx.strokeStyle = '#f59e0b';
      ctx.lineWidth = 1;
      if (ctx.roundRect) {
        ctx.beginPath();
        ctx.roundRect(pillX, pillY, 44, 15, 4);
        ctx.fill();
        ctx.stroke();
      } else {
        ctx.fillRect(pillX, pillY, 44, 15);
        ctx.strokeRect(pillX, pillY, 44, 15);
      }
      ctx.fillStyle = '#92400e';
      ctx.font = 'bold 8.5px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('COMBO', pillX + 22, pillY + 10.5);
      ctx.textAlign = 'left';

      ctx.fillStyle = '#475569';
      ctx.font = '500 11px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
      ctx.fillText('1 Combo', 425, curY + 22);

      ctx.fillStyle = '#0f172a';
      ctx.font = `bold 12px ${SANS_FONT}`;
      ctx.textAlign = 'right';
      ctx.fillText(`${entry.combo_qty_display}`, 535, curY + 22);

      ctx.fillStyle = '#334155';
      ctx.font = `500 11.5px ${SANS_FONT}`;
      ctx.fillText(`₹${entry.unit_rate.toFixed(2)}`, 635, curY + 22);

      ctx.fillStyle = '#0f172a';
      ctx.font = `bold 12px ${SANS_FONT}`;
      ctx.fillText(`₹${entry.total.toFixed(2)}`, tableRightX, curY + 22);
      ctx.textAlign = 'left';

      let subY = curY + 40;
      ctx.fillStyle = '#475569';
      ctx.font = '500 11px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
      entry.members.forEach((mem) => {
        const cleanDesc = formatCrossSellDisplayName(mem.desc);
        const cleanUnit = formatCrossSellUnit(mem.pkg);
        ctx.fillText(fitTextToWidth(ctx, `• ${cleanDesc} (${cleanUnit}) × ${mem.qty}`, 390), 74, subY);
        subY += comboSubHeight;
      });
      curY += cRowH;
      return;
    }

    const itm = entry.item;
    const isEven = idx % 2 === 0;
    ctx.fillStyle = isEven ? '#ffffff' : '#f8fafc';
    ctx.fillRect(tableX, curY, tableWidth, rowHeight);

    // Row bottom border
    ctx.strokeStyle = '#f1f5f9';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(tableX, curY + rowHeight);
    ctx.lineTo(tableX + tableWidth, curY + rowHeight);
    ctx.stroke();

    const p = products.find(prod => prod.id === itm.product_id);
    const rawItemName = p?.name || itm.item_description || itm.product_name || `Item ${idx + 1}`;
    const name = formatCrossSellDisplayName(rawItemName);
    let rawUnit = (itm.packaging_unit || p?.packaging_unit || 'PKT').trim();
    if (/BOX|BUCKET|CONTAINER/i.test(rawItemName) || (itm.sku && itm.sku.startsWith('RAIS-BOX-')) || (p?.sku && p.sku.startsWith('RAIS-BOX-'))) {
      if (/KG/i.test(rawUnit)) {
        rawUnit = '100 NOS';
      }
    }
    const unit = formatCrossSellUnit(rawUnit);
    const qty = Number(itm.quantity || 1);
    const rate = parseFloat(itm.unit_price || 0).toFixed(2);
    const rawLineTot = parseFloat(itm.line_total ?? (qty * parseFloat(itm.unit_price || 0)));
    const isReturnLine = qty < 0 || rawLineTot < 0 || /^RETURN\b/i.test(rawItemName);
    const lineTotStr = `${rawLineTot < 0 ? '-' : ''}₹${Math.abs(rawLineTot).toFixed(2)}${isReturnLine ? ' (CR)' : ''}`;

    ctx.fillStyle = '#64748b';
    ctx.font = '500 11px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(`${idx + 1}`, 42, curY + 22);

    ctx.fillStyle = isReturnLine ? '#b91c1c' : '#1e293b';
    ctx.font = 'bold 12px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    ctx.fillText(fitTextToWidth(ctx, isReturnLine && !/^RETURN/i.test(name) ? `RETURN: ${name}` : name, 348), 64, curY + 22);

    ctx.fillStyle = '#475569';
    ctx.font = '500 11px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    ctx.fillText(fitTextToWidth(ctx, unit, 82), 425, curY + 22);

    ctx.fillStyle = isReturnLine ? '#b91c1c' : '#0f172a';
    ctx.font = `bold 12px ${SANS_FONT}`;
    ctx.textAlign = 'right';
    ctx.fillText(`${qty}`, 535, curY + 22);

    ctx.fillStyle = '#334155';
    ctx.font = `500 11.5px ${SANS_FONT}`;
    ctx.fillText(`₹${rate}`, 635, curY + 22);

    ctx.fillStyle = isReturnLine ? '#b91c1c' : '#0f172a';
    ctx.font = `bold 12px ${SANS_FONT}`;
    ctx.fillText(lineTotStr, tableRightX, curY + 22);
    ctx.textAlign = 'left';

    curY += rowHeight;
  });

  // 3b. 3-Card Smart Cross-Sell Strip (No prices — "Ask on WhatsApp" + Real Thumbnails)
  curY += drawThreeCrossSellCardsStrip(ctx, {
    curY,
    width,
    crossSells,
    preloadedImagesMap,
    preloadedSuggestionImage,
  });

  // 4. Financial Summary Card (Merged Clean Single Card when Cleared, 2-Card UPI + Due Waterfall when Unpaid/Prior Due)
  curY += 14;
  if (isClearedCleanly) {
    const modeLabel = (paymentMethod || 'UPI').toUpperCase();
    ctx.fillStyle = '#f8fafc';
    if (ctx.roundRect) {
      ctx.beginPath();
      ctx.roundRect(30, curY, width - 60, boxHeight, 8);
      ctx.fill();
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 1;
      ctx.stroke();
    } else {
      ctx.fillRect(30, curY, width - 60, boxHeight);
    }

    // Left Half: Single crisp Paid line + Save UPI + Dynamic Next Dispatch + Amount in Words
    const dispatchMsg = deriveNextDispatchLabel(invoice?.invoice_date, invoice?.created_at);
    ctx.fillStyle = '#065f46';
    ctx.font = `bold 15px ${SANS_FONT}`;
    ctx.fillText(`Paid ₹${receivedAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })} via ${modeLabel}`, 48, curY + 28);

    ctx.fillStyle = '#334155';
    ctx.font = `500 11px ${SANS_FONT}`;
    ctx.fillText('Save UPI 9347453135@ybl for future digital orders', 48, curY + 50);

    if (dispatchMsg) {
      ctx.fillStyle = '#047857';
      ctx.font = `600 10.5px ${SANS_FONT}`;
      ctx.fillText(dispatchMsg, 48, curY + 72);
    }

    ctx.fillStyle = '#475569';
    ctx.font = `600 10.5px ${SANS_FONT}`;
    ctx.fillText(fitTextToWidth(ctx, `Bill Total in words: ${numberToIndianWords(totalAmount)}`, 388), 48, curY + (dispatchMsg ? 98 : 88));

    // Vertical divider
    ctx.strokeStyle = '#cbd5e1';
    ctx.beginPath();
    ctx.moveTo(450, curY + 12);
    ctx.lineTo(450, curY + boxHeight - 12);
    ctx.stroke();

    // Right Half: Clean Totals Table (Hide redundant Subtotal unless discount > 0)
    const rX = width - 48;
    if (discountAmount > 0.01) {
      ctx.fillStyle = '#475569';
      ctx.font = `600 11px ${SANS_FONT}`;
      ctx.fillText('Subtotal:', 470, curY + 24);
      ctx.fillStyle = '#0f172a';
      ctx.font = `bold 11.5px ${SANS_FONT}`;
      ctx.textAlign = 'right';
      ctx.fillText(`₹${subtotal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`, rX, curY + 24);
      ctx.textAlign = 'left';

      ctx.fillStyle = '#15803d';
      ctx.font = `600 10.5px ${SANS_FONT}`;
      ctx.fillText('Discount:', 470, curY + 42);
      ctx.font = `bold 11px ${SANS_FONT}`;
      ctx.textAlign = 'right';
      ctx.fillText(`-₹${discountAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`, rX, curY + 42);
      ctx.textAlign = 'left';
    }

    const bY = curY + (discountAmount > 0.01 ? 52 : 28);
    ctx.fillStyle = '#0f172a';
    if (ctx.roundRect) {
      ctx.beginPath();
      ctx.roundRect(468, bY, rX - 468, 28, 6);
      ctx.fill();
    } else {
      ctx.fillRect(468, bY, rX - 468, 28);
    }
    ctx.fillStyle = '#e5b84b';
    ctx.font = `bold 11.5px ${SANS_FONT}`;
    ctx.fillText('BILL TOTAL:', 480, bY + 18);
    ctx.fillStyle = '#ffffff';
    ctx.font = `bold 13.5px ${SANS_FONT}`;
    ctx.textAlign = 'right';
    ctx.fillText(`₹${totalAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`, rX - 10, bY + 18);
    ctx.textAlign = 'left';

    if (discountAmount <= 0.01) {
      ctx.strokeStyle = '#e2e8f0';
      ctx.beginPath();
      ctx.moveTo(468, curY + 74);
      ctx.lineTo(rX, curY + 74);
      ctx.stroke();
    }

    ctx.fillStyle = '#065f46';
    ctx.font = `bold 11.5px ${SANS_FONT}`;
    ctx.fillText('Balance Due:', 470, curY + (discountAmount > 0.01 ? 106 : 98));
    ctx.font = `bold 12.5px ${SANS_FONT}`;
    ctx.textAlign = 'right';
    ctx.fillText('₹0.00', rX, curY + (discountAmount > 0.01 ? 106 : 98));
    ctx.textAlign = 'left';

    curY += boxHeight + 12;
  } else {
    // Preserve full 2-box UPI Settlement + Prior Past Due + Balance Due Waterfall for Unpaid / Credit / Partial bills
    const summaryWidth = 320;
    const summaryX = width - 30 - summaryWidth;
    const summaryRightX = summaryX + summaryWidth - 18;
    const summaryBannerRightX = summaryX + summaryWidth - 24;
    const upiWidth = width - 60 - summaryWidth - 20;
    const leftBoxX = 30;
    const leftBoxRightX = leftBoxX + upiWidth - 18;
    const leftBoxTextX = leftBoxX + 18;
    const totalObligation = totalAmount + priorBalance;

    ctx.fillStyle = '#f8fafc';
    if (ctx.roundRect) {
      ctx.beginPath();
      ctx.roundRect(summaryX, curY, summaryWidth, boxHeight, 8);
      ctx.fill();
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 1;
      ctx.stroke();
    } else {
      ctx.fillRect(summaryX, curY, summaryWidth, boxHeight);
    }

    let sY = curY + 20;
    if (discountAmount > 0.01) {
      ctx.fillStyle = '#475569';
      ctx.font = `500 11px ${SANS_FONT}`;
      ctx.fillText('Subtotal:', summaryX + 18, sY);
      ctx.fillStyle = '#0f172a';
      ctx.font = `bold 11.5px ${SANS_FONT}`;
      ctx.textAlign = 'right';
      ctx.fillText(`₹${subtotal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`, summaryRightX, sY);
      ctx.textAlign = 'left';

      sY += 15;
      ctx.fillStyle = '#16a34a';
      ctx.font = `500 10.5px ${SANS_FONT}`;
      ctx.fillText('Discount:', summaryX + 18, sY);
      ctx.font = `bold 11px ${SANS_FONT}`;
      ctx.textAlign = 'right';
      ctx.fillText(`-₹${discountAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`, summaryRightX, sY);
      ctx.textAlign = 'left';
    }

    const bannerY = discountAmount > 0.01 ? sY + 8 : curY + 18;
    const bannerH = 28;
    ctx.fillStyle = '#0f172a';
    if (ctx.roundRect) {
      ctx.beginPath();
      ctx.roundRect(summaryX + 12, bannerY, summaryWidth - 24, bannerH, 6);
      ctx.fill();
    } else {
      ctx.fillRect(summaryX + 12, bannerY, summaryWidth - 24, bannerH);
    }
    ctx.fillStyle = '#e5b84b';
    ctx.font = `bold 11.5px ${SANS_FONT}`;
    ctx.fillText('BILL TOTAL:', summaryX + 22, bannerY + 18);
    ctx.fillStyle = '#ffffff';
    ctx.font = `bold 13.5px ${SANS_FONT}`;
    ctx.textAlign = 'right';
    ctx.fillText(`₹${totalAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`, summaryBannerRightX, bannerY + 18);
    ctx.textAlign = 'left';

    const modeBadgeText = (paymentMethod || 'UPI').toUpperCase();
    const formattedDueDate = invoice?.due_date ? formatShortDueDate(invoice.due_date) : '';
    const settledHasDue = closingBalance !== null && closingBalance > 0.01;

  if (isSettled) {
    if (priorBalance > 0.01) {
      // ─── UNIFIED ACCOUNT WATERFALL (Overall Previous Due -> Total Payable -> Paid -> Current Balance) ───
      sY = bannerY + bannerH + 16;
      ctx.fillStyle = '#92400e';
      ctx.font = `600 10.5px ${SANS_FONT}`;
      ctx.textAlign = 'left';
      ctx.fillText('Previous Due (Overall):', summaryX + 18, sY);
      ctx.font = `bold 11px ${SANS_FONT}`;
      ctx.textAlign = 'right';
      ctx.fillText(`+₹${priorBalance.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`, summaryRightX, sY);
      ctx.textAlign = 'left';

      sY += 17;
      ctx.fillStyle = '#334155';
      ctx.font = `600 10.5px ${SANS_FONT}`;
      ctx.fillText('Total Payable:', summaryX + 18, sY);
      ctx.font = `bold 11px ${SANS_FONT}`;
      ctx.fillStyle = '#0f172a';
      ctx.textAlign = 'right';
      ctx.fillText(`₹${totalObligation.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`, summaryRightX, sY);
      ctx.textAlign = 'left';

      sY += 17;
      ctx.fillStyle = '#15803d';
      ctx.font = `600 10.5px ${SANS_FONT}`;
      ctx.fillText(`Amount Paid (${modeBadgeText}):`, summaryX + 18, sY);
      ctx.font = `bold 11px ${SANS_FONT}`;
      ctx.textAlign = 'right';
      ctx.fillText(`-₹${receivedAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`, summaryRightX, sY);
      ctx.textAlign = 'left';

      sY += 11;
      ctx.strokeStyle = '#e2e8f0';
      ctx.beginPath();
      ctx.moveTo(summaryX + 14, sY);
      ctx.lineTo(summaryRightX, sY);
      ctx.stroke();

      sY = (settledHasDue && formattedDueDate) ? curY + 146 : curY + 152;
      const isDueCleared = !settledHasDue;
      ctx.fillStyle = isDueCleared ? '#15803d' : '#dc2626';
      ctx.font = `bold 11.5px ${SANS_FONT}`;
      ctx.fillText('CURRENT BALANCE DUE:', summaryX + 18, sY);
      ctx.font = isDueCleared ? `bold 11.5px ${SANS_FONT}` : `bold 15px ${SANS_FONT}`;
      ctx.textAlign = 'right';
      ctx.fillText(
        isDueCleared ? '₹0.00 (Cleared)' : `₹${closingBalance.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`,
        summaryRightX,
        sY
      );
      ctx.textAlign = 'left';
      if (settledHasDue && formattedDueDate) {
        ctx.fillStyle = '#dc2626';
        ctx.font = `bold 10px ${SANS_FONT}`;
        ctx.fillText(`Pay by: ${formattedDueDate}`, summaryX + 18, curY + 164);
      }
    } else {
      // Settled with NO prior dues (Current Bill -> Amount Paid -> Current Balance)
      sY = bannerY + bannerH + 22;
      ctx.fillStyle = '#15803d';
      ctx.font = `600 11px ${SANS_FONT}`;
      ctx.textAlign = 'left';
      ctx.fillText(`Amount Paid (${modeBadgeText}):`, summaryX + 18, sY);
      ctx.font = `bold 12px ${SANS_FONT}`;
      ctx.textAlign = 'right';
      ctx.fillText(`-₹${receivedAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`, summaryRightX, sY);
      ctx.textAlign = 'left';

      sY += 18;
      ctx.strokeStyle = '#e2e8f0';
      ctx.beginPath();
      ctx.moveTo(summaryX + 14, sY);
      ctx.lineTo(summaryRightX, sY);
      ctx.stroke();

      sY = (settledHasDue && formattedDueDate) ? curY + 146 : curY + 152;
      const isDueCleared = !settledHasDue;
      ctx.fillStyle = isDueCleared ? '#15803d' : '#dc2626';
      ctx.font = `bold 11.5px ${SANS_FONT}`;
      ctx.fillText('CURRENT BALANCE DUE:', summaryX + 18, sY);
      ctx.font = isDueCleared ? `bold 11.5px ${SANS_FONT}` : `bold 15px ${SANS_FONT}`;
      ctx.textAlign = 'right';
      ctx.fillText(
        isDueCleared ? '₹0.00 (Cleared)' : `₹${closingBalance.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`,
        summaryRightX,
        sY
      );
      ctx.textAlign = 'left';
      if (settledHasDue && formattedDueDate) {
        ctx.fillStyle = '#dc2626';
        ctx.font = `bold 10px ${SANS_FONT}`;
        ctx.fillText(`Pay by: ${formattedDueDate}`, summaryX + 18, curY + 164);
      }
    }
  } else {
    // ─── UNSETTLED / DUE BILL SUMMARY ───
    const effectiveDue = (overallDue !== null && overallDue !== undefined) ? overallDue : outstandingAmount;
    sY = bannerY + bannerH + 20;
    if (priorBalance > 0.01) {
      ctx.fillStyle = '#92400e';
      ctx.font = `600 10.5px ${SANS_FONT}`;
      ctx.textAlign = 'left';
      ctx.fillText('Previous Due (Overall):', summaryX + 18, sY);
      ctx.font = `bold 11.5px ${SANS_FONT}`;
      ctx.textAlign = 'right';
      ctx.fillText(`+₹${priorBalance.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`, summaryRightX, sY);
      ctx.textAlign = 'left';
    } else {
      ctx.fillStyle = '#475569';
      ctx.font = `500 11px ${SANS_FONT}`;
      ctx.fillText('Previous Due (Overall):', summaryX + 18, sY);
      ctx.font = `bold 11.5px ${SANS_FONT}`;
      ctx.textAlign = 'right';
      ctx.fillText('₹0.00', summaryRightX, sY);
      ctx.textAlign = 'left';
    }

    sY += 18;
    ctx.strokeStyle = '#e2e8f0';
    ctx.beginPath();
    ctx.moveTo(summaryX + 14, sY);
    ctx.lineTo(summaryRightX, sY);
    ctx.stroke();

    const showPayBy = effectiveDue > 0.01 && Boolean(formattedDueDate);
    sY = showPayBy ? curY + 144 : curY + 150;
    ctx.fillStyle = effectiveDue > 0.01 ? '#dc2626' : '#15803d';
    ctx.font = `bold 11.5px ${SANS_FONT}`;
    ctx.fillText('CURRENT BALANCE DUE:', summaryX + 18, sY);
    ctx.font = `bold 15.5px ${SANS_FONT}`;
    ctx.textAlign = 'right';
    ctx.fillText(`₹${effectiveDue.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`, summaryRightX, sY);
    ctx.textAlign = 'left';

    if (showPayBy) {
      ctx.fillStyle = '#dc2626';
      ctx.font = `bold 10px ${SANS_FONT}`;
      ctx.fillText(`Pay by: ${formattedDueDate}`, summaryX + 18, curY + 163);
    }
  }

  // Left Side: Payment Settlement & Verification Box OR UPI Payment Box
  if (isSettled) {
    // ─── A: COUNTER SETTLEMENT & UPI DETAILS BOX ───
    ctx.fillStyle = '#f0fdf4';
    if (ctx.roundRect) {
      ctx.beginPath();
      ctx.roundRect(leftBoxX, curY, upiWidth, boxHeight, 8);
      ctx.fill();
      ctx.strokeStyle = '#86efac';
      ctx.lineWidth = 1;
      ctx.stroke();
    } else {
      ctx.fillRect(leftBoxX, curY, upiWidth, boxHeight);
    }

    const isCleared = (closingBalance !== null && closingBalance <= 0.01) || (isPaid && (closingBalance === null || closingBalance <= 0.01));

    // Top Header Badge Title
    ctx.fillStyle = '#15803d';
    ctx.font = 'bold 11px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    ctx.fillText(isCleared ? '✓ PAYMENT RECEIVED & VERIFIED' : '✓ PARTIAL PAYMENT RECEIVED', leftBoxTextX, curY + 22);

    // Mode Pill on Right of Header
    ctx.font = 'bold 9.5px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    const modeBadgeWidth = Math.max(54, ctx.measureText(modeBadgeText).width + 16);
    const modeBadgeX = leftBoxRightX - modeBadgeWidth;
    const modeBadgeY = curY + 11;
    ctx.fillStyle = '#dcfce7';
    if (ctx.roundRect) {
      ctx.beginPath();
      ctx.roundRect(modeBadgeX, modeBadgeY, modeBadgeWidth, 18, 4);
      ctx.fill();
      ctx.strokeStyle = '#86efac';
      ctx.lineWidth = 1;
      ctx.stroke();
    } else {
      ctx.fillRect(modeBadgeX, modeBadgeY, modeBadgeWidth, 18);
    }
    ctx.fillStyle = '#166534';
    ctx.textAlign = 'center';
    ctx.fillText(modeBadgeText, modeBadgeX + modeBadgeWidth / 2, modeBadgeY + 13);
    ctx.textAlign = 'left';

    // Header divider line
    ctx.strokeStyle = '#bbf7d0';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(leftBoxX + 14, curY + 34);
    ctx.lineTo(leftBoxRightX, curY + 34);
    ctx.stroke();

    if (isCleared) {
      let lY = curY + 56;
      ctx.fillStyle = '#065f46';
      ctx.font = 'bold 14.5px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
      ctx.fillText(`Paid ₹${receivedAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })} via ${modeBadgeText}`, leftBoxTextX, lY);

      lY = curY + 78;
      ctx.fillStyle = '#334155';
      ctx.font = '600 11px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
      ctx.fillText('Received by: RAIS AGENCIES (Rayachoty Depot)', leftBoxTextX, lY);

      lY = curY + 98;
      ctx.fillStyle = '#64748b';
      ctx.font = '500 10px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
      ctx.fillText('Save UPI 9347453135@ybl for future digital orders', leftBoxTextX, lY);

      // Clean All-Dues-Cleared Pill
      const pillY = curY + 124;
      const pillH = 34;
      const pillX = leftBoxX + 14;
      const pillW = upiWidth - 28;
      ctx.fillStyle = '#dcfce7';
      if (ctx.roundRect) {
        ctx.beginPath();
        ctx.roundRect(pillX, pillY, pillW, pillH, 6);
        ctx.fill();
        ctx.strokeStyle = '#86efac';
        ctx.lineWidth = 1;
        ctx.stroke();
      } else {
        ctx.fillRect(pillX, pillY, pillW, pillH);
      }
      ctx.fillStyle = '#15803d';
      ctx.font = 'bold 11px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
      ctx.textAlign = 'center';
      const clearedMsg = advanceCredit > 0.01
        ? `✓ ALL DUES CLEARED (Advance Credit: ₹${advanceCredit.toLocaleString('en-IN', { minimumFractionDigits: 2 })})`
        : '✓ ALL DUES FULLY CLEARED (Current Balance: ₹0.00)';
      ctx.fillText(clearedMsg, pillX + pillW / 2, pillY + 21);
      ctx.textAlign = 'left';
    } else {
      // Partial Paid: highlight amount paid + UPI details for balance without repeating due bar
      ctx.fillStyle = '#065f46';
      ctx.font = 'bold 14.5px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
      ctx.fillText(`Paid ₹${receivedAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })} via ${modeBadgeText}`, leftBoxTextX, curY + 58);

      ctx.strokeStyle = '#bbf7d0';
      ctx.beginPath();
      ctx.moveTo(leftBoxX + 14, curY + 72);
      ctx.lineTo(leftBoxRightX, curY + 72);
      ctx.stroke();

      ctx.fillStyle = '#0f172a';
      ctx.font = `bold 14.5px ${SANS_FONT}`;
      ctx.fillText('Balance UPI: 9347453135@ybl', leftBoxTextX, curY + 95);

      ctx.fillStyle = '#334155';
      ctx.font = `600 10.5px ${SANS_FONT}`;
      ctx.fillText('Payee: RAIS AGENCIES (Rayachoty Depot)', leftBoxTextX, curY + 118);

      ctx.fillStyle = '#059669';
      ctx.font = `600 10.5px ${SANS_FONT}`;
      ctx.fillText('GPay • PhonePe • Paytm • BHIM: 9347453135', leftBoxTextX, curY + 139);
    }

  } else {
    // ─── B: OFFICIAL UPI SETTLEMENT BOX (Unpaid Bills) ───
    ctx.fillStyle = '#f0fdf4';
    if (ctx.roundRect) {
      ctx.beginPath();
      ctx.roundRect(leftBoxX, curY, upiWidth, boxHeight, 8);
      ctx.fill();
      ctx.strokeStyle = '#86efac';
      ctx.lineWidth = 1;
      ctx.stroke();
    } else {
      ctx.fillRect(leftBoxX, curY, upiWidth, boxHeight);
    }

    ctx.fillStyle = '#15803d';
    ctx.font = `bold 11.5px ${SANS_FONT}`;
    ctx.fillText('💳 OFFICIAL UPI SETTLEMENT', leftBoxTextX, curY + 22);

    // Subtle header divider
    ctx.strokeStyle = '#bbf7d0';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(leftBoxX + 14, curY + 34);
    ctx.lineTo(leftBoxRightX, curY + 34);
    ctx.stroke();

    ctx.fillStyle = '#0f172a';
    ctx.font = `bold 18px ${SANS_FONT}`;
    ctx.fillText('9347453135@ybl', leftBoxTextX, curY + 62);

    ctx.fillStyle = '#334155';
    ctx.font = '600 11.5px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    ctx.fillText('Payee: RAIS AGENCIES (Rayachoty Depot)', leftBoxTextX, curY + 86);

    ctx.fillStyle = '#475569';
    ctx.font = '500 11px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    ctx.fillText('GPay • PhonePe • Paytm • BHIM: 9347453135', leftBoxTextX, curY + 109);

    ctx.fillStyle = '#059669';
    ctx.font = '600 10.5px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    ctx.fillText('✓ Instant receipt credit on verification — scan QR below to reorder', leftBoxTextX, curY + 135);
  }

  // Amount in Words Line for Unpaid / Partial Waterfall
  const effectiveDueFinal = (overallDue !== null && overallDue !== undefined) ? overallDue : outstandingAmount;
  const wordsTargetAmt = (!isSettled && effectiveDueFinal > 0.01)
    ? effectiveDueFinal
    : (isSettled && closingBalance !== null && closingBalance > 0.01)
      ? closingBalance
      : totalAmount;
  const wordsPrefix = ((!isSettled && effectiveDueFinal > 0.01) || (isSettled && closingBalance !== null && closingBalance > 0.01))
    ? 'Total Due in words'
    : 'Bill Total in words';
  curY += boxHeight + 6;
  ctx.fillStyle = '#334155';
  ctx.font = '600 10.5px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.fillText(fitTextToWidth(ctx, `${wordsPrefix}: ${numberToIndianWords(wordsTargetAmt)}`, width - 64), 32, curY + 10);
  curY += 28;
  }

  // 4b. Dark Navy Hero 1-QR All-in-1 Bar
  const qrPayload = CATALOGUE_QR_URL;

  const linksBannerH = drawQuickLinksAndQrBanner(ctx, {
    curY,
    width,
    skuLabel: getDynamicSkuLabel(products),
    qrData: qrPayload,
    qrLabel: 'SCAN ME',
    qrLabelColor: '#047857',
  });

  curY += linksBannerH + 12;

  // 5. Practical Cold-Chain & Delivery Footer (Personal thank-you for named customers)
  const personalThankYou = buildPersonalThankYouText(bName, ctx, width - 90);
  drawThankYouFooter(ctx, {
    curY,
    width,
    footerHeight,
    thankYouText: personalThankYou,
    generatedLine: `Generated electronically on ${invoiceDateTimeStr}. Computer generated bill — no physical signature required.`,
  });

  return canvas;
};

export const generateInvoiceBlob = async (data) => {
  let preloadedImg = null;
  const preloadedImagesMap = {};
  try {
    const processedItems = (data?.items && data.items.length > 0) ? data.items : [];
    const prodList = data?.products || [];
    const invNum = data?.invoice?.invoice_number || 'INV-DRAFT';
    const buyer = resolveInvoiceBuyerInfo(data?.invoice, data?.customer);
    const buyerName = buyer.businessName || '';
    const crossSells = data?.includeRestockSuggestion !== false
      ? deriveThreeCrossSells(
          processedItems,
          prodList,
          data?.restockSuggestion || data?.invoice?.restock_suggestion,
          buyerName,
          data?.recentPurchases || data?.customer?.recent_purchases || data?.customerPricingHistory || data?.invoice?.recent_purchases,
          `${invNum}|${buyerName}`
        )
      : [];

    const urls = new Set();
    processedItems.forEach((itm) => {
      const p = prodList.find((x) => x.id === itm.product_id);
      const u = getProductImageUrl(p || { sku: itm.sku, name: itm.item_description || itm.product_name });
      if (u) urls.add(u);
    });
    crossSells.forEach((cs) => {
      const u = cs.image_url || getProductImageUrl(cs);
      if (u) urls.add(u);
    });

    await Promise.all(
      Array.from(urls).map(async (u) => {
        const img = await preloadImage(u, 2000);
        if (img) preloadedImagesMap[u] = img;
      })
    );
    if (crossSells[0]?.image_url) {
      preloadedImg = preloadedImagesMap[crossSells[0].image_url] || null;
    }
  } catch (err) {
    console.warn('Invoice image preload failed gracefully:', err);
  }

  const canvas = generateInvoiceCanvas({
    ...data,
    preloadedSuggestionImage: preloadedImg,
    preloadedImagesMap
  });

  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Canvas blob generation failed'));
      },
      'image/png',
      0.95
    );
  });
};

export const generateInvoiceFile = async (data) => {
  const blob = await generateInvoiceBlob(data);
  const invNumber = data?.invoice?.invoice_number || 'INV';
  return new File([blob], `RAIS_Invoice_${invNumber}.png`, { type: 'image/png' });
};

export const downloadInvoiceImage = async (data) => {
  const blob = await generateInvoiceBlob(data);
  const invNumber = data?.invoice?.invoice_number || 'INV';
  return saveOrShareBlob(blob, `RAIS_Invoice_${invNumber}.png`, 'image/png', `RAIS Invoice #${invNumber}`);
};
