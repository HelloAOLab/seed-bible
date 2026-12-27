/** The game's own icon: books on a shelf, one of them pulled out. */
export function FiveVersesIcon(props: { size?: number }) {
  const { size = 24 } = props;
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="currentColor"
      aria-hidden="true"
    >
      <rect x="3" y="8" width="4" height="10" rx="1" />
      <rect x="8" y="6" width="3" height="12" rx="1" />
      <path
        fillRule="evenodd"
        d="M13 2h3a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1h-3a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1Zm.25 2.5v1.5h2.5V4.5Zm0 3v1h2.5v-1Z"
      />
      <rect x="18" y="9" width="3" height="9" rx="1" />
      <rect x="2" y="19.5" width="20" height="2" rx="1" />
    </svg>
  );
}
