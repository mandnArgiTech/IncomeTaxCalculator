/** Tools Claude can call. They run locally; credentials never pass through them. */
import type Anthropic from "@anthropic-ai/sdk";
import { Ajv } from "ajv";
import { getBreak, search } from "./knowledge.js";
import { applyUpdate, loadDraft, SECTIONS, summarize, type DraftUpdate } from "./returns.js";
import { compareRegimes, computeTax, type TaxInput } from "./taxCalc.js";

type Tool = Anthropic.Beta.BetaTool;
const money = { type: "number", minimum: 0 } as const;

export const TAX_TOOLS: Tool[] = [
  {
    name: "search_tax_breaks",
    description:
      "Keyword search over the 534-entry catalogue of tax breaks for tax year 2026-27 (deductions, exemptions, rebates, special rates, filing provisions, FAST-DS). Returns brief matches; call get_tax_break for the full entry.",
    input_schema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Words to search, e.g. 'house rent', '80C', 'foreign tax credit', 'section 156'." },
        regime: { type: "string", enum: ["any", "old", "new", "both", "special", "check"] },
        category: { type: "string", description: "Optional category id, e.g. salary, investing, abroad, equity, home, health." },
        limit: { type: "integer", minimum: 1, maximum: 25 },
      },
      required: ["query"],
      additionalProperties: false,
    },
    eager_input_streaming: true,
  },
  {
    name: "get_tax_break",
    description: "Full catalogue entry for one tax break: eligibility, limits, action, timing, sources and verification status.",
    input_schema: {
      type: "object",
      properties: { id: { type: "string", description: "Entry id from the index or a search result." } },
      required: ["id"],
      additionalProperties: false,
    },
    eager_input_streaming: true,
  },
  {
    name: "compute_income_tax",
    description:
      "Deterministic tax computation for an individual for tax year 2026-27 under the old and/or new regime: slabs, standard deduction, rebate and marginal relief, special rates on capital gains, surcharge with marginal relief, and 4% cess. All amounts in rupees for the year. Use regime 'compare' to get both and the cheaper one. Does not model losses brought forward, agricultural income, AMT or foreign tax credit; account for those separately.",
    input_schema: {
      type: "object",
      properties: {
        regime: { type: "string", enum: ["compare", "new", "old"] },
        salary: { ...money, description: "Taxable salary before standard deduction (after exempt allowances), including RSU/ESPP perquisites." },
        other_income: { ...money, description: "Interest, net rental income and other slab-rate income (excluding dividends)." },
        dividends: { ...money, description: "Indian and foreign dividends, gross, in rupees." },
        stcg_equity: { ...money, description: "Short-term gains on listed Indian equity / equity funds taxed at 20%." },
        ltcg_equity: { ...money, description: "Long-term gains on listed Indian equity / equity funds (12.5% above Rs 1.25 lakh)." },
        ltcg_other: { ...money, description: "Other long-term gains at 12.5%, e.g. foreign shares or RSUs held over 24 months." },
        deductions_old: { ...money, description: "Total old-regime deductions and exemptions not already removed from salary (80C-type, 80D-type, HRA, home-loan interest, etc.)." },
        deductions_new: { ...money, description: "Deductions allowed in the new regime, e.g. employer NPS contribution." },
        age: { type: "integer", minimum: 0, maximum: 120 },
        resident: { type: "boolean" },
      },
      required: ["regime"],
      additionalProperties: false,
    },
    eager_input_streaming: true,
  },
];

const ajv = new Ajv({ allErrors: false });
const validators = new Map<string, ReturnType<typeof ajv.compile>>();

/** Validate a tool's input against its schema; throws with a readable message. */
export function validateInput(tool: Tool, input: unknown): Record<string, unknown> {
  let v = validators.get(tool.name);
  if (!v) {
    v = ajv.compile(tool.input_schema);
    validators.set(tool.name, v);
  }
  if (!v(input)) {
    const e = v.errors?.[0];
    throw new Error(`Invalid input: ${e?.instancePath || "input"} ${e?.message ?? ""}`.trim());
  }
  return input as Record<string, unknown>;
}

