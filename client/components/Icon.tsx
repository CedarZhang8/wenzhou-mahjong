export function Icon({ name, size = 20 }: { name: string; size?: number }) {
  const paths: Record<string, React.ReactNode> = {
    speaker: (
      <path d="M3 9h4l5-5v16l-5-5H3zM16 8a6 6 0 0 1 0 8M18.6 4.8a10 10 0 0 1 0 14.4" />
    ),
    muted: <path d="M3 9h4l5-5v16l-5-5H3zM16 9l6 6M22 9l-6 6" />,
    up: <path d="m5 15 7-7 7 7" />,
    send: <path d="m21 3-7 18-3.5-7.5L3 10l18-7Zm0 0L10.5 13.5" />,
    person: (
      <>
        <circle cx="12" cy="7" r="4" />
        <path d="M3 21a9 8 0 0 1 18 0" />
      </>
    ),
    tiles: (
      <>
        <rect x="3" y="3" width="18" height="18" rx="3" />
        <path d="M3 14h18M3 17h18" />
      </>
    ),
    full: <path d="M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6" />,
    exit: <path d="M14 3H4v18h10M10 12h12m-5-5 5 5-5 5" />,
    back: <path d="M20 12H4m6-6-6 6 6 6" />,
    invite: (
      <>
        <path d="M15 8a3 3 0 1 0-6 0 3 3 0 0 0 6 0ZM4 20a8 8 0 0 1 12-7M19 14v6m-3-3h6" />
      </>
    ),
    rotate: (
      <>
        <path d="M20 10a8 8 0 1 0-2 8M20 4v6h-6" />
      </>
    ),
    view: (
      <>
        <path d="M1 12Q12 -4 23 12Q12 28 1 12Z" />
        <circle cx="12" cy="12" r="3.5" />
      </>
    ),
    shield: (
      <>
        <path d="m12 3 8 3v6c0 5-8 9-8 9s-8-4-8-9V6l8-3Z" />
        <path d="m8 12 3 3 5-6" />
      </>
    ),
    close: <path d="m6 6 12 12M18 6 6 18" />,
    arrow: <path d="M4 12h16m-6-6 6 6-6 6" />,
    hand: (
      <>
        <path d="M8 12V6a2 2 0 0 1 4 0v5-7a2 2 0 0 1 4 0v8-5a2 2 0 0 1 4 0v8c0 5-3 7-7 7-3 0-5-2-7-5l-2-3a2 2 0 0 1 3-2l2 2" />
      </>
    ),
    dice: (
      <>
        <rect x="4" y="4" width="16" height="16" rx="3" />
        <circle cx="8" cy="8" r=".7" />
        <circle cx="16" cy="8" r=".7" />
        <circle cx="12" cy="12" r=".7" />
        <circle cx="8" cy="16" r=".7" />
        <circle cx="16" cy="16" r=".7" />
      </>
    ),
  };
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[name] ?? paths.arrow}
    </svg>
  );
}
