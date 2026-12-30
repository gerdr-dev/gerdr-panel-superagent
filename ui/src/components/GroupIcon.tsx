import { Bookmark, Bug, CircleDotDashed, Clock, Code, Eye, Flag, Folder, Lightbulb, type LucideIcon, Megaphone, MessageCircle, Palette, Pin, Rocket, Star, Video } from "lucide-react";
import type { GroupIconKey } from "../lib/groupIcons";

// `check` is the mark 待验收 had
const ICONS: Record<GroupIconKey, LucideIcon> = {
  folder: Folder,
  check: CircleDotDashed,
  clock: Clock,
  eye: Eye,
  star: Star,
  flag: Flag,
  bookmark: Bookmark,
  pin: Pin,
  rocket: Rocket,
  code: Code,
  bug: Bug,
  palette: Palette,
  video: Video,
  megaphone: Megaphone,
  chat: MessageCircle,
  idea: Lightbulb,
};

/** A group's icon; a folder until one is picked (or for one this version doesn't know). */
export function GroupIcon({ icon, className }: { icon?: string; className?: string }) {
  const Icon = ICONS[icon as GroupIconKey] ?? Folder;
  return <Icon className={className} />;
}
