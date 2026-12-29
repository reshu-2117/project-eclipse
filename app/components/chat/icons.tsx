// Line icons for Channel 17, drawn on one 24-unit grid with one stroke weight.

type P = { size?: number };
const S = ({ size = 18, children }: P & { children: React.ReactNode }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    {children}
  </svg>
);

export const Send = ({ size }: P) => (
  <S size={size}>
    <path d="M12 19V5M6 11l6-6 6 6" strokeWidth="2.2" />
  </S>
);
export const Pencil = ({ size = 16 }: P) => (
  <S size={size}>
    <path d="M4 20h4L19 9l-4-4L4 16v4ZM13.5 6.5l4 4" />
  </S>
);
export const Undo = ({ size = 16 }: P) => (
  <S size={size}>
    <path d="M9 4 4 9l5 5M4 9h10a6 6 0 0 1 0 12h-3" />
  </S>
);
export const Eye = ({ off, size = 14 }: P & { off?: boolean }) => (
  <S size={size}>
    <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z" />
    <circle cx="12" cy="12" r="3" />
    {off && <path d="M4 4l16 16" />}
  </S>
);
export const Lock = ({ size = 14 }: P) => (
  <S size={size}>
    <rect x="5" y="11" width="14" height="9" rx="2" />
    <path d="M8 11V8a4 4 0 0 1 8 0v3" />
  </S>
);
export const Reply = ({ size = 16 }: P) => (
  <S size={size}>
    <path d="M10 5 4 11l6 6M4 11h9a7 7 0 0 1 7 7v1" />
  </S>
);
export const Smile = ({ size = 16 }: P) => (
  <S size={size}>
    <circle cx="12" cy="12" r="9" />
    <path d="M8.5 14.5a4.5 4.5 0 0 0 7 0M9 9.5h.01M15 9.5h.01" strokeWidth="2.2" />
  </S>
);
export const Copy = ({ size = 16 }: P) => (
  <S size={size}>
    <rect x="8" y="8" width="12" height="12" rx="2.5" />
    <path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" />
  </S>
);
export const Info = ({ size = 16 }: P) => (
  <S size={size}>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 11v6M12 7.5h.01" strokeWidth="2.2" />
  </S>
);
export const Clip = ({ size = 20 }: P) => (
  <S size={size}>
    <path d="m20 11.5-7.6 7.6a5 5 0 0 1-7.1-7.1l8.1-8.1a3.3 3.3 0 0 1 4.7 4.7l-8.1 8.1a1.7 1.7 0 0 1-2.4-2.4l7.4-7.4" />
  </S>
);
export const Camera = ({ size = 20 }: P) => (
  <S size={size}>
    <path d="M4 8h3l1.6-2.4A1.5 1.5 0 0 1 9.9 5h4.2a1.5 1.5 0 0 1 1.3.6L17 8h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1Z" />
    <circle cx="12" cy="13" r="3.6" />
  </S>
);
export const ImageIcon = ({ size = 20 }: P) => (
  <S size={size}>
    <rect x="3" y="4" width="18" height="16" rx="2.5" />
    <circle cx="8.5" cy="9.5" r="1.8" />
    <path d="m21 16-5.2-5.2a1.5 1.5 0 0 0-2.1 0L5 19.5" />
  </S>
);
export const Doc = ({ size = 20 }: P) => (
  <S size={size}>
    <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5Z" />
    <path d="M14 3v5h5M9 13h6M9 17h4" />
  </S>
);
export const Download = ({ size = 18 }: P) => (
  <S size={size}>
    <path d="M12 4v11M7 10l5 5 5-5M5 20h14" />
  </S>
);
export const Close = ({ size = 18 }: P) => (
  <S size={size}>
    <path d="M6 6l12 12M18 6 6 18" />
  </S>
);
export const Down = ({ size = 20 }: P) => (
  <S size={size}>
    <path d="M12 5v14M6 13l6 6 6-6" strokeWidth="2" />
  </S>
);
export const Plus = ({ size = 18 }: P) => (
  <S size={size}>
    <path d="M12 5v14M5 12h14" strokeWidth="2" />
  </S>
);
export const Flip = ({ size = 20 }: P) => (
  <S size={size}>
    <path d="M4 12a8 8 0 0 1 13.7-5.6L20 9M20 4v5h-5M20 12a8 8 0 0 1-13.7 5.6L4 15M4 20v-5h5" />
  </S>
);
/** sent: one tick */
export const Tick = () => (
  <svg viewBox="0 0 16 12" width="15" height="11" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
    <path d="M2.5 6.5 6 10l7.5-8" />
  </svg>
);
/** seen: two ticks */
export const Ticks = () => (
  <svg viewBox="0 0 20 12" width="18" height="11" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
    <path d="M1.5 6.5 5 10l7.5-8M9.5 9l1 1L18 2" />
  </svg>
);
/** still on its way */
export const Clock = () => (
  <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
    <circle cx="8" cy="8" r="6.2" />
    <path d="M8 4.5V8l2.4 1.6" />
  </svg>
);
export const Alert = ({ size = 14 }: P) => (
  <S size={size}>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 7.5V13M12 16.5h.01" strokeWidth="2.2" />
  </S>
);
