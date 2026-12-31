// Shared helpers for customer-facing combo display (no individual rates leaked)
// and admin-only proportional price splitting + profit summary.

export const formatCleanQty = (val) => {
  const num = parseFloat(val);
  if (!Number.isFinite(num)) return String(val ?? '0');
  return Number.isInteger(num) ? String(num) : String(parseFloat(num.toFixed(2)));
};

/**
 * Group line items sharing combo_group_id into a single customer-facing combo row.
 * Normal items stay untouched. Member rows strictly omit prices/rates/discounts.
 */
export const groupInvoiceItemsForDisplay = (items = [], products = []) => {
  const entries = [];
  const buckets = new Map();

  (items || []).forEach((itm) => {
    const gid = String(itm?.combo_group_id || '').trim();
    if (!gid) {
      entries.push({ kind: 'item', item: itm });
      return;
    }

    if (!buckets.has(gid)) {
      const bucket = {
        kind: 'combo',
        combo_group_id: gid,
        combo_label: String(itm?.combo_label || '').trim() || 'Combo Offer',
        combo_qty: parseFloat(itm?.combo_qty || 1) > 0 ? parseFloat(itm.combo_qty) : 1,
        total: 0,
        members: [],
      };
      buckets.set(gid, bucket);
      entries.push(bucket);
    }

    const bucket = buckets.get(gid);
    const prod = (products || []).find((p) => p?.id === itm?.product_id);
    const desc = prod?.name || itm?.item_description || itm?.product_name || 'Item';
    let pkg = String(itm?.packaging_unit || prod?.packaging_unit || 'PKT').trim();
    if (/BOX|BUCKET|CONTAINER/i.test(desc) && /KG/i.test(pkg)) {
      pkg = '100 NOS';
    }
    const qty = parseFloat(itm?.quantity || 1);
    const rawLineTot = parseFloat(
      itm?.line_total !== undefined && itm?.line_total !== null
        ? itm.line_total
        : qty * parseFloat(itm?.unit_price || 0) * (1 - parseFloat(itm?.discount_rate || 0) / 100)
    );
    bucket.total = Math.round((bucket.total + (Number.isFinite(rawLineTot) ? rawLineTot : 0)) * 100) / 100;
    bucket.members.push({
      desc,
      qty: formatCleanQty(qty),
      pkg,
    });
  });

  entries.forEach((entry) => {
    if (entry.kind === 'combo') {
      const cQty = entry.combo_qty > 0 ? entry.combo_qty : 1;
      entry.combo_qty_display = formatCleanQty(cQty);
      entry.unit_rate = Math.round((entry.total / cQty) * 100) / 100;
    }
  });

  return entries;
};

/**
 * Proportionally split a single combo total across selected non-return line items
 * so internal stock deductions, landed costs, and profit margins stay exact.
 */
