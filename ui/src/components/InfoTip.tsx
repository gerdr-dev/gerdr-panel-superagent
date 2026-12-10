import clsx from "clsx";
import { Info } from "lucide-react";
import { useRef, useState } from "react";
import { Popover, PopoverArrow, PopoverContent, PopoverTrigger } from "./ui/popover";
import { L } from "../lib/i18n";

/**
 * An ⓘ with the rest of a description in a bubble: open while a mouse is over the icon or the bubble, a tap toggles
 * it. A Popover and not shadcn's Tooltip, as Radix's tooltip never opens from a tap (it ignores touch pointers,
 * doesn't open on the focus a tap gives and closes on click), and a phone has no hover (the person, 2026-12-07).
 * Drawn as Gerdr's tooltips are (@gerdr/chat's ui/tooltip: the rail's, inverted colours and an arrow), so it reads
 * as the same thing as the hints everywhere else in Gerdr.
 * Used after a setting's description (settings/Settings.tsx: Section, Row) in place of unfolding the text under the
 * row, which pushed the page down.
 */
export function InfoTip({ text, className }: { text: React.ReactNode; className?: string }) {
  const [open, setOpen] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const mouse = useRef(false);
  // A short grace on leaving, so the pointer can cross the gap from the icon into the bubble
  const hover = (on: boolean) => (e: React.PointerEvent) => {
    if (e.pointerType !== "mouse") return;
    clearTimeout(timer.current);
    if (on) setOpen(true);
    else timer.current = setTimeout(() => setOpen(false), 120);
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={L("详细说明", "Details")}
          className={clsx("inline-flex hover:text-foreground", open ? "text-foreground" : "text-muted-foreground/70", className)}
          onPointerEnter={hover(true)}
          onPointerLeave={hover(false)}
          // With a mouse, hovering already opened it: a click mustn't toggle it shut under the pointer
          onPointerDown={(e) => (mouse.current = e.pointerType === "mouse")}
          onClick={(e) => mouse.current && open && e.preventDefault()}
        >
          <Info className="size-3.5" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="start"
        sideOffset={6}
        collisionPadding={8}
        // Keeps the arrow off the bubble's rounded corner
        arrowPadding={8}
        // No focus moves either way: closing put focus back on the icon (a ring on it), and that focus landing
        // outside the next bubble, opened by moving straight from one ⓘ to another, closed that one at once
        onOpenAutoFocus={(e) => e.preventDefault()}
        onCloseAutoFocus={(e) => e.preventDefault()}
        onPointerEnter={hover(true)}
        onPointerLeave={hover(false)}
        className="w-fit max-w-72 rounded-md border-0 bg-foreground px-3 py-1.5 text-xs leading-relaxed text-balance text-background shadow-none"
      >
        {text}
        {/* Gerdr's tooltip arrow: a rounded square turned 45° and half tucked under the bubble. Radix's own SVG
            triangle drew a dark notch here, as the bubble's colour didn't reach its fill. */}
        <PopoverArrow className="size-2.5 translate-y-[calc(-50%_-_2px)] rotate-45 rounded-[2px] bg-foreground fill-foreground" />
      </PopoverContent>
    </Popover>
  );
}
