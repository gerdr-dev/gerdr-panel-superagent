import { ContextMenu } from "radix-ui";
import { ChevronRight } from "lucide-react";
import { type ComponentType, Fragment, type ReactNode, useEffect, useState } from "react";

export type RowMenuItem = { id: string; label: string; icon?: ReactNode; danger?: boolean; disabled?: boolean; confirm?: string; /** Where in a pane's ⋯ menu (Gerdr's CodeMenuItem) */ place?: "low" | "end"; onSelect?: () => void; children?: RowMenuItem[]; /** With `children`: unfolded when the menu opens */ open?: boolean };

// The size of Gerdr's own menus (its components/ui/dropdown-menu.tsx), on a phone too: they aren't enlarged there, and
// ours were once, which showed as soon as the two were seen side by side. Any other menu here takes this, not its own.
export const MENU_ITEM = "flex cursor-default items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-none select-none data-[highlighted]:bg-accent data-[disabled]:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0";

/**
 * An item that asks first when it has `confirm`: the first pick keeps the menu open and shows that text in red, the
 * second runs it; 3 seconds without one and it goes back. Same as Gerdr's own menus do with a panel's `confirm`.
 * `as`: the menu's item (ContextMenu.Item, DropdownMenu.Item).
 */
export function ConfirmItem({ as: Item, item: it }: { as: ComponentType<{ disabled?: boolean; className?: string; onSelect?: (e: Event) => void; children?: ReactNode }>; item: RowMenuItem }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const id = setTimeout(() => setArmed(false), 3000);
    return () => clearTimeout(id);
  }, [armed]);
  return (
    <Item
      disabled={it.disabled}
      onSelect={(e) => (it.confirm && !armed ? (e.preventDefault(), setArmed(true)) : it.onSelect?.())}
      className={`${MENU_ITEM} ${it.danger || armed ? "text-bad [&_svg]:text-bad" : "[&_svg]:text-muted-foreground"}`}
    >
      {it.icon} {armed ? it.confirm : it.label}
    </Item>
  );
}

/**
 * A right-click (a phone: long-press) menu for a row of ours, in the look of Gerdr's own row menus. For a task whose
 * conversation has no pane: Code's row, with Code's menu, isn't what draws it, and without this such a row looked
 * like its neighbours yet a right click on it did nothing. Portaled to the window (body): the row sits in Code's list,
 * outside the panel's own area.
 *
 * `items` is asked when the menu opens (what Gerdr says of the conversation, unread or not, is read then). An item with
 * `children` unfolds them under it in place, as Code's row menu does (更换 agent).
 */
export function RowMenu({ items, children }: { items: () => RowMenuItem[]; children: ReactNode }) {
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild>{children}</ContextMenu.Trigger>
      <ContextMenu.Portal>
        <Items items={items} />
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}

// Mounted only while the menu is open: `items` runs each time it opens
function Items({ items }: { items: () => RowMenuItem[] }) {
  const list = items();
  const [folds, setFolds] = useState<Record<string, boolean>>({});
  const isOpen = (it: RowMenuItem) => folds[it.id] ?? !!it.open;
  if (!list.length) return null;
  return (
    <ContextMenu.Content className="pointer-events-auto visible z-50 min-w-40 overflow-hidden rounded-lg border bg-popover p-1 text-popover-foreground shadow-md">
      {list.map((it) =>
        it.children?.length ? (
          <Fragment key={it.id}>
            <ContextMenu.Item disabled={it.disabled} onSelect={(e) => (e.preventDefault(), setFolds((v) => ({ ...v, [it.id]: !isOpen(it) })))} className={`${MENU_ITEM} [&_svg]:text-muted-foreground`}>
              {it.icon} {it.label}
              <ChevronRight className={`ml-auto transition-transform ${isOpen(it) ? "rotate-90" : ""}`} />
            </ContextMenu.Item>
            {isOpen(it) && (
              <div className="ml-3 border-l pl-1">
                {it.children.map((c) => (
                  <ContextMenu.Item key={c.id} disabled={c.disabled} onSelect={c.onSelect} className={`${MENU_ITEM} [&_svg]:text-muted-foreground`}>
                    {c.icon} {c.label}
                  </ContextMenu.Item>
                ))}
              </div>
            )}
          </Fragment>
        ) : (
          <ConfirmItem key={it.id} as={ContextMenu.Item} item={it} />
        ),
      )}
    </ContextMenu.Content>
  );
}
