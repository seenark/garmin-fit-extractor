import { useEffect, useRef, type ReactNode } from "react";

interface PageHeaderProps {
  title: string;
  subtitle?: ReactNode;
  /** A back link. Pages that have one are drill-downs, not tabs. */
  leading?: ReactNode;
  /** Buttons at the right of the bar and beside the title on desktop. */
  actions?: ReactNode;
}

/**
 * iOS large title. A thin bar (leading, actions) sits above the title. On a phone it sticks to the top and,
 * once the large title has scrolled under it, shows the compact title. The collapse is driven by scroll position
 * and written straight to the DOM (no re-render), so scrolling never touches layout.
 * Render it as a direct child of the page container: the bar is sticky within its parent.
 */
export function PageHeader({ title, subtitle, leading, actions }: PageHeaderProps) {
  const bar = useRef<HTMLDivElement>(null);
  const large = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      if (!bar.current || !large.current) return;
      const collapsed = large.current.getBoundingClientRect().bottom <= bar.current.getBoundingClientRect().height;
      bar.current.toggleAttribute("data-collapsed", collapsed);
    };
    const onScroll = () => { frame ||= requestAnimationFrame(update); };
    update();
    addEventListener("scroll", onScroll, { passive: true });
    return () => {
      removeEventListener("scroll", onScroll);
      cancelAnimationFrame(frame);
    };
  }, []);
  return (
    <>
      <div className="navbar" ref={bar}>
        <div className="navbar-side">{leading}</div>
        <span className="navbar-title" aria-hidden="true">{title}</span>
        <div className="navbar-side navbar-actions">{actions}</div>
      </div>
      <div className="titlewrap">
        <div className="title-text">
          <h1 className="title" ref={large}>{title}</h1>
          {subtitle ? <p className="subtitle">{subtitle}</p> : null}
        </div>
      </div>
    </>
  );
}
