// The icons a group of the person's own may have (components/GroupIcon.tsx draws them). Few on purpose: enough to tell
// groups apart at a glance, one look to pick from. The first is what a group has until one is picked.
//
// Pure: local/groups.ts checks against it too.

export const GROUP_ICONS = ["folder", "check", "clock", "eye", "star", "flag", "bookmark", "pin", "rocket", "code", "bug", "palette", "video", "megaphone", "chat", "idea"] as const;
export type GroupIconKey = (typeof GROUP_ICONS)[number];
