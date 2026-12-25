import React from 'react';
import { Inbox } from 'lucide-react';

/**
 * Fixed-height skeleton rows for data tables to prevent layout shift while loading.
 */
export const SkeletonTableRows = ({ rows = 6, cols = 6 }) => (
  <>
    {Array.from({ length: rows }).map((_, rIdx) => (
      <tr key={rIdx} className="border-b border-slate-800/40">
        {Array.from({ length: cols }).map((__, cIdx) => (
          <td key={cIdx} className="px-4 py-3.5">
            <div
              className={`h-4 rounded-md bg-slate-700/35 animate-pulse ${
                cIdx === 0 ? 'w-24' : cIdx === cols - 1 ? 'w-16 ml-auto' : 'w-full max-w-[140px]'
              }`}
            />
          </td>
        ))}
      </tr>
    ))}
  </>
);

/**
 * Fixed-height skeleton cards for grid/list views (Customers, Catalogue, Vendors).
 */
export const SkeletonCardGrid = ({ count = 6, cardHeight = 'h-36', colsClass = 'grid-cols-1 md:grid-cols-2 lg:grid-cols-3' }) => (
  <div className={`grid ${colsClass} gap-3`}>
    {Array.from({ length: count }).map((_, idx) => (
      <div
        key={idx}
        className={`${cardHeight} rounded-2xl border border-slate-800/60 bg-slate-900/40 p-4 flex flex-col justify-between animate-pulse`}
      >
        <div className="space-y-2">
          <div className="h-4 w-2/3 rounded bg-slate-700/40" />
          <div className="h-3 w-1/2 rounded bg-slate-700/30" />
        </div>
        <div className="flex items-center justify-between pt-2">
          <div className="h-5 w-20 rounded-full bg-slate-700/35" />
          <div className="h-5 w-16 rounded bg-slate-700/35" />
        </div>
      </div>
    ))}
  </div>
);

/**
 * Consistent empty state for lists, tables, and filtered search results.
 */
export const EmptyState = ({
  icon: Icon = Inbox,
  title = 'Nothing here yet',
  subtitle = 'Try adjusting your search or filters.',
  actionLabel = null,
  onAction = null,
  className = '',
}) => (
  <div className={`flex flex-col items-center justify-center text-center py-12 px-4 min-h-[200px] ${className}`}>
    <div className="w-12 h-12 rounded-2xl bg-slate-800/70 border border-slate-700/60 flex items-center justify-center mb-3 text-slate-400">
      <Icon className="w-6 h-6" />
    </div>
    <p className="text-sm font-bold text-slate-200">{title}</p>
    {subtitle && <p className="text-xs text-slate-400 mt-1 max-w-sm">{subtitle}</p>}
    {actionLabel && onAction && (
      <button
        type="button"
        onClick={onAction}
        className="mt-4 px-3.5 py-1.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-400 text-xs font-bold transition"
      >
        {actionLabel}
      </button>
    )}
  </div>
);
