/**
 * Return preparation: a structured draft of one year's income-tax return,
 * filled in by the assistant from the taxpayer's documents and editable in the
 * app, plus deterministic checks and the tax computation.
 *
 * Drafts are stored encrypted in DATA_DIR/returns/<tax-year>.enc.
 */
import fs from "node:fs";
import path from "node:path";
import { DATA_DIR } from "./config.js";
import { computeTax, type TaxInput } from "./taxCalc.js";
import { readJson, writeJson } from "./vault.js";

const RETURNS_DIR = () => path.join(DATA_DIR, "returns");

export type Row = Record<string, string | number | boolean | null>;

/** Sections of the draft. Each list section is a table of rows. */
export const SECTIONS: Record<string, { title: string; schedule: string; columns: Array<[key: string, label: string]> }> = {
  salary: {
    title: "Salary",
    schedule: "Schedule S",
    columns: [
      ["employer", "Employer"], ["gross_salary", "Gross salary (incl. perquisites)"], ["rsu_perquisite", "of which RSU/ESPP perquisite"],
      ["exempt_allowances", "Exempt allowances"], ["professional_tax", "Professional tax"], ["tds", "TDS"], ["source", "Source"],
    ],
  },
  house_property: {
    title: "House property",
    schedule: "Schedule HP",
    columns: [["property", "Property"], ["type", "Self-occupied / let out"], ["rent", "Rent received"], ["municipal_tax", "Municipal tax"], ["interest", "Home-loan interest"], ["source", "Source"]],
  },
  capital_gains: {
    title: "Capital gains",
    schedule: "Schedule CG / 112A",
    columns: [
      ["asset", "Asset"], ["country", "Country"], ["acquired", "Acquired"], ["sold", "Sold"], ["type", "Type"],
      ["sale_value", "Sale value (Rs)"], ["cost", "Cost (Rs)"], ["gain", "Gain (Rs)"], ["source", "Source"],
    ],
  },
  schedule_112a: {
    title: "Listed equity sold long-term (share by share)",
    schedule: "Schedule 112A",
    columns: [
      ["isin", "ISIN"], ["name", "Share / fund"], ["qty", "Quantity"], ["sale_value", "Sale value (Rs)"], ["actual_cost", "Actual cost (Rs)"],
      ["fmv_2018", "FMV 31 Jan 2018 (Rs)"], ["cost", "Cost used (Rs)"], ["expenses", "Transfer expenses (Rs)"], ["gain", "Gain (Rs)"],
    ],
  },
  trading_business: {
    title: "Trading: intraday and F&O",
    schedule: "Schedule BP (ITR-3)",
    columns: [
      ["nature", "Speculative (intraday) / non-speculative (F&O)"], ["turnover", "Turnover (Rs)"], ["profit", "Gross profit (Rs)"],
      ["expenses", "Expenses (Rs)"], ["net", "Net profit or loss (Rs)"], ["source", "Source"],
    ],
  },
  other_sources: {
    title: "Other sources (interest, dividends)",
    schedule: "Schedule OS",
    columns: [["nature", "Nature"], ["country", "Country"], ["amount", "Amount (Rs)"], ["tds", "TDS / tax withheld (Rs)"], ["source", "Source"]],
  },
  foreign_income: {
    title: "Foreign source income",
    schedule: "Schedule FSI",
    columns: [
      ["country", "Country"], ["head", "Head of income"], ["income", "Income (Rs)"], ["tax_paid_abroad", "Tax paid abroad (Rs)"],
      ["tax_payable_india", "Tax payable in India (Rs)"], ["credit_claimed", "Credit claimed (Rs)"], ["dtaa_article", "DTAA article"], ["source", "Source"],
    ],
  },
  foreign_assets: {
    title: "Foreign assets",
    schedule: "Schedule FA",
    columns: [
      ["part", "Part (A1 bank, A2 custodial, A3 equity…)"], ["country", "Country"], ["entity", "Institution / company"], ["address", "Address"],
      ["account", "Account / holding"], ["acquired", "Date acquired / opened"], ["initial_value", "Initial value (Rs)"], ["peak_value", "Peak value (Rs)"],
      ["closing_value", "Closing value (Rs)"], ["gross_income", "Income in period (Rs)"], ["sale_proceeds", "Sale proceeds (Rs)"], ["source", "Source"],
    ],
  },
  deductions: {
    title: "Deductions",
    schedule: "Chapter VIII deductions",
    columns: [["section", "Section (2025 Act / old)"], ["description", "Description"], ["amount", "Amount (Rs)"], ["regime", "Allowed in"], ["source", "Source"]],
  },
  taxes_paid: {
    title: "Taxes paid",
    schedule: "Schedules TDS / TCS / IT",
    columns: [["type", "Type"], ["payer", "Deductor / bank"], ["tan", "TAN / BSR"], ["amount", "Amount (Rs)"], ["source", "Source"]],
  },
  ais_reconciliation: {
    title: "AIS reconciliation",
    schedule: "Check against AIS / 26AS",
    columns: [["item", "Item"], ["ais_amount", "AIS (Rs)"], ["return_amount", "Return (Rs)"], ["status", "Status"], ["note", "Note"]],
  },
};

