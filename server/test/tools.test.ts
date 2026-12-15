import { describe, expect, it } from "vitest";
import { breaks, search } from "../src/knowledge.js";
import { buildSystemPrompt } from "../src/prompts.js";
import { runTaxTool } from "../src/tools.js";

describe("knowledge and tax tools", () => {
  it("loads all 534 entries", () => expect(breaks()).toHaveLength(534));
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
  });
});
