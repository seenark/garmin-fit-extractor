import { createContext, use, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Back } from "./back";

type Slots = { leading: HTMLElement | null; title: HTMLElement | null; trailing: HTMLElement | null };
const NO_SLOTS: Slots = { leading: null, title: null, trailing: null };
const SlotsContext = createContext<Slots>(NO_SLOTS);

const REFRESH = "navbar-refresh";

/**
 * The fixed nav bar at the top of the root layout, and the slots pages fill. It never re-renders for scrolling: whether content
 * scrolls under it (`data-scrolled`) and whether the large title has gone under it (`data-collapsed`) are written straight to the DOM.
 * `trailing` is what the shell itself puts at the right when no page does (sign in, sign out).
 */
export function NavBarProvider({ trailing, children }: { trailing?: ReactNode; children: ReactNode }) {
  const bar = useRef<HTMLElement>(null);
  const [slots, setSlots] = useState<Slots>(NO_SLOTS);
  const set = (name: keyof Slots) => (node: HTMLElement | null) => {
    if (node) setSlots(previous => (previous[name] === node ? previous : { ...previous, [name]: node }));
  };
  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      const header = bar.current;
      if (!header) return;
      const large = document.querySelector("[data-large-title]");
      header.toggleAttribute("data-scrolled", window.scrollY > 0);
      header.toggleAttribute("data-collapsed", !large || large.getBoundingClientRect().bottom <= header.getBoundingClientRect().bottom);
    };
    const schedule = () => { frame ||= requestAnimationFrame(update); };
    schedule();
    addEventListener("scroll", schedule, { passive: true });
    addEventListener(REFRESH, schedule);
    return () => {
      removeEventListener("scroll", schedule);
      removeEventListener(REFRESH, schedule);
      cancelAnimationFrame(frame);
    };
  }, []);
  return (
    <SlotsContext value={slots}>
      <header className="nav-bar" ref={bar}>
        <div className="nav-slot nav-leading" ref={set("leading")} />
        <div className="nav-slot nav-title" ref={set("title")} />
        <div className="nav-slot nav-trailing" ref={set("trailing")}>{trailing}</div>
      </header>
      {children}
    </SlotsContext>
  );
}

/** A page's declaration for the nav bar: its compact title, an optional leading text action (a drill-down gets the back control instead) and trailing actions. */
export function NavBar({ title, leading, actions, parentSearch }: { title: string; leading?: ReactNode; actions?: ReactNode; parentSearch?: object }) {
  const slots = use(SlotsContext);
  useEffect(() => { dispatchEvent(new Event(REFRESH)); }, [title, slots]);
  return (
    <>
      {slots.leading ? createPortal(leading ?? <Back search={parentSearch} />, slots.leading) : null}
      {slots.title ? createPortal(<span className="navbar-title" aria-hidden="true">{title}</span>, slots.title) : null}
      {slots.trailing && actions ? createPortal(actions, slots.trailing) : null}
    </>
  );
}
