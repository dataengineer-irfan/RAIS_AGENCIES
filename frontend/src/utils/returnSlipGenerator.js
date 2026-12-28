import { openWhatsApp, isNativeCapacitor } from './mobileHelpers';

const formatINR = (v) =>
  `₹${Number(v || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * Renders a branded RAIS AGENCIES Credit Note / Customer Return Slip PNG.
 */
export const generateReturnSlipFile = async (ret, customerPhone = '') => {
  const canvas = document.createElement('canvas');
  const W = 900;
  const H = 620;
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');

  // Background
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, H);

  // Top Navy Header
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, W, 128);

  ctx.fillStyle = '#f59e0b';
  ctx.font = 'bold 28px system-ui, -apple-system, sans-serif';
  ctx.fillText('RAIS AGENCIES', 36, 48);

  ctx.fillStyle = '#cbd5e1';
  ctx.font = '14px system-ui, -apple-system, sans-serif';
  ctx.fillText('FROZEN FOODS & RESTAURANT PACKAGING SOLUTIONS • RAYACHOTY', 36, 74);
  ctx.fillText('Order Desk: +91 93474 53135 • 95732 61696', 36, 98);

  // Badge on right
  ctx.fillStyle = '#1e293b';
  ctx.fillRect(W - 290, 22, 254, 84);
  ctx.strokeStyle = '#f59e0b';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(W - 290, 22, 254, 84);

  ctx.fillStyle = '#f59e0b';
  ctx.font = 'bold 13px system-ui, sans-serif';
  ctx.fillText('CREDIT NOTE / RETURN SLIP', W - 272, 48);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 18px monospace';
  ctx.fillText(`#${ret.return_number}`, W - 272, 74);
  ctx.fillStyle = '#94a3b8';
  ctx.font = '13px system-ui, sans-serif';
  ctx.fillText(`Date: ${ret.return_date || ''}`, W - 272, 95);

  // Customer Box
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(36, 152, W - 72, 76);
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 1;
  ctx.strokeRect(36, 152, W - 72, 76);

  ctx.fillStyle = '#64748b';
  ctx.font = 'bold 12px system-ui, sans-serif';
  ctx.fillText('CUSTOMER / OUTLET', 54, 178);
  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 20px system-ui, sans-serif';
  ctx.fillText(ret.customer_name || 'Customer', 54, 206);

  if (ret.invoice_number) {
    ctx.fillStyle = '#475569';
    ctx.font = 'bold 13px system-ui, sans-serif';
    ctx.fillText(`Against Bill: #${ret.invoice_number}`, W - 270, 198);
  }

  // Table Header
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(36, 252, W - 72, 40);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 13px system-ui, sans-serif';
  ctx.fillText('RETURNED ITEM', 54, 277);
  ctx.fillText('QTY', 500, 277);
  ctx.fillText('RATE', 610, 277);
  ctx.fillText('CREDIT AMOUNT', 730, 277);

  // Item Row
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(36, 292, W - 72, 64);
  ctx.strokeStyle = '#e2e8f0';
  ctx.strokeRect(36, 292, W - 72, 64);

  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 16px system-ui, sans-serif';
  ctx.fillText(String(ret.item_description || '').slice(0, 42), 54, 330);
  ctx.font = '16px monospace';
  ctx.fillText(String(Number(ret.qty || 0)), 500, 330);
  ctx.fillText(formatINR(ret.unit_price), 610, 330);
  ctx.fillStyle = '#059669';
  ctx.font = 'bold 18px monospace';
  ctx.fillText(formatINR(ret.total_amount), 730, 330);

  // Condition & Settlement Strip
  const condLabel = ret.condition === 'GOOD' ? 'Good (Restocked)' : 'Damaged / Thawed';
  const settLabel =
    ret.settlement === 'CREDIT_ADJUST'
      ? 'Adjusted in Account Due (Credit Note)'
      : ret.settlement === 'REFUND_CASH'
      ? 'Cash Refunded'
      : 'UPI Refunded';

  ctx.fillStyle = '#ecfdf5';
  ctx.fillRect(36, 380, W - 72, 88);
  ctx.strokeStyle = '#a7f3d0';
  ctx.strokeRect(36, 380, W - 72, 88);

  ctx.fillStyle = '#065f46';
  ctx.font = 'bold 14px system-ui, sans-serif';
  ctx.fillText(`Condition: ${condLabel}`, 54, 412);
  ctx.fillText(`Settlement: ${settLabel}`, 54, 442);

  ctx.fillStyle = '#047857';
  ctx.font = 'bold 22px monospace';
  ctx.fillText(`CREDIT: ${formatINR(ret.total_amount)}`, W - 290, 430);

  if (ret.notes) {
    ctx.fillStyle = '#475569';
    ctx.font = '13px system-ui, sans-serif';
    ctx.fillText(`Note: ${String(ret.notes).slice(0, 85)}`, 36, 504);
  }

  // Footer
  ctx.fillStyle = '#64748b';
  ctx.font = '13px system-ui, sans-serif';
  ctx.fillText('Thank you for your business! — RAIS AGENCIES, Rayachoty', 36, 578);

  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  const file = new File([blob], `${ret.return_number}.png`, { type: 'image/png' });
  return { file, blob, customerPhone, settLabel };
};

export const shareCustomerReturnSlip = async (ret, customerPhone = '') => {
  const { file, blob, settLabel } = await generateReturnSlipFile(ret, customerPhone);

  const text = [
    `*CREDIT NOTE / RETURN SLIP — RAIS AGENCIES*`,
    `🧾 *Return #:* ${ret.return_number}`,
    `📅 *Date:* ${ret.return_date}`,
    `🏪 *Customer:* ${ret.customer_name || 'Customer'}`,
    ret.invoice_number ? `📄 *Against Bill:* ${ret.invoice_number}` : null,
    `📦 *Item:* ${ret.item_description} × ${Number(ret.qty)} @ ₹${Number(ret.unit_price).toFixed(2)}`,
    `✅ *Credit / Return Value:* ₹${Number(ret.total_amount).toFixed(2)}`,
    `💳 *Settlement:* ${settLabel}`,
    `🙏 Thank you!`,
  ]
    .filter(Boolean)
    .join('\n');

  if (!isNativeCapacitor() && navigator.share && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: `Credit Note ${ret.return_number}`, text });
      return;
    } catch (_) {
      // Fall back to download + WhatsApp text
    }
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${ret.return_number}.png`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);

  openWhatsApp(customerPhone || '', text);
};
