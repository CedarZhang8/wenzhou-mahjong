import {
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointer,
} from "react";
import { playCue } from "../sounds";

type Contact = {
  button: HTMLButtonElement;
  pointer: number;
  x: number;
  from: number;
  spacing: number;
  moved: boolean;
};

// Keep each button in its original DOM slot until release. Moving a captured
// element to a new parent/sibling position can end pointer capture on iOS.
export function useRackDrag(
  ids: string[],
  enabled: boolean,
  select: (id: string) => void,
  move: (id: string, to: number) => void,
) {
  const held = useRef<Contact | null>(null);
  const ignoreClick = useRef(false);
  const [gap, setGap] = useState<{ from: number; to: number } | null>(null);
  function cancel() {
    const c = held.current;
    if (!c) return;
    held.current = null;
    c.button.style.removeProperty("--held-x");
    if (c.button.hasPointerCapture(c.pointer))
      c.button.releasePointerCapture(c.pointer);
    setGap(null);
  }
  const order = ids.join("/");
  useLayoutEffect(() => {
    if (!enabled) return;
    window.addEventListener("blur", cancel);
    window.addEventListener("resize", cancel);
    document.addEventListener("visibilitychange", cancel);
    return () => {
      window.removeEventListener("blur", cancel);
      window.removeEventListener("resize", cancel);
      document.removeEventListener("visibilitychange", cancel);
      cancel();
    };
  }, [enabled, order]);

  function start(e: ReactPointer<HTMLButtonElement>, from: number) {
    if (held.current || !e.isPrimary || e.button !== 0) return;
    ignoreClick.current = false;
    const button = e.currentTarget;
    const strip = button.parentElement!;
    if (!enabled || ids.length < 2 || strip.scrollWidth > strip.clientWidth + 1)
      return;
    const first = strip.children[0].getBoundingClientRect();
    const next = strip.children[1].getBoundingClientRect();
    const spacing = next.left - first.left;
    if (spacing <= 0) return;
    button.setPointerCapture(e.pointerId);
    held.current = {
      button,
      pointer: e.pointerId,
      x: e.clientX,
      from,
      spacing,
      moved: false,
    };
  }
  function track(e: ReactPointer<HTMLButtonElement>, releasing = false) {
    const c = held.current;
    if (!c || e.pointerId !== c.pointer) return;
    const { from, spacing } = c;
    const delta = e.clientX - c.x;
    if (!c.moved && Math.abs(delta) < 6) {
      if (releasing) cancel();
      return;
    }
    if (!c.moved) {
      c.moved = true;
      ignoreClick.current = true;
      select(ids[from]);
      playCue("pick");
    }
    const dx = Math.max(
      -from * spacing,
      Math.min(delta, (ids.length - 1 - from) * spacing),
    );
    const to = from + Math.round(dx / spacing);
    if (releasing) {
      cancel();
      if (to !== from) move(ids[from], to);
      else playCue("tap");
      return;
    }
    c.button.style.setProperty("--held-x", dx + "px");
    if (!gap || gap.to !== to) setGap({ from, to });
  }
  function interrupted(e: ReactPointer<HTMLButtonElement>) {
    if (held.current?.pointer === e.pointerId) cancel();
  }
  function bind(i: number) {
    const shift = !gap
      ? undefined
      : i === gap.from
        ? "held"
        : i > gap.from && i <= gap.to
          ? "left"
          : i < gap.from && i >= gap.to
            ? "right"
            : undefined;
    return {
      "data-shift": shift,
      onPointerDown: (e: ReactPointer<HTMLButtonElement>) => start(e, i),
      onPointerMove: (e: ReactPointer<HTMLButtonElement>) => track(e),
      onPointerUp: (e: ReactPointer<HTMLButtonElement>) => track(e, true),
      onPointerCancel: interrupted,
      onLostPointerCapture: interrupted,
      onClick: (e: React.MouseEvent<HTMLButtonElement>) => {
        if (held.current || (e.detail && ignoreClick.current)) return;
        select(ids[i]);
        playCue("pick");
      },
    };
  }
  return { bind, gap, held };
}