export interface ReturnDraft {
  tax_year: string;
  residential_status: "resident" | "rnor" | "non-resident" | "";
  age: number | null;
  itr_form: string;
  regime: "new" | "old" | "";
  sections: Record<string, Row[]>;
  form_67: { required: boolean | null; notes: string };
  notes: string;
  updated_at: string;
}

export function emptyDraft(taxYear: string): ReturnDraft {
  return {
    tax_year: taxYear,
    residential_status: "",
    age: null,
    itr_form: "",
    regime: "",
    sections: Object.fromEntries(Object.keys(SECTIONS).map((k) => [k, []])),
    form_67: { required: null, notes: "" },
    notes: "",
    updated_at: new Date().toISOString(),
  };
}

const fileFor = (year: string) => {
  if (!/^\d{4}-\d{2}$/.test(year)) throw new Error("Tax year must look like 2026-27");
  return path.join(RETURNS_DIR(), `${year}.enc`);
};

export function listDrafts(): string[] {
  try {
    return fs.readdirSync(RETURNS_DIR()).filter((f) => f.endsWith(".enc")).map((f) => f.replace(/\.enc$/, "")).sort().reverse();
  } catch {
    return [];
  }
}

export function loadDraft(year: string): ReturnDraft {
  const d = readJson<ReturnDraft | null>(fileFor(year), null) ?? emptyDraft(year);
  for (const k of Object.keys(SECTIONS)) d.sections[k] ??= [];
  return d;
}

export function saveDraft(d: ReturnDraft): ReturnDraft {
  d.updated_at = new Date().toISOString();
  writeJson(fileFor(d.tax_year), d);
  return d;
}

export interface DraftUpdate {
  tax_year: string;
  section?: string;
  mode?: "replace" | "append";
  rows?: Row[];
  fields?: Partial<Pick<ReturnDraft, "residential_status" | "age" | "itr_form" | "regime" | "notes">> & { form_67?: ReturnDraft["form_67"] };
}

export function applyUpdate(u: DraftUpdate): ReturnDraft {
  const d = loadDraft(u.tax_year);
  if (u.fields) {
    const { form_67, ...rest } = u.fields;
    Object.assign(d, rest);
    if (form_67) d.form_67 = { ...d.form_67, ...form_67 };
  }
  if (u.section) {
    if (!(u.section in SECTIONS)) throw new Error(`Unknown section ${u.section}. Sections: ${Object.keys(SECTIONS).join(", ")}`);
    const rows = u.rows ?? [];
    d.sections[u.section] = u.mode === "append" ? [...d.sections[u.section], ...rows] : rows;
  }
  return saveDraft(d);
}

// ---------------------------------------------------------------- computation and checks

const num = (v: unknown) => (typeof v === "number" ? v : Number(String(v ?? "").replace(/[^0-9.-]/g, "")) || 0);
const sum = (rows: Row[], key: string) => rows.reduce((t, r) => t + num(r[key]), 0);

