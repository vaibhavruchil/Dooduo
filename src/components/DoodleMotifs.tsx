import React from 'react';

export function TwinLoopMark({ className = 'w-6 h-6' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 36 28"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M5 17.5C5 11.2 9.8 6.5 14.8 7.5C19.6 8.5 19.2 18.8 14.4 20.6C10.5 22 6.8 19.8 7.6 15.2C8.6 9.8 16.5 7.4 22.4 9.2C27.5 10.8 31 14.4 29.8 18.8C28.7 22.8 23.2 22.6 20.4 18.8C17.8 15.2 21.8 7.8 27.6 7.4C30.4 7.2 32.5 8.8 33 10.4"
        stroke="currentColor"
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function HandDrawnDivider({ className = 'w-24 h-3' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 120 12"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M2 7.5C18 2.2 34 10.4 52 5.8C70 1.4 88 10.2 118 4.8"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function EnvelopeDoodle({ className = 'w-10 h-10' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 48 48"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <rect
        x="7"
        y="12"
        width="34"
        height="24"
        rx="5"
        stroke="currentColor"
        strokeWidth="1.8"
      />
      <path
        d="M9 15L23.2 25.4C23.7 25.8 24.3 25.8 24.8 25.4L39 15"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M24 9.5C24.8 7.5 27.2 6.8 28.5 8.2C29.6 9.4 28.4 11.4 26.5 12"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

export type BlobTone = 'blush' | 'lavender' | 'mint' | 'butter' | 'sky' | 'neutral';

const BLOB_FILLS: Record<BlobTone, { fill: string; cheek: string }> = {
  blush: { fill: '#FBC6D6', cheek: '#F59BB6' },
  lavender: { fill: '#C8BBF5', cheek: '#F5A5BE' },
  mint: { fill: '#BFEBD2', cheek: '#F5A3B7' },
  butter: { fill: '#FDE08D', cheek: '#F59E9E' },
  sky: { fill: '#BEE0FA', cheek: '#F5A5BE' },
  neutral: { fill: '#E3DCE8', cheek: '#F2B2C4' },
};

/**
 * Signature Dooduo squircle character mascot matching the UI reference boards.
 */
export function DooduoBlob({
  tone = 'blush',
  wink = false,
  className = 'w-12 h-12',
}: {
  tone?: BlobTone;
  wink?: boolean;
  className?: string;
}) {
  const colors = BLOB_FILLS[tone];
  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M11 26C11 13.5 18.5 8 32 8C45.5 8 53 13.5 53 26V36C53 49 45.5 55 32 55C18.5 55 11 49 11 36V26Z"
        fill={colors.fill}
        stroke="#2B2336"
        strokeWidth="3.2"
        strokeLinejoin="round"
      />
      {/* Rosy cheeks */}
      <circle cx="19" cy="36" r="3.2" fill={colors.cheek} opacity="0.85" />
      <circle cx="45" cy="36" r="3.2" fill={colors.cheek} opacity="0.85" />
      {/* Left eye */}
      <circle cx="23.5" cy="30.5" r="2.6" fill="#2B2336" />
      {/* Right eye (dot or friendly wink) */}
      {wink ? (
        <path
          d="M37.5 31C39 28.6 42.2 28.6 43.8 31"
          stroke="#2B2336"
          strokeWidth="2.6"
          strokeLinecap="round"
        />
      ) : (
        <circle cx="40.5" cy="30.5" r="2.6" fill="#2B2336" />
      )}
      {/* Smile */}
      <path
        d="M27.5 37.5C29.4 40 34.6 40 36.5 37.5"
        stroke="#2B2336"
        strokeWidth="2.6"
        strokeLinecap="round"
      />
    </svg>
  );
}

/**
 * Paired blush + winking lavender Dooduo duo mascot lockup.
 */
export function DooduoDuoBlobs({ className = 'h-14 w-auto' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 116 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      {/* Left blush blob */}
      <g transform="translate(2, 2)">
        <path
          d="M9 24C9 12.5 16 7 29 7C42 7 49 12.5 49 24V34C49 46 42 52 29 52C16 52 9 46 9 34V24Z"
          fill="#FBC6D6"
          stroke="#2B2336"
          strokeWidth="3.2"
          strokeLinejoin="round"
        />
        <circle cx="17" cy="34" r="3" fill="#F59BB6" opacity="0.85" />
        <circle cx="41" cy="34" r="3" fill="#F59BB6" opacity="0.85" />
        <circle cx="21.5" cy="29" r="2.5" fill="#2B2336" />
        <circle cx="36.5" cy="29" r="2.5" fill="#2B2336" />
        <path
          d="M24.8 35.5C26.7 38 31.3 38 33.2 35.5"
          stroke="#2B2336"
          strokeWidth="2.5"
          strokeLinecap="round"
        />
      </g>
      {/* Right winking lavender blob */}
      <g transform="translate(56, 2)">
        <path
          d="M9 24C9 12.5 16 7 29 7C42 7 49 12.5 49 24V34C49 46 42 52 29 52C16 52 9 46 9 34V24Z"
          fill="#C8BBF5"
          stroke="#2B2336"
          strokeWidth="3.2"
          strokeLinejoin="round"
        />
        <circle cx="17" cy="34" r="3" fill="#F5A5BE" opacity="0.85" />
        <circle cx="41" cy="34" r="3" fill="#F5A5BE" opacity="0.85" />
        <circle cx="21.5" cy="29" r="2.5" fill="#2B2336" />
        <path
          d="M33.8 29.4C35.2 27.2 38.2 27.2 39.6 29.4"
          stroke="#2B2336"
          strokeWidth="2.5"
          strokeLinecap="round"
        />
        <path
          d="M24.8 35.5C26.7 38 31.3 38 33.2 35.5"
          stroke="#2B2336"
          strokeWidth="2.5"
          strokeLinecap="round"
        />
      </g>
    </svg>
  );
}

/**
 * Hand-drawn berry heart doodle with top sparkle rays (Board 1, 3, 5).
 */
export function DooduoHeartArt({ className = 'w-28 h-28' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 160 140"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M80 54C68 33 38 40 44 68C50 92 80 112 80 112C80 112 110 92 116 68C122 40 92 33 80 54Z"
        stroke="#E4577E"
        strokeWidth="5.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="M35 30L43 38" stroke="#E4577E" strokeWidth="4.2" strokeLinecap="round" />
      <path d="M123 26L117 36" stroke="#E4577E" strokeWidth="4.2" strokeLinecap="round" />
      <path d="M134 45L124 49" stroke="#E4577E" strokeWidth="4.2" strokeLinecap="round" />
    </svg>
  );
}

/**
 * Pastel purple-petal flower doodle (Board 1, 4, 5).
 */
export function DooduoFlowerArt({ className = 'w-24 h-24' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 120 120"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M60 66V102"
        stroke="#3FA36C"
        strokeWidth="5"
        strokeLinecap="round"
      />
      <path
        d="M60 88C49 87 44 80 46 76C52 75 58 80 60 88Z"
        fill="#53B77E"
        stroke="#3FA36C"
        strokeWidth="3"
        strokeLinejoin="round"
      />
      <circle cx="60" cy="30" r="13" fill="#EAE4FC" stroke="#9B7BE8" strokeWidth="4.5" />
      <circle cx="77" cy="43" r="13" fill="#EAE4FC" stroke="#9B7BE8" strokeWidth="4.5" />
      <circle cx="70" cy="62" r="13" fill="#EAE4FC" stroke="#9B7BE8" strokeWidth="4.5" />
      <circle cx="50" cy="62" r="13" fill="#EAE4FC" stroke="#9B7BE8" strokeWidth="4.5" />
      <circle cx="43" cy="43" r="13" fill="#EAE4FC" stroke="#9B7BE8" strokeWidth="4.5" />
      <circle cx="60" cy="48" r="11" fill="#FDE07D" stroke="#E3A42B" strokeWidth="3.5" />
    </svg>
  );
}

/**
 * Smiling butter-yellow sun doodle (Board 1, 5).
 */
export function DooduoSunArt({ className = 'w-24 h-24' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 120 120"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <g stroke="#E39D25" strokeWidth="4.5" strokeLinecap="round">
        <line x1="60" y1="14" x2="60" y2="24" />
        <line x1="60" y1="96" x2="60" y2="106" />
        <line x1="14" y1="60" x2="24" y2="60" />
        <line x1="96" y1="60" x2="106" y2="60" />
        <line x1="27" y1="27" x2="34" y2="34" />
        <line x1="86" y1="86" x2="93" y2="93" />
        <line x1="93" y1="27" x2="86" y2="34" />
        <line x1="34" y1="86" x2="27" y2="93" />
      </g>
      <circle cx="60" cy="60" r="24" fill="#FCE28B" stroke="#E39D25" strokeWidth="4.5" />
      <circle cx="52" cy="57" r="2.6" fill="#2B2336" />
      <circle cx="68" cy="57" r="2.6" fill="#2B2336" />
      <path
        d="M52 66C55.5 70.5 64.5 70.5 68 66"
        stroke="#2B2336"
        strokeWidth="3"
        strokeLinecap="round"
      />
    </svg>
  );
}

/**
 * Cute hand-drawn cat face doodle (Board 4, 5).
 */
export function DooduoCatArt({ className = 'w-24 h-24' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 120 120"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M32 48L28 24L48 36C55 34 65 34 72 36L92 24L88 48C94 56 96 68 90 79C84 90 72 95 60 95C48 95 36 90 30 79C24 68 26 56 32 48Z"
        fill="#FFFFFF"
        stroke="#2B2336"
        strokeWidth="4"
        strokeLinejoin="round"
      />
      <circle cx="48" cy="60" r="2.8" fill="#2B2336" />
      <circle cx="72" cy="60" r="2.8" fill="#2B2336" />
      <path
        d="M54 67C56 70 59 70 60 67.5C61 70 64 70 66 67"
        stroke="#2B2336"
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <g stroke="#2B2336" strokeWidth="3" strokeLinecap="round">
        <line x1="18" y1="62" x2="31" y2="64" />
        <line x1="17" y1="71" x2="31" y2="71" />
        <line x1="89" y1="64" x2="102" y2="62" />
        <line x1="89" y1="71" x2="103" y2="71" />
      </g>
    </svg>
  );
}

/**
 * Flat pastel vector illustration scenes matching Boards 6 & 7 photo cards.
 */
export function DooduoLandscapeThumb({
  variant,
  className = 'h-24 w-full',
}: {
  variant: number;
  className?: string;
}) {
  const kind = variant % 5;

  if (kind === 0) {
    // Coffee latte with heart foam (Board 6 & 7)
    return (
      <svg viewBox="0 0 120 100" fill="none" className={className} aria-hidden="true">
        <rect width="120" height="100" fill="#FBEADB" />
        <rect y="64" width="120" height="36" fill="#C99A7E" />
        <path d="M51 20C49 14 53 10 51 6" stroke="#FFFFFF" strokeWidth="2.5" strokeLinecap="round" opacity="0.8" />
        <path d="M63 20C61 14 65 10 63 6" stroke="#FFFFFF" strokeWidth="2.5" strokeLinecap="round" opacity="0.8" />
        <path d="M34 38H80V54C80 67 70 76 57 76C44 76 34 67 34 54V38Z" fill="#FFFFFF" />
        <path d="M80 44H87C91 44 94 47 94 51C94 55 91 58 87 58H80" stroke="#FFFFFF" strokeWidth="5" strokeLinecap="round" />
        <ellipse cx="57" cy="38" rx="23" ry="7" fill="#A06B4F" />
        <path d="M57 39C55.5 36.8 52.5 37.5 53.5 39.8C54.5 41.5 57 43 57 43C57 43 59.5 41.5 60.5 39.8C61.5 37.5 58.5 36.8 57 39Z" fill="#FBEADB" />
        <ellipse cx="57" cy="78" rx="28" ry="5" fill="#F5EFEA" />
      </svg>
    );
  }

  if (kind === 1) {
    // Mountains & golden sun (Board 6 & 7)
    return (
      <svg viewBox="0 0 120 100" fill="none" className={className} aria-hidden="true">
        <rect width="120" height="100" fill="#C9E7FA" />
        <circle cx="94" cy="24" r="12" fill="#FCE28B" />
        <path d="M-4 82L34 38L66 76L88 48L124 82V100H-4V82Z" fill="#9B8CC9" />
        <path d="M34 38L24 50L34 47L43 50L34 38Z" fill="#FFFFFF" opacity="0.85" />
        <path d="M-4 84C24 72 58 76 124 84V100H-4V84Z" fill="#8CD2A8" />
      </svg>
    );
  }

  if (kind === 2) {
    // Golden hour sunset over water (Board 6 & 7)
    return (
      <svg viewBox="0 0 120 100" fill="none" className={className} aria-hidden="true">
        <rect width="120" height="36" fill="#E8B2D8" />
        <rect y="36" width="120" height="28" fill="#FBCBB2" />
        <rect y="64" width="120" height="36" fill="#8B7EC5" />
        <circle cx="60" cy="64" r="22" fill="#FCE28B" />
        <rect y="64" width="120" height="36" fill="#8B7EC5" />
        <rect x="40" y="72" width="40" height="3.5" rx="1.75" fill="#FCE28B" />
        <rect x="48" y="80" width="24" height="3.5" rx="1.75" fill="#FCE28B" />
        <rect x="53" y="88" width="14" height="3" rx="1.5" fill="#FCE28B" />
      </svg>
    );
  }

  if (kind === 3) {
    // Birthday cake with candle (Board 6 & 7)
    return (
      <svg viewBox="0 0 120 100" fill="none" className={className} aria-hidden="true">
        <rect width="120" height="100" fill="#E9E3FC" />
        <rect x="57" y="24" width="6" height="18" rx="3" fill="#639FE6" />
        <path d="M60 12C63.5 16.5 63.5 21 60 23C56.5 21 56.5 16.5 60 12Z" fill="#F9C152" />
        <rect x="30" y="42" width="60" height="34" rx="8" fill="#F9B6CB" />
        <path d="M30 50C38 56 46 56 54 50C62 56 70 56 78 50C84 55 88 54 90 50V46C90 43.8 88.2 42 86 42H34C31.8 42 30 43.8 30 46V50Z" fill="#FFFFFF" />
        <rect x="24" y="76" width="72" height="7" rx="3.5" fill="#FFFFFF" />
      </svg>
    );
  }

  // Cozy house & tree (Board 6 & 7)
  return (
    <svg viewBox="0 0 120 100" fill="none" className={className} aria-hidden="true">
      <rect width="120" height="100" fill="#FEF1C9" />
      <rect y="74" width="120" height="26" fill="#9AD99A" />
      <rect x="22" y="54" width="6" height="24" rx="3" fill="#B5805B" />
      <circle cx="25" cy="44" r="16" fill="#77C682" />
      <rect x="54" y="48" width="44" height="30" rx="3" fill="#FFFFFF" />
      <path d="M48 50L76 26L104 50H48Z" fill="#E4577E" />
      <rect x="70" y="60" width="12" height="18" rx="6" fill="#C7B8F5" />
    </svg>
  );
}
