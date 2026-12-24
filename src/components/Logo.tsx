interface LogoProps {
  size?: number;
}

export function LogoMark({ size = 32 }: LogoProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <rect width="32" height="32" rx="9" fill="var(--lime)" />
      <path
        d="M8.5 17.4c4.2-1.6 5.7-7.2 11.2-7.2 1.5 0 2.6.5 3.6 1.5M23.5 14.6c-4.2 1.6-5.7 7.2-11.2 7.2-1.5 0-2.6-.5-3.6-1.5"
        stroke="#10271F"
        strokeWidth="2.6"
        strokeLinecap="round"
      />
      <circle cx="20.3" cy="11.6" r="1.9" fill="#10271F" />
      <circle cx="11.7" cy="20.4" r="1.9" fill="#10271F" />
    </svg>
  );
}

interface BrandProps {
  light?: boolean;
  compact?: boolean;
}

export function Brand({ light = false, compact = false }: BrandProps) {
  return (
    <div className={`brand ${light ? 'brand--light' : ''} ${compact ? 'brand--compact' : ''}`}>
      <div className="brand-row">
        <LogoMark size={compact ? 30 : 34} />
        <span className="brand-word">sure</span>
        <span className="brand-dot">.</span>
      </div>
      {!compact && <span className="brand-sub">CREDIT CO-PILOT</span>}
    </div>
  );
}
