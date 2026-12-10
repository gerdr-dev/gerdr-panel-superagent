import * as core from "@gerdr/core";

/**
 * Text the panel stores for people is a key and variables (local/_i18n.ts), and the functions a page calls hand it
 * over as sentences already, in the page's language. One that slips through as `{ key, vars }` (a function returning
 * stored data as it is) is made a sentence here with Gerdr's sayText, so it is never drawn as an object. Namespace
 * import: a Gerdr from before sayText still loads the page.
 */
export function txt(v: unknown): string {
  if (typeof v === "string") return v;
  if (v == null) return "";
  const say = (core as { sayText?: (t: unknown, fallback?: string) => string }).sayText;
  return typeof say === "function" ? say(v, "") : "";
}
