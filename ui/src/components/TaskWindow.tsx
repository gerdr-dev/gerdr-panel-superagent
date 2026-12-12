import { type ReactElement, useLayoutEffect, useRef, useState } from "react";

// Short groups scroll best with every row already painted. For long phone lists keep a light placeholder per
// task so the browser handles scroll anchoring and the heights of other groups. Never write scrollTop here.
export function taskWindow(rows: ReactElement[], current?: string) {
  if (rows.length <= 80 || !matchMedia("(max-width: 767.98px)").matches) return rows;
  return <TaskWindow rows={rows} current={current} />;
}

type Watch = (el: HTMLElement, update: (entry: IntersectionObserverEntry) => void) => () => void;

function TaskWindow({ rows, current }: { rows: ReactElement[]; current?: string }) {
  const [watch] = useState<Watch>((): Watch => {
    const updates = new Map<Element, (entry: IntersectionObserverEntry) => void>();
    let observer: IntersectionObserver | undefined;
    return (el, update) => {
      // The closed drawer is off screen. Observe relative to its scroller, not the viewport, so the first
      // screen and a screen either side of it are ready even before the first tap.
      observer ??= new IntersectionObserver(
        (entries) => {
          for (const entry of entries) updates.get(entry.target)?.(entry);
        },
        { root: el.closest("[data-code-slot]")?.parentElement, rootMargin: "800px 0px" },
      );
      updates.set(el, update);
      observer.observe(el);
      return () => {
        updates.delete(el);
        observer?.unobserve(el);
      };
    };
  });

  return rows.map((row, i) => (
    <WindowRow key={row.key} watch={watch} initial={i < 16} pinned={row.key === current}>
      {row}
    </WindowRow>
  ));
}

// Keep the current task (including its helpers) mounted even far outside the window: Code locates the selected
// row in the DOM to scroll it into view. On exit the observer gives us the last real height for free.
function WindowRow({ watch, initial, pinned, children }: { watch: Watch; initial: boolean; pinned: boolean; children: ReactElement }) {
  const box = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(initial ? 0 : 62);
  useLayoutEffect(
    () =>
      watch(box.current!, (entry) => {
        // Search hides the slot with display:none. Do not forget the row height or drop the visible rows.
        if (entry.boundingClientRect.height) setHeight(entry.isIntersecting ? 0 : entry.boundingClientRect.height);
      }),
    [watch],
  );
  const show = pinned || !height;
  return (
    <div ref={box} style={show ? undefined : { height }}>
      {show && children}
    </div>
  );
}
