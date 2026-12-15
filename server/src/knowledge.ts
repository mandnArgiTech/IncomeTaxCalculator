/** Tax-breaks catalogue (534 enriched entries, TY 2026-27), tax calendar and the FAST-DS 2026 guide. */
import fs from "node:fs";
import path from "node:path";
import { KNOWLEDGE_DIR } from "./config.js";

export interface TaxBreak {
  id: string;
  title: string;
  category?: string;
  regime?: string;
  kind?: string;
  legacy?: string;
  section?: string;
  amount?: string;
  label?: string;
  summary?: string;
  eligibility?: string;
  action?: string;
  timing?: string;
  sources?: Array<{ title: string; url: string }>;
  situations?: string[];
  url?: string;
  source_status?: string;
  verification?: string;
  worth?: string;
  worth_up_to?: number | null;
  worth_basis?: string;
  deadline?: string | null;
  deadline_words?: string;
  steps?: Array<{ step: string; detail: string }>;
  what_you_need?: string[];
  watch_out?: string[];
  /** "specific": written for this entry from official text. "general": assembled from the entry's own fields, not separately verified. */
  guidance_level?: "specific" | "general";
  guidance_note?: string;
  official_update?: unknown;
  /** "indian-stocks" for entries about Indian shares, funds and trading. */
  topic?: string;
}

export interface CalendarEvent {
  date: string;
  title: string;
  detail: string;
  who: string;
  tax_year: string;
  sources: Array<{ title: string; url: string }>;
  origin: string;
  verification: string;
}

interface Calendar {
  name: string;
  compiled: string;
  note: string;
  events: CalendarEvent[];
}

interface Catalogue {
  edition: string;
  reviewed: string;
  description: string;
  breaks: TaxBreak[];
}

let catalogueCache: Catalogue | undefined;
let fastDsCache: string | undefined;
let calendarCache: Calendar | undefined;

export function catalogue(): Catalogue {
  catalogueCache ??= JSON.parse(fs.readFileSync(path.join(KNOWLEDGE_DIR, "breaks-enriched.json"), "utf8"));
  return catalogueCache!;
}

export const breaks = () => catalogue().breaks;

let stocksCache: string | undefined;
/** Rules for Indian shares, mutual funds and trading (knowledge/indian-stocks-2026.md). */
export function indianStocksGuide(): string {
  stocksCache ??= fs.readFileSync(path.join(KNOWLEDGE_DIR, "indian-stocks-2026.md"), "utf8");
  return stocksCache!;
}

export function fastDsGuide(): string {
  fastDsCache ??= fs.readFileSync(path.join(KNOWLEDGE_DIR, "fast-ds-2026.md"), "utf8");
  return fastDsCache!;
}

export function taxCalendar(): Calendar {
  calendarCache ??= JSON.parse(fs.readFileSync(path.join(KNOWLEDGE_DIR, "tax-calendar.json"), "utf8"));
  return calendarCache!;
}

/** Stable id for a calendar event (date plus position), used for dismissed reminders. */
export const eventId = (e: CalendarEvent, i: number) => `${e.date}-${i}`;

/** One line per event for the system prompt. */
export function calendarIndex(): string {
  return taxCalendar()
    .events.map((e) => `${e.date} | ${e.title} | ${e.who} | ${e.detail}`)
    .join("\n");
}

/** iCalendar file with reminders a week and a day before each date. */
export function calendarIcs(skip: Set<string> = new Set()): string {
  const esc = (t: string) => t.replace(/\\/g, "\\\\").replace(/([,;])/g, "\\$1").replace(/\n/g, "\\n");
  const fold = (line: string) => line.match(/.{1,73}/gu)!.join("\r\n ");
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//CA Assistant//India tax calendar//EN", "CALSCALE:GREGORIAN", "X-WR-CALNAME:India income tax dates"];
  taxCalendar().events.forEach((e, i) => {
    const id = eventId(e, i);
    if (skip.has(id)) return;
    const d = e.date.replaceAll("-", "");
    const src = e.sources.map((s) => s.url).join(" ");
    lines.push(
      "BEGIN:VEVENT",
      `UID:${id}@ca-assistant`,
      "DTSTAMP:20261215T000000Z",
      `DTSTART;VALUE=DATE:${d}`,
      fold(`SUMMARY:${esc(e.title)}`),
      fold(`DESCRIPTION:${esc(`${e.detail} Who: ${e.who}. ${src ? "Source: " + src : ""}`)}`),
      ...[["P7D", "in a week"], ["P1D", "tomorrow"]].flatMap(([t, w]) => [
        "BEGIN:VALARM", "ACTION:DISPLAY", `TRIGGER:-${t}`, fold(`DESCRIPTION:${esc(`${e.title} is due ${w}`)}`), "END:VALARM",
      ]),
      "END:VEVENT",
    );
  });
  lines.push("END:VCALENDAR");
  return lines.join("\r\n") + "\r\n";
}

/** One line per entry for the system prompt: id | title | regime | section (old section). */
export function catalogueIndex(): string {
  return breaks()
    .map((b) => `${b.id} | ${b.title} | ${b.regime} | ${b.section}${b.legacy ? ` (old ${b.legacy})` : ""}`)
    .join("\n");
}

const SEARCH_FIELDS: Record<string, number> = {
  title: 5, id: 3, section: 4, legacy: 4, summary: 2, eligibility: 1, action: 1, amount: 1, label: 1, category: 1,
};

const tokens = (text: string) => text.toLowerCase().split(/[^a-z0-9()]+/).filter(Boolean);

export interface BreakBrief {
  id: string;
  title: string;
  regime?: string;
  section?: string;
  legacy_section?: string;
  amount?: string;
  summary?: string;
  worth?: string;
  deadline?: string | null;
  guidance_level?: string;
}

export function search(query: string, regime?: string, category?: string, limit = 8): BreakBrief[] {
  const q = tokens(query);
  const phrase = query.toLowerCase().trim();
  const scored: Array<[number, TaxBreak]> = [];
  for (const b of breaks()) {
    if (regime && regime !== "any" && b.regime !== regime && b.regime !== "both") continue;
    if (category && category !== "all" && b.category !== category) continue;
    let score = 0;
    for (const [field, weight] of Object.entries(SEARCH_FIELDS)) {
      const value = String((b as unknown as Record<string, unknown>)[field] ?? "").toLowerCase();
      if (!value) continue;
      if (phrase && value.includes(phrase)) score += 3 * weight;
      const fieldTokens = new Set(tokens(value));
      score += weight * q.filter((t) => fieldTokens.has(t)).length;
    }
    const situations = (b.situations ?? []).join(" ");
    score += q.filter((t) => situations.includes(t)).length;
    if (score > 0) scored.push([score, b]);
  }
  scored.sort((a, b) => b[0] - a[0]);
  return scored.slice(0, Math.max(1, Math.min(limit, 25))).map(([, b]) => ({
    id: b.id,
    title: b.title,
    regime: b.regime,
    section: b.section,
    legacy_section: b.legacy,
    amount: b.amount,
    summary: b.summary,
    worth: b.worth,
    deadline: b.deadline,
    guidance_level: b.guidance_level,
  }));
}

export const getBreak = (id: string) => breaks().find((b) => b.id === id);
