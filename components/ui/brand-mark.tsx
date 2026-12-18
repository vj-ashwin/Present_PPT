/** The Present_PPT mark: a slide on the accent colour. Matches app/icon.svg. */
export function BrandMark({ className = "h-7 w-7" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 32 32"
      className={className}
      role="img"
      aria-label="Present_PPT"
    >
      <rect width="32" height="32" rx="7" fill="#1d4ed8" />
      <rect x="5" y="8" width="22" height="16" rx="2" fill="#ffffff" />
      <rect x="8" y="11" width="10" height="3" rx="1" fill="#1d4ed8" />
      <rect x="8" y="16.5" width="16" height="2" rx="1" fill="#93a8e8" />
      <rect x="8" y="20" width="11" height="2" rx="1" fill="#93a8e8" />
    </svg>
  );
}
