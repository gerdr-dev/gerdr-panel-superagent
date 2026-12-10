import { SessionChat, toast } from "@gerdr/core";
import { useEffect, useState } from "react";
import { run } from "../../lib/gerdr";
import { L } from "../../lib/i18n";

// A part (ui.json "parts"): the secretary's conversation alone, for a block of a composed panel (the person, 2026-12-08:
// the secretary on the right of another screen). Its main conversation, started if there is none, as its row opens it.
export default function SecretaryPart() {
  const [main, setMain] = useState<string>();
  useEffect(() => {
    run<{ main: string }>("secretary.open", {}).then(
      (r) => setMain(r.main),
      (e) => toast.error(String(e?.message ?? e)),
    );
  }, []);
  if (!main) return <div className="p-4 text-[12px] text-muted-foreground">{L("秘书在准备…", "The secretary is getting ready…")}</div>;
  return <SessionChat id={main} className="h-full" />;
}
