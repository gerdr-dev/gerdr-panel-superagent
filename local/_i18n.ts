// Text people read that a function writes (card lines, errors a page shows, notices in shared data) in the computer's
// language, ctx.locale: stored text is shared by every device, so it can't follow one device's choice. Prompts to
// agents stay Chinese (they read either; the panel's skills are Chinese). A Gerdr before ctx.locale followed the
// system said "zh" always.
//
// The language is set once per function call by the entry point through setLang(ctx); helpers that have no ctx still
// read it. A pair at the call site keeps both texts in view.

let current: "zh" | "en" = "zh";

/** Take the language from ctx (call at the start of a callable function; harmless to call again). */
export function setLang(ctx: { locale?: string } | undefined) {
  current = ctx?.locale === "en" ? "en" : "zh";
}

export const lang = () => current;

/** The text for the computer's language; {name} placeholders filled from vars. */
export function L(zh: string, en: string, vars?: Record<string, string | number>): string {
  let s = current === "en" ? en : zh;
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(String(v));
  return s;
}