/** Aggregate the draft into calculator inputs for one regime. */
export function taxInputFor(d: ReturnDraft, regime: "new" | "old"): TaxInput {
  const s = d.sections;
  const salary = sum(s.salary, "gross_salary") - sum(s.salary, "exempt_allowances") - (regime === "old" ? sum(s.salary, "professional_tax") : 0);
  const isDividend = (r: Row) => /dividend/i.test(String(r.nature));
  const dividends = s.other_sources.filter(isDividend).reduce((t, r) => t + num(r.amount), 0);
  const otherOs = s.other_sources.filter((r) => !isDividend(r)).reduce((t, r) => t + num(r.amount), 0);

  // House property: let-out at 70% of (rent - municipal tax) less interest. In the old regime
  // a loss (incl. self-occupied interest) is set off up to Rs 2 lakh; in the new regime
  // self-occupied interest is not allowed and a loss is not set off against other heads.
  let hp = 0;
  for (const r of s.house_property) {
    const letOut = /let/i.test(String(r.type));
    if (letOut) hp += Math.max(0, num(r.rent) - num(r.municipal_tax)) * 0.7 - num(r.interest);
    else if (regime === "old") hp -= Math.min(num(r.interest), 200_000);
  }
  hp = regime === "old" ? Math.max(hp, -200_000) : Math.max(hp, 0);

  const cg = (type: string) => Math.max(0, s.capital_gains.filter((r) => String(r.type) === type).reduce((t, r) => t + num(r.gain), 0));

  // Trading (Schedule BP): speculative profit and F&O profit are slab income. A speculative loss
  // only carries forward (s.113). An F&O loss is set off against other heads except salary
  // (s.109): other income first, then capital gains (slab-rate gains, 20%, 12.5%).
  const trading = s.trading_business ?? [];
  const spec = trading.filter((r) => /spec|intraday/i.test(String(r.nature)) && !/non/i.test(String(r.nature))).reduce((t, r) => t + num(r.net), 0);
  const nonSpec = trading.filter((r) => !(/spec|intraday/i.test(String(r.nature)) && !/non/i.test(String(r.nature)))).reduce((t, r) => t + num(r.net), 0);
  const gains = { stcg_other: cg("stcg_other"), stcg_equity: cg("stcg_equity"), ltcg_other: cg("ltcg_other"), ltcg_equity: cg("ltcg_equity") };
  let other = otherOs + Math.max(0, hp) + Math.max(0, spec) + Math.max(0, nonSpec);
  let businessLoss = nonSpec < 0 ? -nonSpec : 0;
  if (businessLoss) {
    const use = Math.min(businessLoss, other);
    other -= use;
    businessLoss -= use;
    for (const k of ["stcg_other", "stcg_equity", "ltcg_other", "ltcg_equity"] as const) {
      const u = Math.min(businessLoss, gains[k]);
      gains[k] -= u;
      businessLoss -= u;
    }
  }
  const hpLoss = Math.min(0, hp);
  const deductions = s.deductions
    .filter((r) => (regime === "new" ? /new|both/i.test(String(r.regime)) : !/^new$/i.test(String(r.regime ?? ""))))
    .reduce((t, r) => t + num(r.amount), 0);

  return {
    salary: Math.max(0, salary),
    // other STCG (e.g. foreign shares held up to 24 months) is taxed at slab rates
    other_income: Math.max(0, other + gains.stcg_other),
    dividends,
    stcg_equity: gains.stcg_equity,
    ltcg_equity: gains.ltcg_equity,
    ltcg_other: gains.ltcg_other,
    deductions_old: regime === "old" ? deductions + Math.max(0, -hpLoss) : 0,
    deductions_new: regime === "new" ? deductions : 0,
    age: d.age ?? 30,
    resident: d.residential_status !== "non-resident",
  };
}

export interface Check {
  level: "error" | "warning" | "ok";
  text: string;
}

