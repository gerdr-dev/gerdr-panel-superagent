import clsx from "clsx";
import { Check } from "lucide-react";
import { useState } from "react";
import { GROUP_ICONS } from "../lib/groupIcons";
import { L } from "../lib/i18n";
import { isSubmitEnter } from "../lib/utils";
import { GroupIcon } from "./GroupIcon";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogTitle } from "./ui/dialog";

/** The name and icon of a group of the person's own: a new one, or `name` changed. A new one can be let go from the start; off unless ticked, as a group is often only for sorting. */
export function GroupNameDialog({ name = "", icon: had = GROUP_ICONS[0], onSave, onClose }: { name?: string; icon?: string; onSave: (g: { name: string; icon: string; letgo: boolean }) => void; onClose: () => void }) {
  const [value, setValue] = useState(name);
  const [icon, setIcon] = useState<string>(had);
  const [letgo, setLetgo] = useState(false);
  const save = () => {
    const v = value.trim();
    if (!v) return;
    onClose();
    if (v !== name || icon !== had) onSave({ name: v, icon, letgo });
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent aria-describedby={undefined} className="flex w-full flex-col gap-3 p-4 sm:max-w-sm">
        <DialogTitle className="text-[13px] leading-5 font-medium">{name ? L("分组的名字和图标", "Group name and icon") : L("新建分组", "New group")}</DialogTitle>
        <input
          autoFocus
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => isSubmitEnter(e) && save()}
          placeholder={L("比如：运营", "E.g. Operations")}
          className="h-8 w-full rounded-md border bg-background px-2 text-[13px] outline-none focus:ring-2 focus:ring-ring max-md:text-[16px]"
        />
        <div role="radiogroup" aria-label={L("图标", "Icon")} className="grid grid-cols-8 gap-1">
          {GROUP_ICONS.map((k) => (
            <button
              key={k}
              type="button"
              role="radio"
              aria-checked={k === icon}
              aria-label={k}
              onClick={() => setIcon(k)}
              className={clsx("flex h-8 items-center justify-center rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring max-md:h-10", k === icon ? "bg-accent text-foreground ring-1 ring-brand/60 ring-inset" : "text-muted-foreground hover:bg-accent/60 hover:text-foreground")}
            >
              <GroupIcon icon={k} className="size-4" />
            </button>
          ))}
        </div>
        {!name && <p className="text-[12px] leading-[18px] text-muted-foreground">{L("把任务放到一起，单独列成一组", "Keeps tasks together, listed as a group of their own")}</p>}
        {!name && (
          <label className="relative flex items-start gap-2 text-[13px] leading-5">
            {/* Drawn here: the browser's own box is a bright square, heavy beside 13px text on the dark theme */}
            <input type="checkbox" className="peer sr-only" checked={letgo} onChange={(e) => setLetgo(e.target.checked)} />
            <span className={clsx("mt-[3px] flex size-3.5 shrink-0 items-center justify-center rounded-[4px] border peer-focus-visible:ring-2 peer-focus-visible:ring-ring", letgo ? "border-brand bg-brand text-background" : "border-muted-foreground/50")}>
              {letgo && <Check className="size-2.5" strokeWidth={3.5} />}
            </span>
            <span className="min-w-0">
              Let it go
              <span className="block text-[12px] leading-[18px] text-muted-foreground">{L("放进来的任务自己拍板、直接发消息，不问你", "Tasks put in it decide and send messages without asking you")}</span>
            </span>
          </label>
        )}
        <Button size="sm" className="self-end" disabled={!value.trim()} onClick={save}>
          {name ? L("保存", "Save") : L("新建", "Create")}
        </Button>
      </DialogContent>
    </Dialog>
  );
}
