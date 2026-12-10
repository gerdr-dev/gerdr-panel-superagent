/**
 * The page's language: Gerdr's interface language on this device. Fixed for the life of the page (Gerdr reloads it
 * when the language changes), so it is read once.
 *
 * Read from <html lang> (Gerdr sets it, and the page shares Gerdr's document) rather than `locale()` from
 * @gerdr/core: lib files that local functions import too (settings.ts → repoColor.ts) reach this file, and local
 * bundles can't resolve @gerdr/core. Outside a page (no document) and on a Gerdr from before it set the attribute,
 * Chinese, which is all those were.
 */
export const lang: "zh" | "en" =
  typeof document !== "undefined" && document.documentElement.lang.toLowerCase().startsWith("en") ? "en" : "zh";

export const isZh = lang === "zh";

/**
 * A text in both languages, the one for this device returned. Kept as a pair at the call site (no key table) so both
 * are in view and edited together; {name} placeholders are filled from vars.
 */
export function L(zh: string, en: string, vars?: Record<string, string | number>): string {
  let s = isZh ? zh : en;
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(String(v));
  return s;
}
