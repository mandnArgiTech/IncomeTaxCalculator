/** Tax-breaks catalogue (534 entries, TY 2026-27) and the FAST-DS 2026 guide. */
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
}

interface Catalogue {
  edition: string;
  reviewed: string;
  description: string;
  breaks: TaxBreak[];
}

let catalogueCache: Catalogue | undefined;
let fastDsCache: string | undefined;

export function catalogue(): Catalogue {
  catalogueCache ??= JSON.parse(fs.readFileSync(path.join(KNOWLEDGE_DIR, "breaks-complete.json"), "utf8"));
  return catalogueCache!;
}

export const breaks = () => catalogue().breaks;

export function fastDsGuide(): string {
  fastDsCache ??= fs.readFileSync(path.join(KNOWLEDGE_DIR, "fast-ds-2026.md"), "utf8");
  return fastDsCache!;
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
  }));
}

export const getBreak = (id: string) => breaks().find((b) => b.id === id);
