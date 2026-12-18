/**
 * 外面来的每条消息去了哪
 * @title 去向
 * @en Log — Where each message from outside went
 * @order 3
 */
import Log from "../../settings/Log";
import { run } from "../../lib/gerdr";
import { showInCode } from "../../lib/view";

// A part (Gerdr lists every file in pages/part/, shown by the comment heading it): 去向, every outside message and where it went, on its own for a block of a composed panel.
// A task it names opens that task's conversation, as from the settings sheet.
export default function LogPart() {
  const toTask = (id: string) => run<{ session?: string }>("tasks.get", { id }).then(({ session }) => session && showInCode(session), () => {});
  return (
    <div className="h-full min-h-0 overflow-y-auto overscroll-y-contain px-3 py-2">
      <Log onTask={(id) => void toTask(id)} />
    </div>
  );
}
