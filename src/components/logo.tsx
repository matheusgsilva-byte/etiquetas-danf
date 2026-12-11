/** Marca do LabelHub: etiqueta com código de barras e a linha do leitor. */
export function LogoMark({ className = "size-8" }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden>
      <defs>
        <linearGradient id="lh-g" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#38d0f2" />
          <stop offset="1" stopColor="#8b7cff" />
        </linearGradient>
      </defs>
      <rect width="32" height="32" rx="8" fill="#0a0f21" />
      <rect x="0.5" y="0.5" width="31" height="31" rx="7.5" fill="none" stroke="url(#lh-g)" strokeOpacity="0.7" />
      <rect x="8" y="6" width="16" height="20" rx="2" fill="#e8edfa" />
      <g fill="#0a0f21">
        <rect x="10.5" y="13" width="1.4" height="9" />
        <rect x="12.9" y="13" width="0.8" height="9" />
        <rect x="14.7" y="13" width="2" height="9" />
        <rect x="17.7" y="13" width="0.8" height="9" />
        <rect x="19.5" y="13" width="2" height="9" />
      </g>
      <rect x="5" y="17" width="22" height="1.6" rx="0.8" fill="url(#lh-g)" />
    </svg>
  );
}
