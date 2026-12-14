// Two kinds of text for people, by who reads it and when:
//
// - Said now (what a function returns to the page that called it, an error it throws): L("中文", "English"), in
//   ctx.locale, the calling page's language (else the computer's). The pair at the call site keeps both in view.
// - Stored for later (activity lines, notes, how a wait ended, reasons in 去向, fold lines, inbox items): read by every
//   device, each in its own language, so it is stored as a key and variables, T("superagent.x", { … }), never a
//   sentence. The sentences are in i18n/zh.json and i18n/en.json (Gerdr reads the same files for foldText and an inbox
//   item's titleText / bodyText). say() makes the sentence where the text leaves a function: sayAll on what a page
//   gets, say() where it goes into an agent's message. Data written before 2026-12-10 holds plain sentences: they pass
//   through as they are.
//
// Text only agents read (the secretary's brief, the messages that wake a worker or the secretary, instructions in tool
// results, errors only agents trigger) is plain English, never a pair: models read English fine, and one language keeps
// it in step with the panel's skills, which are English. What agents write for people is in the user's language: the
// secretary's brief says which (lang()).
//
// The language is set once per function call by the entry point through setLang(ctx); helpers that have no ctx still
// read it.

import zh from "../i18n/zh.json";
import en from "../i18n/en.json";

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

export type KeyText = { key: string; vars?: Record<string, string | number | KeyText> };
/** Stored text for people: a key (new data) or a sentence (data from before, or a person's / agent's own words). */
export type Text = string | KeyText;

const dicts: Record<"zh" | "en", Record<string, string>> = { zh, en } as any;

/** A stored text: `key` from i18n/*.json, its {name} placeholders filled from vars (which may be keys too). */
export function T(key: string, vars?: KeyText["vars"]): KeyText {
  if (!(key in dicts.zh)) throw new Error(`i18n: no key ${key}`);
  return vars ? { key, vars } : { key };
}

export function isKey(v: unknown): v is KeyText {
  return !!v && typeof v === "object" && typeof (v as KeyText).key === "string" && (v as KeyText).key.startsWith("superagent.");
}

/** The sentence of a stored text, in the current language (or `l`). A plain string is returned as it is. */
export function say(t: Text | undefined | null, l: "zh" | "en" = current): string {
  if (t == null) return "";
  if (typeof t === "string") return t;
  if (!isKey(t)) return String(t);
  let s = dicts[l][t.key] ?? dicts.zh[t.key] ?? t.key;
  if (t.vars) for (const [k, v] of Object.entries(t.vars)) s = s.split(`{${k}}`).join(typeof v === "object" ? say(v, l) : String(v));
  return s;
}

/** `v` with every stored text in it made a sentence (what a function hands a page or an agent). Copies; `v` stays. */
export function sayAll<V>(v: V): V {
  if (Array.isArray(v)) return v.map(sayAll) as V;
  if (!v || typeof v !== "object") return v;
  if (isKey(v)) return say(v) as V;
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v)) out[k] = sayAll(x);
  return out as V;
}

/** Gerdr's send options for a fold line given as stored text: the sentence plus its key, so each device shows its own. */
export function foldOpts(fold: Text | false | undefined): { fold?: string; foldText?: KeyText; show?: boolean } {
  if (fold === false) return { show: true };
  if (fold == null || fold === "") return {};
  return typeof fold === "string" ? { fold } : { fold: say(fold), foldText: fold };
}