export function suggestForm(d: ReturnDraft): { form: string; reason: string } {
  const s = d.sections;
  const nonIndia = (r: Row) => Boolean(r.country) && !/india/i.test(String(r.country));
  const foreign =
    s.foreign_assets.length > 0 ||
    s.foreign_income.length > 0 ||
    s.capital_gains.some(nonIndia) ||
    s.other_sources.some(nonIndia) ||
    sum(s.salary, "rsu_perquisite") > 0;
  const cgNon112A = s.capital_gains.some((r) => String(r.type) !== "ltcg_equity");
  const ltcg112A = sum(s.capital_gains.filter((r) => String(r.type) === "ltcg_equity"), "gain");
  const income = taxInputFor(d, "new");
  const total = income.salary + income.other_income + income.dividends + income.stcg_equity + income.ltcg_equity + income.ltcg_other;
  if ((s.trading_business ?? []).some((r) => num(r.net) !== 0 || num(r.turnover) !== 0))
    return { form: "ITR-3", reason: "Intraday or F&O trading is business income, which needs ITR-3 (Schedule BP). Foreign assets and capital gains are reported in ITR-3 too." };
  if (foreign)
    return { form: "ITR-2", reason: "You have foreign assets or foreign income (including shares from a foreign employer), which must be reported in Schedules FA and FSI; ITR-1 does not allow them." };
  if (d.residential_status && d.residential_status !== "resident") return { form: "ITR-2", reason: "Non-residents and RNORs cannot use ITR-1." };
  if (total > 50 * 100_000) return { form: "ITR-2", reason: "Total income is above Rs 50 lakh, the ITR-1 limit." };
  if (cgNon112A || ltcg112A > 125_000) return { form: "ITR-2", reason: "Capital gains beyond small listed-equity LTCG need ITR-2." };
  if (s.house_property.length > 1) return { form: "ITR-2", reason: "More than one house property needs ITR-2." };
  return { form: "ITR-1", reason: "Salary, one house property and other sources only, with total income up to Rs 50 lakh." };
}

