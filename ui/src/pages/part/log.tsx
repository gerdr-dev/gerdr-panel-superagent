import Log from "../../settings/Log";
import { run } from "../../lib/gerdr";
import { showInCode } from "../../lib/view";

// A part (ui.json "parts"): 去向, every outside message and where it went, on its own for a block of a composed panel.
// A task it names opens that task's conversation, as from the settings sheet.
export default function LogPart() {
  const toTask = (id: string) => run<{ session?: string }>("tasks.get", { id }).then(({ session }) => session && showInCode(session), () => {});
  return (
    <div className="h-full min-h-0 overflow-y-auto overscroll-y-contain px-3 py-2">
      <Log onTask={(id) => void toTask(id)} />
    </div>
  );
}
