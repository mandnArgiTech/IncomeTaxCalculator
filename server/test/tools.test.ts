import { describe, expect, it } from "vitest";
import { breaks, calendarIcs, search, taxCalendar } from "../src/knowledge.js";
import { buildSystemPrompt } from "../src/prompts.js";
import { runTaxTool } from "../src/tools.js";

describe("knowledge and tax tools", () => {
  it("loads all 569 entries, 46 on Indian stocks, with unique ids", () => {
    expect(breaks()).toHaveLength(569);
    expect(new Set(breaks().map((b) => b.id)).size).toBe(569);
    expect(breaks().filter((b) => b.topic === "indian-stocks")).toHaveLength(46);
  });
  it("puts the Indian stocks guide in the system prompt", () => {
    const p = buildSystemPrompt();
    expect(p).toContain("<indian_stocks_guide>");
    expect(p).toContain("Section 196");
  });
  it("every entry is enriched and marked specific or general", () => {
    for (const b of breaks()) {
      expect(["specific", "general"]).toContain(b.guidance_level);
      expect(Array.isArray(b.steps) && Array.isArray(b.what_you_need) && Array.isArray(b.watch_out)).toBe(true);
    }
    expect(breaks().filter((b) => b.guidance_level === "specific").length).toBeGreaterThan(0);
    const hit = search("standard deduction")[0];
    expect(hit.guidance_level).toBe("specific");
    expect(hit.worth).toBeTruthy();
  });
  it("loads the tax calendar and builds an .ics with reminders", () => {
    const events = taxCalendar().events;
    expect(events.length).toBeGreaterThanOrEqual(15);
    expect(events.every((e) => /^\d{4}-\d{2}-\d{2}$/.test(e.date))).toBe(true);
    const ics = calendarIcs();
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(events.length);
    expect(ics).toContain("TRIGGER:-P7D");
    expect(ics).toContain("TRIGGER:-P1D");
    expect(calendarIcs(new Set([`${events[0].date}-0`])).match(/BEGIN:VEVENT/g)).toHaveLength(events.length - 1);
    for (const line of ics.split("\r\n")) expect(line.length).toBeLessThanOrEqual(75);
  });
  it("finds the standard deduction", () => {
    const hits = JSON.parse(runTaxTool("search_tax_breaks", { query: "standard deduction" }));
    expect(hits[0].id).toBe("standard-deduction");
  });
  it("finds entries by old section number", () => expect(search("80C")[0].id).toBe("section-80c"));
  it("returns a full entry and rejects unknown ids", () => {
    expect(JSON.parse(runTaxTool("get_tax_break", { id: "standard-deduction" })).section).toBe("Section 19(1)");
    expect(() => runTaxTool("get_tax_break", { id: "nope" })).toThrow();
  });
  it("validates calculator input", () => {
    expect(["new", "old"]).toContain(JSON.parse(runTaxTool("compute_income_tax", { regime: "compare", salary: 1_500_000 })).better_regime);
    expect(() => runTaxTool("compute_income_tax", { regime: "compare", salary: -5 })).toThrow(/Invalid input/);
    expect(() => runTaxTool("compute_income_tax", { regime: "compare", bogus: 1 })).toThrow(/Invalid input/);
  });
  it("system prompt is stable and includes FAST-DS", () => {
    const a = buildSystemPrompt();
    expect(a).toBe(buildSystemPrompt());
    expect(a).toContain("31 December 2026");
    expect(a).toContain("<tax_calendar");
    expect(a).toContain("Return due date: most individuals");
  });
});
