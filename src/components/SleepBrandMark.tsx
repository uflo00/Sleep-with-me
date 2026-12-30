export function SleepBrandMark({ className = 'w-8 h-8' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      {/* Tiny jumping sheep arc inspired by the official Sleep With Me mark */}
      <circle cx="17" cy="18" r="2.2" fill="#A288D9" />
      <circle cx="24" cy="12" r="2.4" fill="#B8A3E3" />
      <circle cx="32" cy="9.5" r="2.6" fill="#E3C578" />
      <circle cx="40" cy="12" r="2.4" fill="#B8A3E3" />
      <circle cx="47" cy="18" r="2.2" fill="#A288D9" />

      {/* Headphone band */}
      <path
        d="M15 36C15 26.6112 22.6112 19 32 19C41.3888 19 49 26.6112 49 36"
        stroke="#E4DFF0"
        strokeWidth="3.2"
        strokeLinecap="round"
      />
      {/* Left & Right headphone cups */}
      <rect x="10.5" y="33" width="6.5" height="13" rx="3.25" fill="#A288D9" />
      <rect x="47" y="33" width="6.5" height="13" rx="3.25" fill="#A288D9" />

      {/* Peaceful sleeping face */}
      <circle cx="32" cy="39" r="13.5" stroke="#E4DFF0" strokeWidth="2.6" fill="#100E1B" />
      {/* Closed calm eyelids */}
      <path
        d="M25.5 37.5C26.3 39 28.2 39 29 37.5"
        stroke="#E4DFF0"
        strokeWidth="2.1"
        strokeLinecap="round"
      />
      <path
        d="M35 37.5C35.8 39 37.7 39 38.5 37.5"
        stroke="#E4DFF0"
        strokeWidth="2.1"
        strokeLinecap="round"
      />
      {/* Gentle smile */}
      <path
        d="M27.5 43.5C29.5 46 34.5 46 36.5 43.5"
        stroke="#E3C578"
        strokeWidth="2.1"
        strokeLinecap="round"
      />
    </svg>
  );
}
