import { usePanelPlace } from "../lib/view";
import TasksPart from "./part/tasks";

// The panel has no page of its own to look at: it shows in Code (layout.tsx), and what's behind it (settings, where
// outside messages went…) is a sheet over this empty page. The board Superagent has was taken out (2026-11-24, the
// person: 「我不想有看板」): the tasks are the rows in Code's list.
// Dropped whole into another panel's split (usePanelPlace), the page is the task list: this empty page was a black
// pane there (the person, 2026-12-16).
export default function Index() {
  return usePanelPlace() ? <TasksPart /> : null;
}
