import React from 'react';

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

export function StorybookHillsBackdrop() {
  return (
    <svg
      viewBox="0 0 1200 320"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      preserveAspectRatio="xMidYMax slice"
      className="pointer-events-none select-none w-full h-full opacity-45"
      aria-hidden="true"
    >
      {/* Distant twilight stars */}
      <circle cx="140" cy="54" r="1.5" fill="#E4DFF0" fillOpacity="0.45" />
      <circle cx="290" cy="32" r="2" fill="#A288D9" fillOpacity="0.55" />
      <circle cx="465" cy="70" r="1.2" fill="#E4DFF0" fillOpacity="0.35" />
      <circle cx="675" cy="38" r="1.8" fill="#E3C578" fillOpacity="0.45" />
      <circle cx="835" cy="62" r="1.4" fill="#E4DFF0" fillOpacity="0.4" />
      <circle cx="980" cy="40" r="2" fill="#A288D9" fillOpacity="0.5" />
      <circle cx="1110" cy="82" r="1.5" fill="#E4DFF0" fillOpacity="0.35" />

      {/* Concentric hypnotic moon-spiral on upper right */}
      <circle cx="960" cy="110" r="88" stroke="#A288D9" strokeOpacity="0.12" strokeWidth="1" />
      <circle cx="960" cy="110" r="68" stroke="#A288D9" strokeOpacity="0.16" strokeWidth="1" />
      <circle cx="960" cy="110" r="48" stroke="#A288D9" strokeOpacity="0.2" strokeWidth="1" />
      <circle cx="960" cy="110" r="28" stroke="#A288D9" strokeOpacity="0.24" strokeWidth="1" />

      {/* Rolling night hills echoing the Sleep With Me cover art */}
      <path
        d="M0 245C210 190 380 210 560 250C760 295 960 195 1200 225V320H0V245Z"
        fill="#161126"
      />
      <path
        d="M0 278C260 245 480 285 730 258C940 236 1080 265 1200 252V320H0V278Z"
        fill="#0D0A17"
      />

      {/* Tiny distant storybook house with warm lit windows */}
      <g transform="translate(830, 198)">
        <path d="M18 14L34 2L50 14V38H18V14Z" fill="#090711" stroke="#362A56" strokeWidth="1.2" />
        <rect x="25" y="18" width="6" height="6" rx="1" fill="#E3C578" fillOpacity="0.8" />
        <rect x="37" y="18" width="6" height="6" rx="1" fill="#E3C578" fillOpacity="0.65" />
      </g>
    </svg>
  );
}
