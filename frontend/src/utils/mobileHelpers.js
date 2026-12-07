/**
 * Mobile Safe Helper Utilities for RAIS Agencies
 * Resilient to Capacitor WebView limitations, missing permissions, and popup blockers.
 */

/**
 * Universal safe copy to clipboard.
 * Works across desktop browsers, mobile WebViews, and restricted environments.
 * Returns true if copied successfully, false otherwise (never throws).
 */
export const copyToClipboard = async (text) => {
  if (text === null || text === undefined) return false;
  const content = typeof text === 'object' ? JSON.stringify(text, null, 2) : String(text);

  // 1. Try modern async Clipboard API if available
  try {
    if (navigator?.clipboard?.writeText) {
      await navigator.clipboard.writeText(content);
      return true;
    }
  } catch (err) {
    console.warn('Clipboard writeText failed or permission denied, using textarea fallback:', err);
  }

  // 2. Legacy fallback using invisible textarea + execCommand
  try {
    const textArea = document.createElement('textarea');
    textArea.value = content;
    textArea.style.position = 'fixed';
    textArea.style.top = '0';
    textArea.style.left = '-9999px';
    textArea.style.opacity = '0';
    textArea.setAttribute('readonly', '');
    document.body.appendChild(textArea);
    textArea.focus();
    textArea.select();
    const successful = document.execCommand('copy');
    document.body.removeChild(textArea);
    return Boolean(successful);
  } catch (fallbackErr) {
    console.warn('Fallback clipboard copy failed:', fallbackErr);
    return false;
  }
};

/**
 * Universal safe WhatsApp launcher.
 * Handles phone formatting (+91), URI encoding, and WebView popups.
 */
export const openWhatsApp = (phone, text) => {
  try {
    const rawText = text || '';
    const encoded = encodeURIComponent(rawText);
    const cleanPhone = (phone || '').toString().replace(/[^0-9]/g, '');

    // Prevent self-targeting: Never send customer-bound messages to RAIS Agencies' own numbers
    const isCompanyPhone = cleanPhone.endsWith('9347453135') || cleanPhone.endsWith('9573261696');

    let url = `https://api.whatsapp.com/send?text=${encoded}`;
    if (cleanPhone.length >= 10 && !isCompanyPhone) {
      // If 10 digits (standard Indian mobile), prepend 91
      const formattedPhone = cleanPhone.length === 10 ? `91${cleanPhone}` : cleanPhone;
      url = `https://api.whatsapp.com/send?phone=${formattedPhone}&text=${encoded}`;
    }

    // Try window.open first
    const win = window.open(url, '_blank');
    if (!win || win.closed || typeof win.closed === 'undefined') {
      // If popup was blocked or WebView ignores window.open, navigate directly
      window.location.href = url;
    }
  } catch (err) {
    console.error('Error opening WhatsApp:', err);
  }
};

/**
 * Detects if running inside a native Capacitor Android/iOS shell.
 */
export const isNativeCapacitor = () => {
  if (typeof window === 'undefined') return false;
  return Boolean(
    window.Capacitor?.isNativePlatform?.() ||
    window.location.protocol === 'capacitor:'
  );
};

/**
 * Safely opens an external or print URL across desktop browsers and Android WebView.
 */
export const openExternalUrl = (url) => {
  if (!url) return;
  try {
    const target = isNativeCapacitor() ? '_system' : '_blank';
    const win = window.open(url, target, 'noopener,noreferrer');
    if (!win || win.closed || typeof win.closed === 'undefined') {
      window.location.href = url;
    }
  } catch (err) {
    console.warn('openExternalUrl failed, using location.href:', err);
    window.location.href = url;
  }
};

/**
 * Safely downloads a generated Blob or falls back to Android Share Sheet in Capacitor WebView
 * (since Android DownloadManager in MainActivity rejects blob: URIs).
 */
export const saveOrShareBlob = async (blob, filename, mimeType = 'application/octet-stream', shareTitle = 'RAIS Document') => {
  if (!blob) return false;
  if (isNativeCapacitor()) {
    try {
      if (typeof navigator !== 'undefined' && navigator.canShare && typeof File !== 'undefined') {
        const file = new File([blob], filename, { type: mimeType || blob.type });
        if (navigator.canShare({ files: [file] })) {
          await navigator.share({ title: shareTitle || filename, files: [file] });
          return true;
        }
      }
    } catch (shareErr) {
      if (shareErr?.name === 'AbortError') return false;
      console.warn('Capacitor blob share fallback failed:', shareErr);
    }
    return false;
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  return true;
};
