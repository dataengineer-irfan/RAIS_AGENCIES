/**
 * RAIS AGENCIES — High-Resolution Canvas Invoice Image Generator
 * Generates an ultra-crisp, branded PNG invoice receipt card client-side
 * with zero external dependencies for direct WhatsApp image sharing.
 */

import { getProductImageUrl, preloadImage, getTeluguCompanionPhrase } from './productMediaMap.js';
import { saveOrShareBlob } from './mobileHelpers.js';
import { summarizeInvoiceSettlement } from './creditAccountHelpers.js';
import {
  cleanDisplayText,
  formatDisplayTitleCase,
  getDynamicSkuLabel,
  polishTeluguText,
  drawRaisBrandHeaderLeft,
  drawQuickLinksAndQrBanner,
  drawThankYouFooter,
  numberToIndianWords,
  CATALOGUE_QR_URL
} from './receiptCanvasHelpers.js';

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

export const deriveRestockSuggestion = (
  items = [], 
  products = [], 
  explicitSuggestion = null, 
  customerContextText = '',
  recentPurchases = null
) => {
  if (explicitSuggestion) {
    const s = { ...explicitSuggestion };
    if (!s.image_url) s.image_url = getProductImageUrl(s);
    if (!s.telugu_note) s.telugu_note = getTeluguCompanionPhrase(s.name);
    // Sanitize packaging unit if box has KG
    if (/BOX|BUCKET|CONTAINER/i.test(s.name || '') && /KG/i.test(s.packaging_unit || '')) {
      s.packaging_unit = '100 NOS';
    }
    return s;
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

  // 3. Strict Negative Disqualification Function
  const isDisqualified = (candidate) => {
    if (!candidate) return true;
    const candId = String(candidate.id || '');
    if (purchasedProductIds.has(candId) || recentProductIds.has(candId)) return true;
    const cSku = (candidate.sku || '').toUpperCase().trim();
    if (cSku && (purchasedSkus.has(cSku) || recentSkus.has(cSku))) return true;

    const cName = (candidate.name || '').toUpperCase();
    // SKU-prefix family & Takeaway Box exclusion: if customer bought ANY box, block ALL takeaway boxes/buckets
    const isTakeawayBox = (/BOX|BUCKET/i.test(cName) || cSku.startsWith('RAIS-BOX-') || cSku.startsWith('RAIS-BKT-')) && !/BUTTER\s*PAPER|GREASEPROOF|TISSUE/i.test(cName);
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

  // ── True Complementary Cross-Sell Ladders ──
  // A. PIZZA LADDER
  if (isPizza) {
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
      candidate = available.find(p => /BUTTER\s*PAPER|GREASEPROOF/i.test(p.name)) ||
                  available.find(p => /MAYO/i.test(p.name));
      if (candidate) contextNote = 'Greaseproof Wrapping Paper';
    } else {
      candidate = available.find(p => /TORTILLA|TORTILLAH/i.test(p.name)) ||
                  available.find(p => /MAYO/i.test(p.name));
      if (candidate) contextNote = 'Fresh Tortilla Wraps in Stock';
    }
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

/**
 * Derives 3 category-diversified, strictly IN-STOCK complementary cross-sell cards
 * using only already-loaded client catalogue & bill items (zero DB egress).
 */
export const deriveThreeCrossSells = (
  items = [],
  products = [],
  explicitSuggestion = null,
  customerContextText = '',
  recentPurchases = null
) => {
  let prodList = products;
  if ((!prodList || !prodList.length) && typeof window !== 'undefined') {
    try {
      const cached = JSON.parse(localStorage.getItem('rais_cached_products') || '[]');
      if (Array.isArray(cached) && cached.length > 0) prodList = cached;
    } catch (_) {}
  }

  const primary = deriveRestockSuggestion(items, prodList, explicitSuggestion, customerContextText, recentPurchases);
  const picks = [];
  const usedIds = new Set();
  const usedSkus = new Set();
  const usedCategories = new Set();

  (items || []).forEach((it) => {
    if (it.product_id) usedIds.add(String(it.product_id));
    if (it.sku) usedSkus.add(String(it.sku).toUpperCase());
  });

  if (primary) {
    if (primary.id) usedIds.add(String(primary.id));
    if (primary.sku) usedSkus.add(String(primary.sku).toUpperCase());
    picks.push({
      ...primary,
      packaging_unit: _sanitizeCrossSellUnit(primary),
    });
  }

  const inStockPool = (prodList || []).filter((p) => {
    if (!p || p.is_active === false) return false;
    const stock = p.current_stock ?? p.stock_qty ?? p.available_stock;
    if (stock !== undefined && stock !== null && Number(stock) <= 0) return false;
    if (usedIds.has(String(p.id))) return false;
    if (p.sku && usedSkus.has(String(p.sku).toUpperCase())) return false;
    return true;
  });

  // Prioritize distinct categories/families (packaging, seasoning, sauces, cheese, sides)
  for (const p of inStockPool) {
    if (picks.length >= 3) break;
    const catKey = String(p.category_id || p.category_name || (p.sku || '').split('-').slice(0, 2).join('-') || p.id);
    if (usedCategories.has(catKey) && inStockPool.length > 4) continue;
    usedCategories.add(catKey);
    usedIds.add(String(p.id));
    picks.push({
      id: p.id,
      sku: p.sku,
      name: p.name,
      packaging_unit: _sanitizeCrossSellUnit(p),
    });
  }

  // Backfill up to 3 if distinct categories had < 3 items
  for (const p of inStockPool) {
    if (picks.length >= 3) break;
    if (usedIds.has(String(p.id))) continue;
    usedIds.add(String(p.id));
    picks.push({
      id: p.id,
      sku: p.sku,
      name: p.name,
      packaging_unit: _sanitizeCrossSellUnit(p),
    });
  }

  // Fallback curated in-stock staples only when local catalogue cache wasn't populated yet
  const curatedFallbacks = [
    { sku: 'RAIS-BOX-8X8', name: 'Pizza Box 8x8 Printed', packaging_unit: '100 NOS' },
    { sku: 'RAIS-SAU-06', name: 'Chilli Flakes & Oregano', packaging_unit: '1 PACKET' },
    { sku: 'RAIS-SAU-PERI', name: 'VKL Peri Peri Powder', packaging_unit: '250G PACKET' },
  ];
  for (const fb of curatedFallbacks) {
    if (picks.length >= 3) break;
    if (!usedSkus.has(fb.sku) && !picks.some((x) => x.name.toUpperCase() === fb.name.toUpperCase())) {
      picks.push(fb);
    }
  }

  return picks.slice(0, 3);
};

export const generateInvoiceCanvas = ({
  invoice,
  customer,
  items = [],
  products = [],
  recentPurchases = null,
  restockSuggestion = null,
  includeRestockSuggestion = true,
  preloadedSuggestionImage = null
}) => {
  const invNumber = invoice?.invoice_number || 'INV-DRAFT';
  const bName = customer?.business_name || invoice?.customer_name || 'Valued Customer';
  const cPerson = customer?.contact_person || invoice?.customer_contact;
  const custName = formatDisplayTitleCase(formatCustomerDisplayName(bName, cPerson));
  const custPhone = cleanDisplayText(customer?.phone || invoice?.customer_phone || '');
  const custAddress = cleanDisplayText(customer?.address || invoice?.customer_address || '');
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

  // Derive 3 diverse IN-STOCK cross-sell items (zero extra DB calls)
  const crossSells = includeRestockSuggestion !== false
    ? deriveThreeCrossSells(
        processedItems,
        products,
        restockSuggestion || invoice?.restock_suggestion,
        bName,
        recentPurchases || customer?.recent_purchases || customer?.customerPricingHistory || invoice?.recent_purchases
      )
    : [];
  const restockStripHeight = crossSells.length > 0 ? 112 : 0;

  // Canvas Sizing
  const invNotes = (invoice?.notes || '').trim();
  const customerBoxExtra = invNotes ? 22 : 0;
  const scale = 2; // 2x for Retina / Mobile High-DPI
  const width = 800;
  const headerHeight = 160;
  const tableHeaderHeight = 36;
  const rowHeight = 36;
  const tableHeight = tableHeaderHeight + (processedItems.length * rowHeight) + 10;
  const totalsHeight = 190;
  const wordsStripHeight = 24;
  const linksHeight = 140;
  const footerHeight = 104;
  const height = headerHeight + 110 + customerBoxExtra + tableHeight + restockStripHeight + totalsHeight + wordsStripHeight + linksHeight + footerHeight;

  const canvas = document.createElement('canvas');
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);

  // Background
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);

  // Outer Border
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 1;
  ctx.strokeRect(1, 1, width - 2, height - 2);

  // 1. Header Banner (Deep Navy #0f172a with Amber/Gold Accent)
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, width, headerHeight);

  // Gold accent bar
  ctx.fillStyle = '#f59e0b';
  ctx.fillRect(0, headerHeight - 4, width, 4);

  // Brand Header Left (Logo Badge + Depot Address Beside Indel Money Bank + Order Desk & Email + Website)
  drawRaisBrandHeaderLeft(ctx, {
    accentColor: '#f59e0b',
    contactLine: 'Order Desk: +91 9347453135 | 9573261696  •  Email: Rais.frozenfoods@gmail.com',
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
  ctx.font = 'bold 12px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.fillText(docBadgeLabel, width - 225, 46);

  ctx.fillStyle = '#f59e0b';
  ctx.font = 'bold 15px monospace';
  ctx.fillText(`#${invNumber}`, width - 225, 68);

  ctx.fillStyle = '#94a3b8';
  ctx.font = '400 11px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.fillText(`Date: ${invoiceDateTimeStr}`, width - 225, 88);

  // Status Badge
  const statusColor = status === 'PAID' ? '#10b981' : (status === 'OVERDUE' ? '#ef4444' : '#3b82f6');
  ctx.fillStyle = statusColor;
  ctx.font = 'bold 11px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.fillText(`STATUS: ${status}`, width - 225, 112);

  // Slanted PAID Stamp in Header when balance is cleared
  const isFullyClearedStamp = isPaid && (closingBalance === null || closingBalance <= 0.01);
  if (isFullyClearedStamp) {
    ctx.save();
    ctx.translate(width - 280, 62);
    ctx.rotate(-0.14);
    ctx.strokeStyle = '#10b981';
    ctx.lineWidth = 2.5;
    ctx.fillStyle = 'rgba(16, 185, 129, 0.14)';
    if (ctx.roundRect) {
      ctx.beginPath();
      ctx.roundRect(-42, -16, 84, 30, 5);
      ctx.fill();
      ctx.stroke();
    } else {
      ctx.fillRect(-42, -16, 84, 30);
      ctx.strokeRect(-42, -16, 84, 30);
    }
    ctx.fillStyle = '#34d399';
    ctx.font = '900 15px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('PAID', 0, 5);
    ctx.restore();
    ctx.textAlign = 'left';
  }

  // 2. Customer Info Section
  let curY = headerHeight + 20;
  const custBoxHeight = 90 + customerBoxExtra;
  ctx.fillStyle = '#f8fafc';
  if (ctx.roundRect) {
    ctx.beginPath();
    ctx.roundRect(30, curY, width - 60, custBoxHeight, 8);
    ctx.fill();
    ctx.strokeStyle = '#e2e8f0';
    ctx.stroke();
  } else {
    ctx.fillRect(30, curY, width - 60, custBoxHeight);
  }

  ctx.fillStyle = '#64748b';
  ctx.font = 'bold 11px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.fillText('BILLED TO (CUSTOMER):', 46, curY + 22);

  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 16px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.fillText(custName, 46, curY + 44);

  ctx.fillStyle = '#475569';
  ctx.font = '400 12px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  let subInfo = [];
  if (custPhone) subInfo.push(`Phone: ${custPhone}`);
  if (custCode) subInfo.push(`Code: ${custCode}`);
  if (custAddress) subInfo.push(custAddress);
  ctx.fillText(subInfo.join('  •  ') || 'Wholesale Registered Outlet', 46, curY + 66);

  if (invNotes) {
    ctx.fillStyle = '#b45309';
    ctx.font = 'bold 12px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    ctx.fillText(`Party / Name: ${invNotes.slice(0, 68)}`, 46, curY + 88);
  }

  // Payment terms (right-aligned neatly inside box border)
  ctx.fillStyle = '#64748b';
  ctx.font = '500 11px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText(`Terms: ${terms}`, width - 46, curY + 44);
  ctx.textAlign = 'left';

  // 3. Line Items Table
  curY += 105 + customerBoxExtra;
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

  // Table Rows
  processedItems.forEach((itm, idx) => {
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
    const name = p?.name || itm.item_description || itm.product_name || `Item ${idx + 1}`;
    let unit = (itm.packaging_unit || p?.packaging_unit || 'PKT').trim();
    if (/BOX|BUCKET|CONTAINER/i.test(name) || (itm.sku && itm.sku.startsWith('RAIS-BOX-')) || (p?.sku && p.sku.startsWith('RAIS-BOX-'))) {
      if (/KG/i.test(unit)) {
        unit = '100 NOS';
      }
    }
    const qty = itm.quantity || 1;
    const rate = parseFloat(itm.unit_price || 0).toFixed(2);
    const lineTot = parseFloat(itm.line_total || (qty * parseFloat(itm.unit_price || 0))).toFixed(2);

    ctx.fillStyle = '#64748b';
    ctx.font = '400 11px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(`${idx + 1}`, 42, curY + 22);

    // Colored rounded initial badge
    const badgePalette = ['#d97706', '#059669', '#dc2626', '#2563eb', '#7c3aed'];
    const badgeCol = badgePalette[idx % badgePalette.length];
    ctx.fillStyle = badgeCol;
    if (ctx.roundRect) {
      ctx.beginPath();
      ctx.roundRect(66, curY + 8, 20, 20, 4);
      ctx.fill();
    } else {
      ctx.fillRect(66, curY + 8, 20, 20);
    }
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 10.5px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText((name.trim()[0] || 'R').toUpperCase(), 76, curY + 22);
    ctx.textAlign = 'left';

    ctx.fillStyle = '#1e293b';
    ctx.font = 'bold 12px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    const descText = name.length > 35 ? name.substring(0, 32) + '...' : name;
    ctx.fillText(descText, 94, curY + 22);

    ctx.fillStyle = '#64748b';
    ctx.font = '400 11px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    ctx.fillText(unit, 425, curY + 22);

    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 12px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(`${qty}`, 535, curY + 22);

    ctx.fillStyle = '#475569';
    ctx.font = '400 11px monospace';
    ctx.fillText(`₹${rate}`, 635, curY + 22);

    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 12px monospace';
    ctx.fillText(`₹${lineTot}`, tableRightX, curY + 22);
    ctx.textAlign = 'left';

    curY += rowHeight;
  });

  // 3b. 3-Card Smart Cross-Sell Strip (Shops like yours also order · మీకు ఉపయోగపడేవి — In-Stock Only)
  if (crossSells.length > 0) {
    curY += 12;
    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 11.5px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    ctx.fillText('🔥 Shops like yours also order  •  మీకు ఉపయోగపడేవి', 30, curY + 13);
    curY += 22;

    const gap = 12;
    const totalW = width - 60; // 740
    const cardW = (totalW - gap * 2) / 3; // ~238.6
    const cardH = 78;
    const cardColors = ['#d97706', '#dc2626', '#059669'];

    crossSells.forEach((cs, i) => {
      const cx = 30 + i * (cardW + gap);
      ctx.fillStyle = '#f8fafc';
      if (ctx.roundRect) {
        ctx.beginPath();
        ctx.roundRect(cx, curY, cardW, cardH, 8);
        ctx.fill();
        ctx.strokeStyle = '#cbd5e1';
        ctx.lineWidth = 1;
        ctx.stroke();
      } else {
        ctx.fillRect(cx, curY, cardW, cardH);
      }

      // Colored initial square badge
      ctx.fillStyle = cardColors[i % cardColors.length];
      if (ctx.roundRect) {
        ctx.beginPath();
        ctx.roundRect(cx + 10, curY + 10, 24, 24, 5);
        ctx.fill();
      } else {
        ctx.fillRect(cx + 10, curY + 10, 24, 24);
      }
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 12px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(((cs.name || 'R').trim()[0] || 'R').toUpperCase(), cx + 22, curY + 26);
      ctx.textAlign = 'left';

      // Product Title
      const title = (cs.name || 'Depot Staple').trim();
      const shortTitle = title.length > 26 ? title.substring(0, 24) + '...' : title;
      ctx.fillStyle = '#0f172a';
      ctx.font = 'bold 11.5px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
      ctx.fillText(shortTitle, cx + 10, curY + 50);

      // Pack unit + In stock pill
      const unitStr = (cs.packaging_unit || 'PACKET').trim();
      ctx.fillStyle = '#047857';
      ctx.font = 'bold 10px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
      ctx.fillText(`${unitStr} • ● In stock`, cx + 10, curY + 67);
    });

    curY += cardH;
  }

  // 4. Financial Summary Card & Settlement Box
  curY += 15;
  const summaryWidth = 320;
  const summaryX = width - 30 - summaryWidth; // 450px
  const summaryRightX = summaryX + summaryWidth - 18; // 752px (18px clean padding inside summary card)
  const summaryBannerRightX = summaryX + summaryWidth - 24; // 746px (12px padding inside dark banner)
  const boxHeight = 172;

  // Left Side: Payment Settlement Receipt OR UPI Payment Box
  const upiWidth = width - 60 - summaryWidth - 20; // 400px
  const leftBoxX = 30;
  const leftBoxRightX = leftBoxX + upiWidth - 18; // 412px (18px clean right padding)
  const leftBoxTextX = leftBoxX + 18; // 48px (18px clean left padding)

  // Derive Ledger & Settlement Waterfall figures (Option 1 — computed cleanly by summarizeInvoiceSettlement)
  const totalObligation = totalAmount + priorBalance;

  // Right Box: Financial Summary Card (Option 1 Unified Waterfall)
  ctx.fillStyle = '#f8fafc';
  if (ctx.roundRect) {
    ctx.beginPath();
    ctx.roundRect(summaryX, curY, summaryWidth, boxHeight, 8);
    ctx.fill();
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 1;
    ctx.stroke();
  } else {
    ctx.fillRect(summaryX, curY, summaryWidth, boxHeight);
  }

  let sY = curY + 20;
  ctx.fillStyle = '#64748b';
  ctx.font = '500 11px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('Subtotal:', summaryX + 18, sY);
  ctx.fillStyle = '#1e293b';
  ctx.font = 'bold 11.5px monospace';
  ctx.textAlign = 'right';
  ctx.fillText(`₹${subtotal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`, summaryRightX, sY);
  ctx.textAlign = 'left';

  if (discountAmount > 0) {
    sY += 15;
    ctx.fillStyle = '#16a34a';
    ctx.font = '500 10.5px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    ctx.fillText('Discount:', summaryX + 18, sY);
    ctx.font = 'bold 11px monospace';
    ctx.textAlign = 'right';
    ctx.fillText(`-₹${discountAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`, summaryRightX, sY);
    ctx.textAlign = 'left';
  }

  // Grand Total Banner inside summary
  const bannerY = discountAmount > 0 ? sY + 8 : curY + 34;
  const bannerH = 28;
  ctx.fillStyle = '#0f172a';
  if (ctx.roundRect) {
    ctx.beginPath();
    ctx.roundRect(summaryX + 12, bannerY, summaryWidth - 24, bannerH, 6);
    ctx.fill();
  } else {
    ctx.fillRect(summaryX + 12, bannerY, summaryWidth - 24, bannerH);
  }

  ctx.fillStyle = '#f59e0b';
  ctx.font = 'bold 11.5px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('INVOICE TOTAL:', summaryX + 22, bannerY + 18);

  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 13.5px monospace';
  ctx.textAlign = 'right';
  ctx.fillText(`₹${totalAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`, summaryBannerRightX, bannerY + 18);
  ctx.textAlign = 'left';

  if (isSettled) {
    if (priorBalance > 0.01) {
      // ─── OPTION 1: UNIFIED ACCOUNT WATERFALL ───
      // Line 1: Prior Past Due Balance
      sY = bannerY + bannerH + 16;
      ctx.fillStyle = '#92400e';
      ctx.font = '600 10.5px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText('Prior Past Due Balance:', summaryX + 18, sY);
      ctx.font = 'bold 11px monospace';
      ctx.textAlign = 'right';
      ctx.fillText(`+₹${priorBalance.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`, summaryRightX, sY);
      ctx.textAlign = 'left';

      // Line 2: Total Account Obligation
      sY += 18;
      ctx.fillStyle = '#334155';
      ctx.font = '600 10.5px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
      ctx.fillText('Total Account Obligation:', summaryX + 18, sY);
      ctx.font = 'bold 11.5px monospace';
      ctx.fillStyle = '#0f172a';
      ctx.textAlign = 'right';
      ctx.fillText(`₹${totalObligation.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`, summaryRightX, sY);
      ctx.textAlign = 'left';

      // Line 3: Total Payment Received
      sY += 18;
      ctx.fillStyle = '#15803d';
      ctx.font = '600 10.5px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
      ctx.fillText('Total Payment Received:', summaryX + 18, sY);
      ctx.font = 'bold 11.5px monospace';
      ctx.textAlign = 'right';
      ctx.fillText(`-₹${receivedAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`, summaryRightX, sY);
      ctx.textAlign = 'left';

      // Line Separator
      sY += 10;
      ctx.strokeStyle = '#e2e8f0';
      ctx.beginPath();
      ctx.moveTo(summaryX + 14, sY);
      ctx.lineTo(summaryRightX, sY);
      ctx.stroke();

      // Line 4: TOTAL BALANCE DUE (matches bottom status pill baseline!)
      sY = curY + 150;
      const isDueCleared = closingBalance !== null && closingBalance <= 0.01;
      ctx.fillStyle = isDueCleared ? '#15803d' : '#dc2626';
      ctx.font = 'bold 11.5px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
      ctx.fillText('TOTAL BALANCE DUE:', summaryX + 18, sY);
      ctx.font = isDueCleared ? 'bold 11.5px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif' : 'bold 12.5px monospace';
      ctx.textAlign = 'right';
      ctx.fillText(
        isDueCleared ? '₹0.00 (Cleared)' : `₹${closingBalance.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`,
        summaryRightX,
        sY
      );
      ctx.textAlign = 'left';
    } else {
      // Settled with NO prior dues (Clean & direct)
      sY = bannerY + bannerH + 20;
      ctx.fillStyle = '#15803d';
      ctx.font = '600 11px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText('Total Payment Received:', summaryX + 18, sY);
      ctx.font = 'bold 12px monospace';
      ctx.textAlign = 'right';
      ctx.fillText(`-₹${receivedAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`, summaryRightX, sY);
      ctx.textAlign = 'left';

      // Line Separator
      sY += 20;
      ctx.strokeStyle = '#e2e8f0';
      ctx.beginPath();
      ctx.moveTo(summaryX + 14, sY);
      ctx.lineTo(summaryRightX, sY);
      ctx.stroke();

      sY = curY + 150;
      const isDueCleared = closingBalance === null || closingBalance <= 0.01;
      ctx.fillStyle = isDueCleared ? '#15803d' : '#dc2626';
      ctx.font = 'bold 11.5px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
      ctx.fillText('TOTAL BALANCE DUE:', summaryX + 18, sY);
      ctx.font = isDueCleared ? 'bold 11.5px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif' : 'bold 12.5px monospace';
      ctx.textAlign = 'right';
      ctx.fillText(
        isDueCleared ? '₹0.00 (Cleared)' : `₹${closingBalance.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`,
        summaryRightX,
        sY
      );
      ctx.textAlign = 'left';
    }
  } else {
    // ─── UNSETTLED / DUE BILL SUMMARY ───
    const effectiveDue = (overallDue !== null && overallDue !== undefined) ? overallDue : outstandingAmount;
    sY = bannerY + bannerH + 16;
    if (priorBalance > 0.01) {
      ctx.fillStyle = '#92400e';
      ctx.font = '600 10.5px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText('Prior Past Due Balance:', summaryX + 18, sY);
      ctx.font = 'bold 11px monospace';
      ctx.textAlign = 'right';
      ctx.fillText(`+₹${priorBalance.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`, summaryRightX, sY);
      ctx.textAlign = 'left';

      sY += 18;
      ctx.fillStyle = '#475569';
      ctx.font = '500 10.5px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
      ctx.fillText('This Bill Balance Due:', summaryX + 18, sY);
      ctx.font = 'bold 11px monospace';
      ctx.textAlign = 'right';
      ctx.fillText(`₹${outstandingAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`, summaryRightX, sY);
      ctx.textAlign = 'left';
    } else {
      ctx.fillStyle = '#475569';
      ctx.font = '500 11px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
      ctx.fillText('This Bill Balance Due:', summaryX + 18, sY);
      ctx.font = 'bold 11.5px monospace';
      ctx.textAlign = 'right';
      ctx.fillText(`₹${outstandingAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`, summaryRightX, sY);
      ctx.textAlign = 'left';
    }

    // Line Separator
    sY += 16;
    ctx.strokeStyle = '#e2e8f0';
    ctx.beginPath();
    ctx.moveTo(summaryX + 14, sY);
    ctx.lineTo(summaryRightX, sY);
    ctx.stroke();

    sY = curY + 150;
    ctx.fillStyle = effectiveDue > 0.01 ? '#dc2626' : '#15803d';
    ctx.font = 'bold 11.5px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    ctx.fillText('TOTAL BALANCE DUE:', summaryX + 18, sY);
    ctx.font = 'bold 12.5px monospace';
    ctx.textAlign = 'right';
    ctx.fillText(`₹${effectiveDue.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`, summaryRightX, sY);
    ctx.textAlign = 'left';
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

    // Top Header Badge Title
    ctx.fillStyle = '#15803d';
    ctx.font = 'bold 11px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    ctx.fillText('✓ PAYMENT RECEIVED & VERIFIED', leftBoxTextX, curY + 22);

    // Mode Pill on Right of Header (Centered text, aligned to 18px inner padding)
    const modeBadgeText = (paymentMethod || 'UPI').toUpperCase();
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

    const isCleared = (closingBalance !== null && closingBalance <= 0.01) || (isPaid && (closingBalance === null || closingBalance <= 0.01));

    if (isCleared) {
      // Cash / Cleared Receipt: confirm paid amount clearly without looking like an active UPI demand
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
    } else {
      // Partial / Remaining Due: show active UPI details to clear remaining balance
      let lY = curY + 54;
      ctx.fillStyle = '#0f172a';
      ctx.font = 'bold 14px monospace';
      ctx.fillText('9347453135@ybl', leftBoxTextX, lY);

      lY = curY + 76;
      ctx.fillStyle = '#334155';
      ctx.font = '600 11px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
      ctx.fillText('Payee: RAIS AGENCIES (Rayachoty Depot)', leftBoxTextX, lY);

      lY = curY + 96;
      ctx.fillStyle = '#059669';
      ctx.font = '500 10.5px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
      ctx.fillText('GPay • PhonePe • Paytm • BHIM | Instant Receipt Credit', leftBoxTextX, lY);
    }

    // Row 4: Account Status Pill (Bottom)
    const pillY = curY + 124;
    const pillH = 34;
    const pillX = leftBoxX + 14;
    const pillW = upiWidth - 28;

    ctx.fillStyle = isCleared ? '#dcfce7' : '#fef3c7';
    if (ctx.roundRect) {
      ctx.beginPath();
      ctx.roundRect(pillX, pillY, pillW, pillH, 6);
      ctx.fill();
      ctx.strokeStyle = isCleared ? '#86efac' : '#fde68a';
      ctx.lineWidth = 1;
      ctx.stroke();
    } else {
      ctx.fillRect(pillX, pillY, pillW, pillH);
    }

    if (isCleared) {
      ctx.fillStyle = '#15803d';
      ctx.font = 'bold 11px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
      ctx.textAlign = 'center';
      const clearedMsg = advanceCredit > 0.01
        ? `✓ ALL DUES CLEARED (Advance Credit: ₹${advanceCredit.toLocaleString('en-IN', { minimumFractionDigits: 2 })})`
        : '✓ ALL DUES FULLY CLEARED (Current Balance: ₹0.00)';
      ctx.fillText(clearedMsg, pillX + pillW / 2, pillY + 21);
      ctx.textAlign = 'left';
    } else {
      ctx.fillStyle = '#92400e';
      ctx.font = 'bold 10.5px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText('Remaining Due for Next Settlement:', pillX + 12, pillY + 21);

      ctx.fillStyle = '#92400e';
      ctx.font = 'bold 12.5px monospace';
      ctx.textAlign = 'right';
      ctx.fillText(`₹${(closingBalance || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`, pillX + pillW - 12, pillY + 21);
      ctx.textAlign = 'left';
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
    ctx.font = 'bold 11.5px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    ctx.fillText('💳 OFFICIAL UPI SETTLEMENT', leftBoxTextX, curY + 22);

    // Subtle header divider
    ctx.strokeStyle = '#bbf7d0';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(leftBoxX + 14, curY + 34);
    ctx.lineTo(leftBoxRightX, curY + 34);
    ctx.stroke();

    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 16px monospace';
    ctx.fillText('9347453135@ybl', leftBoxTextX, curY + 58);

    ctx.fillStyle = '#334155';
    ctx.font = '500 11px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    ctx.fillText('Payee: RAIS AGENCIES', leftBoxTextX, curY + 78);
    ctx.fillText('GPay / PhonePe / Paytm: 9347453135', leftBoxTextX, curY + 96);

    // Bottom Collection Pill
    const pillY = curY + 124;
    const pillH = 34;
    const pillX = leftBoxX + 14;
    const pillW = upiWidth - 28;
    const effectiveDue = (overallDue !== null && overallDue !== undefined) ? overallDue : outstandingAmount;

    ctx.fillStyle = '#fef3c7';
    if (ctx.roundRect) {
      ctx.beginPath();
      ctx.roundRect(pillX, pillY, pillW, pillH, 6);
      ctx.fill();
      ctx.strokeStyle = '#fde68a';
      ctx.lineWidth = 1;
      ctx.stroke();
    } else {
      ctx.fillRect(pillX, pillY, pillW, pillH);
    }

    ctx.fillStyle = '#92400e';
    ctx.font = 'bold 10.5px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    ctx.fillText('Driver Collection / Total Due:', pillX + 12, pillY + 21);

    ctx.fillStyle = '#92400e';
    ctx.font = 'bold 13px monospace';
    ctx.textAlign = 'right';
    ctx.fillText(`₹${effectiveDue.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`, pillX + pillW - 12, pillY + 21);
    ctx.textAlign = 'left';
  }

  // 4a. Amount in Words Line
  curY += boxHeight + 6;
  ctx.fillStyle = '#475569';
  ctx.font = '600 10.5px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.fillText(`Amount in words: ${numberToIndianWords(totalAmount)}`, 32, curY + 11);

  // 4b. Dark Navy Quick Links Banner + Single 1 QR • ALL-IN-1 Hub
  curY += 22;
  const qrPayload = CATALOGUE_QR_URL;

  const linksBannerH = drawQuickLinksAndQrBanner(ctx, {
    curY,
    width,
    skuLabel: getDynamicSkuLabel(products),
    qrData: qrPayload,
    qrLabel: '1 QR • ALL-IN-1',
    qrLabelColor: '#047857',
  });

  curY += linksBannerH + 12;

  // 5. Warm Thank You Strip + Cold-Chain Depot Footer
  drawThankYouFooter(ctx, {
    curY,
    width,
    footerHeight,
    generatedLine: `Generated electronically on ${invoiceDateTimeStr}. Computer generated bill — no physical signature required.`,
  });

  return canvas;
};

export const generateInvoiceBlob = async (data) => {
  let preloadedImg = null;
  try {
    const processedItems = (data?.items && data.items.length > 0) ? data.items : [];
    const suggestion = data?.includeRestockSuggestion !== false
      ? deriveRestockSuggestion(
          processedItems, 
          data?.products || [], 
          data?.restockSuggestion || data?.invoice?.restock_suggestion,
          data?.customer?.business_name || '',
          data?.recentPurchases || data?.customer?.recent_purchases || data?.customerPricingHistory || data?.invoice?.recent_purchases
        )
      : null;
    if (suggestion) {
      const imgUrl = suggestion.image_url || getProductImageUrl(suggestion);
      preloadedImg = await preloadImage(imgUrl, 4000);
    }
  } catch (err) {
    console.warn('Suggestion image preload failed gracefully:', err);
  }

  const canvas = generateInvoiceCanvas({
    ...data,
    preloadedSuggestionImage: preloadedImg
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
