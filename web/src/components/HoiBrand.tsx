import React, { useId } from 'react';

interface HoiMarkProps {
  size?: number;
  className?: string;
}

/**
 * HOI Swiss Greeting-Envelope Seal Mark:
 * Sculpted ultramarine stationery squircle, rising ivory correspondence sheet,
 * crisp geometric envelope pocket folds, and a warm amber-vermilion wax/sun seal.
 */
export const HoiMark: React.FC<HoiMarkProps> = ({ size = 32, className = '' }) => {
  const uid = useId().replace(/:/g, '');
  const bgId = `hoi-bg-${uid}`;
  const cardId = `hoi-card-${uid}`;
  const sealId = `hoi-seal-${uid}`;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={bgId} x1="8" y1="4" x2="56" y2="62" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#2D63F0" />
          <stop offset="100%" stopColor="#163AA8" />
        </linearGradient>
        <linearGradient id={cardId} x1="32" y1="12" x2="32" y2="42" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="100%" stopColor="#F3EFE6" />
        </linearGradient>
        <radialGradient id={sealId} cx="35%" cy="30%" r="70%">
          <stop offset="0%" stopColor="#FBBF24" />
          <stop offset="100%" stopColor="#D96B12" />
        </radialGradient>
      </defs>

      {/* Outer Ultramarine Seal Squircle */}
      <rect width="64" height="64" rx="16" fill={`url(#${bgId})`} />
      <rect
        x="1.5"
        y="1.5"
        width="61"
        height="61"
        rx="14.5"
        stroke="#FFFFFF"
        strokeOpacity="0.2"
        strokeWidth="1.2"
      />

      {/* Recessed Envelope Back Pocket Shadow */}
      <rect x="13" y="23" width="38" height="26" rx="5.5" fill="#0F297A" fillOpacity="0.45" />

      {/* Rising Ivory Correspondence Card */}
      <rect x="16.5" y="14.5" width="31" height="27" rx="4" fill={`url(#${cardId})`} />
      {/* Tactile Editorial Letter Lines */}
      <rect x="21.5" y="20" width="14" height="2.4" rx="1.2" fill="#1D4ED8" fillOpacity="0.72" />
      <rect x="21.5" y="25" width="20" height="2" rx="1" fill="#857F75" fillOpacity="0.45" />
      <rect x="21.5" y="29.2" width="15" height="2" rx="1" fill="#857F75" fillOpacity="0.32" />

      {/* Front Envelope Pocket */}
      <path
        d="M13 28.5C13 27.6 14 27 14.8 27.5L30.2 37.8C31.3 38.5 32.7 38.5 33.8 37.8L49.2 27.5C50 27 51 27.6 51 28.5V43.5C51 46.5 48.5 49 45.5 49H18.5C15.5 49 13 46.5 13 43.5V28.5Z"
        fill="#FCFBF8"
      />
      {/* Crisp Diagonal Bottom Fold Shadow */}
      <path
        d="M14.2 47.6L27.4 36.2M49.8 47.6L36.6 36.2"
        stroke="#163AA8"
        strokeOpacity="0.16"
        strokeWidth="1.5"
        strokeLinecap="round"
      />

      {/* Warm Amber-Vermilion Greeting Wax/Sun Seal */}
      <circle cx="48.5" cy="17.5" r="7.2" fill="#163AA8" fillOpacity="0.28" />
      <circle cx="48" cy="16.5" r="6.8" fill={`url(#${sealId})`} stroke="#FCFBF8" strokeWidth="1.8" />
    </svg>
  );
};

interface HoiLogoProps {
  size?: number;
  showWordmark?: boolean;
  subtitle?: string;
}

export const HoiLogo: React.FC<HoiLogoProps> = ({
  size = 32,
  showWordmark = true,
  subtitle,
}) => (
  <span className="hoi-brand-lockup">
    <HoiMark size={size} className="hoi-brand-svg" />
    {showWordmark && (
      <span className="hoi-wordmark-stack">
        <span className="hoi-wordmark">HOI</span>
        {subtitle && <span className="hoi-wordmark-sub">{subtitle}</span>}
      </span>
    )}
  </span>
);
