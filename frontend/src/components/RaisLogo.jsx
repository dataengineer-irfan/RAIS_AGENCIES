import React, { useState } from 'react';

/**
 * Resilient brand logo component for RAIS Agencies.
 * Attempts to load the brand image asset (/rais_logo.png), and seamlessly
 * falls back to an elegant vector emblem (Golden Crest with Snowflake) if
 * the asset fails to load, is missing, or running in an offline Android WebView.
 */
export const RaisLogo = ({ 
  className = "w-full h-full", 
  alt = "RAIS Agencies",
  showMonogramFallback = true 
}) => {
  const [hasError, setHasError] = useState(false);

  if (hasError && showMonogramFallback) {
    return (
      <svg
        viewBox="0 0 100 100"
        className={`${className} select-none`}
        role="img"
        aria-label={alt}
      >
        <circle cx="50" cy="50" r="46" fill="#0b1222" stroke="#d4a238" strokeWidth="3.5" />
        <path d="M35 30 L39 18 L46 25 L50 15 L54 25 L61 18 L65 30 Z" fill="#e5b84b" />
        <text x="50" y="61" textAnchor="middle" fill="#e5b84b" fontFamily="Georgia, serif" fontWeight="bold" fontSize="36">R</text>
        <text x="50" y="81" textAnchor="middle" fill="#e5b84b" fontFamily="Georgia, serif" fontWeight="bold" fontSize="15" letterSpacing="1.5">RAIS</text>
      </svg>
    );
  }

  return (
    <img
      src="/rais_logo.png"
      alt={alt}
      onError={() => setHasError(true)}
      className={`${className} rounded-full object-contain transition-opacity duration-200`}
      loading="eager"
    />
  );
};
