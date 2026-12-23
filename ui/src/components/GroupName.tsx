import { useState } from "react";
import { L } from "../lib/i18n";
import { isSubmitEnter } from "../lib/utils";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogTitle } from "./ui/dialog";

/** Names a group of the person's own: a new one, or `name` renamed. */
export function GroupNameDialog({ name = "", onSave, onClose }: { name?: string; onSave: (name: string) => void; onClose: () => void }) {
  const [value, setValue] = useState(name);
  const save = () => {
    const v = value.trim();
    if (!v) return;
    onClose();
    if (v !== name) onSave(v);
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent aria-describedby={undefined} className="flex w-full flex-col gap-3 p-4 sm:max-w-xs">
        <DialogTitle className="text-[13px] leading-5 font-medium">{name ? L("重命名分组", "Rename group") : L("新建分组", "New group")}</DialogTitle>
        <input
          autoFocus
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => isSubmitEnter(e) && save()}
          placeholder={L("比如：运营", "E.g. Operations")}
          className="h-8 w-full rounded-md border bg-background px-2 text-[13px] outline-none focus:ring-2 focus:ring-ring max-md:text-[16px]"
        />
        {!name && <p className="text-[12px] leading-[18px] text-muted-foreground">{L("放长期的对话：不算在「进行中」里，位置固定，不用验收", "For conversations that go on for good: not counted in In progress, kept in place, nothing to review")}</p>}
        <Button size="sm" className="self-end" disabled={!value.trim()} onClick={save}>
          {name ? L("保存", "Save") : L("新建", "Create")}
        </Button>
      </DialogContent>
    </Dialog>
  );
}
