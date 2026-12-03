/** iOS-style share glyph (open box, up arrow) as an icon-only button. */
export function ShareIconButton({ onClick, disabled, title }: { onClick: () => void; disabled?: boolean; title?: string }) {
  return <button type="button" className="quiet run-menu-trigger" aria-label="แชร์โซเชียล" disabled={disabled} title={title} onClick={onClick}>
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M8 10H7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7a2 2 0 0 0-2-2h-1" />
      <path d="M12 15V3" /><path d="m8.5 6.5 3.5-3.5 3.5 3.5" />
    </svg>
  </button>;
}
