export function LoadingSpinner({ label = 'Loading', compact = false }: { label?: string; compact?: boolean }) {
  return (
    <div className={compact ? 'kc-loading kc-loading-compact' : 'kc-loading'} role="status" aria-label={label}>
      <span className="kc-spinner" aria-hidden="true" />
      <span className="kc-loading-text">{label}…</span>
    </div>
  );
}