export function runChecks(d: ReturnDraft): Check[] {
  const s = d.sections;
  const checks: Check[] = [];
  const add = (level: Check["level"], text: string) => checks.push({ level, text });
  const suggestion = suggestForm(d);

  if (!d.residential_status) add("warning", "Residential status is not set. It decides whether foreign income is taxable and which schedules apply.");
  if (d.itr_form && d.itr_form !== suggestion.form && suggestion.form !== "ITR-1") add("error", `${d.itr_form} is selected, but ${suggestion.reason}`);

  // Indian shares, funds and trading.
  const trading = s.trading_business ?? [];
  const turnover = sum(trading, "turnover");
  if (turnover > 10 * 10_000_000) add("error", `Trading turnover is Rs ${Math.round(turnover).toLocaleString("en-IN")}, above Rs 10 crore: a tax audit (Section 63) is required before filing, and the return is due by 31 October.`);
  else if (trading.length && (turnover > 25 * 100_000 || sum(trading, "net") > 250_000))
    add("warning", "Trading turnover or profit is above the books-of-account limits (Section 62): keep a profit and loss account and balance sheet for ITR-3.");
  if (trading.some((r) => num(r.net) < 0)) add("warning", "There is a trading loss. File by the due date (31 July, or 31 October if audited) so it can be carried forward.");
  const s112 = s.schedule_112a ?? [];
  if (s112.some((r) => !String(r.isin ?? "").trim())) add("warning", "Some Schedule 112A rows have no ISIN.");
  const ltcgEq = sum(s.capital_gains.filter((r) => String(r.type) === "ltcg_equity"), "gain");
  if (ltcgEq > 0 && s112.length === 0) add("warning", "Long-term listed-equity gains are entered but Schedule 112A (share by share) is empty. Use Indian stocks → Send to return, or add the rows.");
  const indianCg = s.capital_gains.filter((r) => !r.country || /india/i.test(String(r.country)));
  if (indianCg.length && !s.ais_reconciliation.some((r) => /securit|share|mutual|unit/i.test(String(r.item))))
    add("warning", "Reconcile the AIS lines for sale of securities and mutual fund units with your capital gains before filing.");
  if (s.salary.length === 0) add("warning", "No salary entered. Add it from Form 16 (Part B).");

  const rsuInSalary = sum(s.salary, "rsu_perquisite");
  const foreignEquity = s.foreign_assets.filter((r) => /A3|equity|share|rsu/i.test(`${r.part} ${r.account}`));
  if (rsuInSalary > 0 && s.foreign_assets.length === 0)
    add("error", "RSU perquisites appear in salary but Schedule FA is empty. Shares and the broker account must be reported in Schedule FA.");
  if (foreignEquity.length > 0 && !s.foreign_assets.some((r) => /A2|custod/i.test(String(r.part))))
    add("warning", "Foreign shares are listed but no custodial account (Schedule FA Part A2) for the broker account. Check whether the account itself needs reporting.");
  for (const r of s.foreign_assets) {
    if (!num(r.peak_value) || !num(r.closing_value))
      add("warning", `Schedule FA row "${r.entity || r.account || "?"}" has no peak or closing value.`);
  }
  const foreignDividends = s.other_sources.filter((r) => /dividend/i.test(String(r.nature)) && r.country && !/india/i.test(String(r.country)));
  if (foreignDividends.length && s.foreign_income.length === 0)
    add("error", "Foreign dividends are in Schedule OS but not in Schedule FSI. Report them in FSI, and in FA as income from the asset.");
  const fsiDivTotal = s.foreign_income.filter((r) => /other|dividend/i.test(String(r.head))).reduce((t, r) => t + num(r.income), 0);
  const osForeignDiv = foreignDividends.reduce((t, r) => t + num(r.amount), 0);
  if (osForeignDiv && fsiDivTotal && Math.abs(osForeignDiv - fsiDivTotal) > 100)
    add("warning", `Foreign dividends differ between Schedule OS (Rs ${osForeignDiv.toLocaleString("en-IN")}) and FSI (Rs ${fsiDivTotal.toLocaleString("en-IN")}).`);
  const credit = sum(s.foreign_income, "credit_claimed");
  if (credit > 0 && d.form_67.required !== true)
    add("error", "Foreign tax credit is claimed, so Form 67 must be filed on or before the date of filing the return. Mark Form 67 as required and prepare it.");
  for (const r of s.foreign_income) {
    if (num(r.credit_claimed) > Math.min(num(r.tax_paid_abroad), num(r.tax_payable_india) || Infinity))
      add("error", `Foreign tax credit for ${r.country} is more than the lower of tax paid abroad and Indian tax on that income.`);
  }
  for (const r of s.ais_reconciliation) {
    if (/mismatch|missing|differ/i.test(String(r.status))) add("warning", `AIS: ${r.item}: ${r.note || r.status}`);
  }
  if (s.taxes_paid.length === 0 && sum(s.salary, "tds") > 0)
    add("warning", "Taxes paid are not entered yet, so the TDS from Form 16 is used. Add every TDS, TCS and advance-tax entry from Form 26AS/AIS.");
  const tdsSalary = sum(s.salary, "tds");
  const tdsPaid = s.taxes_paid.filter((r) => /tds/i.test(String(r.type))).reduce((t, r) => t + num(r.amount), 0);
  if (tdsSalary && tdsPaid && tdsSalary > tdsPaid + 100) add("warning", "TDS on salary in Form 16 is more than the TDS entered in taxes paid. Check Form 26AS.");
  if (!checks.some((c) => c.level !== "ok")) add("ok", "No problems found in the entered figures.");
  return checks;
}

export function summarize(d: ReturnDraft) {
  const newR = computeTax(taxInputFor(d, "new"), "new");
  const oldR = computeTax(taxInputFor(d, "old"), "old");
  const better = newR.total_tax <= oldR.total_tax ? "new" : "old";
  const comparison = { new_regime: newR, old_regime: oldR, better_regime: better, saving: Math.abs(newR.total_tax - oldR.total_tax) };
  const regime = (d.regime || better) as "new" | "old";
  const chosen = regime === "new" ? newR : oldR;
  // Until taxes paid are entered from 26AS/AIS, count the TDS shown in Form 16.
  const paid = d.sections.taxes_paid.length ? sum(d.sections.taxes_paid, "amount") : sum(d.sections.salary, "tds");
  return {
    suggested_form: suggestForm(d),
    comparison,
    regime,
    tax_liability: chosen.total_tax,
    taxes_paid: paid,
    balance: chosen.total_tax - paid, // positive: payable; negative: refund
    checks: runChecks(d),
  };
}