export const allocateComboPrice = (items, selectedIndices, pricePerCombo, comboQty = 1, products = []) => {
  const safeQty = parseFloat(comboQty) > 0 ? parseFloat(comboQty) : 1;
  const safePrice = parseFloat(pricePerCombo) > 0 ? parseFloat(pricePerCombo) : 0;
  const targetTotal = Math.round(safeQty * safePrice * 100) / 100;
  if (!selectedIndices.length || targetTotal <= 0) {
    return { nextItems: items, actualTotal: 0, targetTotal, diff: 0 };
  }

  // Weight by regular catalogue value (or current line value) for fair margin allocation
  const weights = selectedIndices.map((idx) => {
    const itm = items[idx];
    const prod = (products || []).find((p) => p?.id === itm?.product_id);
    const q = Math.max(0.01, parseFloat(itm?.quantity || 1));
    const refRate = parseFloat(itm?.unit_price || 0) > 0
      ? parseFloat(itm.unit_price)
      : parseFloat(prod?.base_price || 0);
    return Math.max(0, q * refRate);
  });
  const totalWeight = weights.reduce((a, b) => a + b, 0);

  const unitPrices = selectedIndices.map((idx, pos) => {
    const itm = items[idx];
    const q = Math.max(0.01, parseFloat(itm?.quantity || 1));
    const share = totalWeight > 0
      ? targetTotal * (weights[pos] / totalWeight)
      : targetTotal / selectedIndices.length;
    return Math.max(0.01, Math.round((share / q) * 100) / 100);
  });

  // Absorb rounding residual on a qty === 1 line first (exact ₹0.00 diff), else smallest qty line
  const computeActual = (prices) => {
    let sum = 0;
    selectedIndices.forEach((idx, pos) => {
      const q = parseFloat(items[idx]?.quantity || 1);
      sum += Math.round(q * prices[pos] * 100) / 100;
    });
    return Math.round(sum * 100) / 100;
  };

  let residual = Math.round((targetTotal - computeActual(unitPrices)) * 100) / 100;
  if (Math.abs(residual) >= 0.01) {
    let adjustPos = selectedIndices.findIndex((idx) => Math.abs(parseFloat(items[idx]?.quantity || 0) - 1) < 0.0001);
    if (adjustPos === -1) {
      let minQty = Infinity;
      selectedIndices.forEach((idx, pos) => {
        const q = parseFloat(items[idx]?.quantity || 1);
        if (q > 0 && q < minQty) {
          minQty = q;
          adjustPos = pos;
        }
      });
    }
    if (adjustPos >= 0) {
      const q = Math.max(0.01, parseFloat(items[adjustIndicesSafe(selectedIndices, adjustPos)]?.quantity || 1));
      const candidate = Math.round((unitPrices[adjustPos] + residual / q) * 100) / 100;
      if (candidate >= 0.01) {
        unitPrices[adjustPos] = candidate;
      }
    }
  }

  const actualTotal = computeActual(unitPrices);
  const priceByIdx = new Map();
  selectedIndices.forEach((idx, pos) => priceByIdx.set(idx, unitPrices[pos]));

  return {
    priceByIdx,
    actualTotal,
    targetTotal,
    diff: Math.round((actualTotal - targetTotal) * 100) / 100,
  };
};

const adjustIndicesSafe = (arr, pos) => arr[pos];

/**
 * Compute admin-only cost, profit, and margin summary for a combo group or selection.
 */
export const summarizeComboStats = (items, indices, overrideTotal = null, products = []) => {
  let totalCost = 0;
  let totalRevenue = 0;
  let regularSum = 0;
  let hasMissingCost = false;

  indices.forEach((idx) => {
    const itm = items[idx];
    if (!itm) return;
    const prod = (products || []).find((p) => p?.id === itm?.product_id);
    const qty = parseFloat(itm?.quantity || 0);
    const unitPrice = parseFloat(itm?.unit_price || 0);
    const basePrice = parseFloat(prod?.base_price || unitPrice || 0);
    const cost = parseFloat(itm?.purchase_cost || prod?.landed_cost || prod?.purchase_cost || 0);
    totalRevenue += qty * unitPrice * (1 - parseFloat(itm?.discount_rate || 0) / 100);
    regularSum += qty * basePrice;
    if (cost > 0) {
      totalCost += qty * cost;
    } else if (itm?.product_id && qty > 0) {
      hasMissingCost = true;
    }
  });

  const revenue = overrideTotal !== null && overrideTotal > 0 ? overrideTotal : totalRevenue;
  const profit = Math.round((revenue - totalCost) * 100) / 100;
  const marginPct = revenue > 0 && !hasMissingCost ? (profit / revenue) * 100 : null;

  return {
    regularSum: Math.round(regularSum * 100) / 100,
    totalRevenue: Math.round(revenue * 100) / 100,
    totalCost: Math.round(totalCost * 100) / 100,
    profit,
    marginPct,
    hasMissingCost,
  };
};