export function runTaxTool(name: string, args: Record<string, unknown>): string {
  const tool = TAX_TOOLS.find((t) => t.name === name);
  if (!tool) throw new Error(`Unknown tool ${name}`);
  validateInput(tool, args);
  if (name === "search_tax_breaks") {
    const hits = search(String(args.query), args.regime as string | undefined, args.category as string | undefined, (args.limit as number) ?? 8);
    return hits.length ? JSON.stringify(hits) : "No matching entries. Try other words or the legacy section number.";
  }
  if (name === "get_tax_break") {
    const entry = getBreak(String(args.id));
    if (!entry) throw new Error(`No entry with id ${JSON.stringify(args.id)}`);
    return JSON.stringify(entry);
  }
  const { regime, ...fields } = args;
  const input = fields as Partial<TaxInput>;
  return JSON.stringify(regime === "compare" ? compareRegimes(input) : computeTax(input, regime as "new" | "old"));
}

// ---------------------------------------------------------------- return preparation


const sectionDocs = Object.entries(SECTIONS)
  .map(([k, v]) => `${k} (${v.schedule}): ${v.columns.map(([c]) => c).join(", ")}`)
  .join("\n");

export const RETURN_TOOLS: Tool[] = [
  {
    name: "get_return_draft",
    description:
      "Read the taxpayer's return draft for a tax year (e.g. '2026-27'), with the computed tax under both regimes, the suggested ITR form, the balance payable or refundable, and automatic checks. Read it before changing a draft and after each change.",
    input_schema: {
      type: "object",
      properties: { tax_year: { type: "string", pattern: "^\\d{4}-\\d{2}$" } },
      required: ["tax_year"],
      additionalProperties: false,
    },
    eager_input_streaming: true,
  },
  {
    name: "update_return_draft",
    description:
      "Write to the taxpayer's return draft. Either set top-level fields (residential_status, age, itr_form, regime, notes, form_67), or replace or append the rows of one section. Amounts in rupees as numbers. Put the document and page each figure came from in the row's 'source'. Sections and their columns:\n" +
      sectionDocs +
      "\ncapital_gains.type is one of stcg_equity (Indian listed equity, 20%), ltcg_equity (Indian listed equity, 12.5% above Rs 1.25 lakh), stcg_other (slab rate, e.g. foreign shares held up to 24 months), ltcg_other (12.5%, e.g. foreign shares held over 24 months). deductions.regime is old, new or both.",
    input_schema: {
      type: "object",
      properties: {
        tax_year: { type: "string", pattern: "^\\d{4}-\\d{2}$" },
        section: { type: "string", enum: Object.keys(SECTIONS) },
        mode: { type: "string", enum: ["replace", "append"] },
        rows: {
          type: "array",
          items: { type: "object", additionalProperties: { type: ["string", "number", "boolean", "null"] } },
        },
        fields: {
          type: "object",
          properties: {
            residential_status: { type: "string", enum: ["resident", "rnor", "non-resident", ""] },
            age: { type: ["integer", "null"], minimum: 0, maximum: 120 },
            itr_form: { type: "string" },
            regime: { type: "string", enum: ["new", "old", ""] },
            notes: { type: "string" },
            form_67: {
              type: "object",
              properties: { required: { type: ["boolean", "null"] }, notes: { type: "string" } },
              additionalProperties: false,
            },
          },
          additionalProperties: false,
        },
      },
      required: ["tax_year"],
      additionalProperties: false,
    },
    eager_input_streaming: true,
  },
];

export function runReturnTool(name: string, args: Record<string, unknown>): string {
  const tool = RETURN_TOOLS.find((t) => t.name === name);
  if (!tool) throw new Error(`Unknown tool ${name}`);
  validateInput(tool, args);
  const year = String(args.tax_year);
  if (name === "update_return_draft") applyUpdate(args as unknown as DraftUpdate);
  const draft = loadDraft(year);
  return JSON.stringify({ draft, summary: summarize(draft) });
}
