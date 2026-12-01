// The name in its own letters: one stroke width, a pointed z like the crystal's needles, snow at the top running into ice.
export function AyazWordmark() {
  return (
    <svg width="196" height="84" viewBox="0 0 196 84" fill="none" stroke="url(#ayaz-word-ice)" strokeWidth="5" aria-hidden="true">
      <defs>
        {/* userSpaceOnUse: one run of colour over all letters; a straight stroke has no box of its own to fill */}
        <linearGradient id="ayaz-word-ice" x1="0" y1="8" x2="0" y2="80" gradientUnits="userSpaceOnUse">
          <stop offset="0%" style={{ stopColor: "var(--fg-1)" }} />
          <stop offset="100%" style={{ stopColor: "var(--accent)" }} />
        </linearGradient>
      </defs>
      <circle cx="23" cy="35" r="18" />
      <path d="M41 14.5V55.5" />
      <path d="M55 14.5 76.8 58.6M97 14.5 67 80" />
      <circle cx="124" cy="35" r="18" />
      <path d="M142 14.5V55.5" />
      <path d="M157 17H189L158 53H192" />
    </svg>
  );
}
