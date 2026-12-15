/**
 * Deterministic income-tax calculator for individuals, tax year 2026-27.
 *
 * Rates follow the Income-tax Act, 2025 and the First Schedule of the Finance
 * Act, 2026 as summarised in knowledge/breaks-enriched.json:
 *  - New regime (s.202): nil up to Rs 4 lakh, then 5/10/15/20/25/30% in Rs 4 lakh
 *    bands; standard deduction Rs 75,000; rebate (s.156) up to Rs 60,000 for
 *    residents with total income up to Rs 12 lakh, with marginal relief above it.
 *  - Old regime: nil up to Rs 2.5 lakh (Rs 3 lakh at 60-79, Rs 5 lakh at 80+),
 *    5% to Rs 5 lakh, 20% to Rs 10 lakh, 30% above; standard deduction Rs 50,000;
 *    rebate up to Rs 12,500 for residents with total income up to Rs 5 lakh.
 *  - Special rates: listed-equity STCG 20%, listed-equity LTCG 12.5% above
 *    Rs 1.25 lakh, other LTCG 12.5%.
 *  - Surcharge 10% above Rs 50 lakh, 15% above Rs 1 crore, 25% above Rs 2 crore,
 *    37% above Rs 5 crore (old regime only; the new regime stops at 25%).
 *    Surcharge on dividends and equity capital gains is capped at 15%, with
 *    marginal relief at each threshold. Health and education cess 4%.
 *
 * An estimator for planning: it does not model losses brought forward,
 * agricultural income, AMT, foreign tax credit, or every rebate limit on
 * special-rate income.
 */

export const LAKH = 100_000;
export const CRORE = 100 * LAKH;

type Slabs = Array<[upper: number, rate: number]>;
export type Regime = "new" | "old";

const NEW_SLABS: Slabs = [
  [4 * LAKH, 0],
  [8 * LAKH, 0.05],
  [12 * LAKH, 0.1],
  [16 * LAKH, 0.15],
  [20 * LAKH, 0.2],
  [24 * LAKH, 0.25],
  [Infinity, 0.3],
];
const NEW_STANDARD_DEDUCTION = 75_000;
const OLD_STANDARD_DEDUCTION = 50_000;
const NEW_REBATE_LIMIT = 12 * LAKH;
const NEW_REBATE_MAX = 60_000;
const OLD_REBATE_LIMIT = 5 * LAKH;
const OLD_REBATE_MAX = 12_500;
const STCG_EQUITY_RATE = 0.2;
const LTCG_RATE = 0.125;
const LTCG_EQUITY_EXEMPT = 125_000;
const CESS_RATE = 0.04;
const SURCHARGE_BANDS: Array<[threshold: number, rate: number]> = [
  [5 * CRORE, 0.37],
  [2 * CRORE, 0.25],
  [1 * CRORE, 0.15],
  [50 * LAKH, 0.1],
];
const CAPPED_SURCHARGE = 0.15;

export interface TaxInput {
  /** Taxable salary before standard deduction (after exempt allowances), incl. RSU/ESPP perquisites. */
  salary: number;
  /** Interest, net rent and other slab-rate income (excluding dividends). */
  other_income: number;
  /** Indian and foreign dividends (slab rate, surcharge capped at 15%). */
  dividends: number;
  /** Listed-equity STCG taxed at 20%. */
  stcg_equity: number;
  /** Listed-equity LTCG, 12.5% above Rs 1.25 lakh. */
  ltcg_equity: number;
  /** Other LTCG at 12.5%, e.g. foreign shares held over 24 months. */
  ltcg_other: number;
  /** Old-regime deductions and exemptions not already removed from salary. */
  deductions_old: number;
  /** Deductions allowed in the new regime, e.g. employer NPS contribution. */
  deductions_new: number;
  age: number;
  resident: boolean;
}

export const DEFAULT_INPUT: TaxInput = {
  salary: 0,
  other_income: 0,
  dividends: 0,
  stcg_equity: 0,
  ltcg_equity: 0,
  ltcg_other: 0,
  deductions_old: 0,
  deductions_new: 0,
  age: 30,
  resident: true,
};

export function oldSlabs(age: number): Slabs {
  const nil = age >= 80 ? 5 * LAKH : age >= 60 ? 3 * LAKH : 2.5 * LAKH;
  const slabs: Slabs = [[nil, 0]];
  if (nil < 5 * LAKH) slabs.push([5 * LAKH, 0.05]);
  slabs.push([10 * LAKH, 0.2], [Infinity, 0.3]);
  return slabs;
}

function slabTax(income: number, slabs: Slabs): number {
  let tax = 0;
  let lower = 0;
  for (const [upper, rate] of slabs) {
    if (income <= lower) break;
    tax += (Math.min(income, upper) - lower) * rate;
    lower = upper;
  }
  return tax;
}

interface BaseTax {
  standard_deduction: number;
  deductions_used: number;
  normal_income: number;
  total_income: number;
  slab_tax: number;
  tax_stcg_equity: number;
  tax_ltcg_equity: number;
  tax_ltcg_other: number;
  rebate: number;
  marginal_relief_rebate: number;
  tax_before_surcharge: number;
  capped_portion: number;
}

function baseTax(inp: TaxInput, regime: Regime, scaleTo?: number): BaseTax {
  const isNew = regime === "new";
  const slabs = isNew ? NEW_SLABS : oldSlabs(inp.age);
  const std = Math.min(inp.salary, isNew ? NEW_STANDARD_DEDUCTION : OLD_STANDARD_DEDUCTION);
  const deductions = isNew ? inp.deductions_new : inp.deductions_old;

  let normal = Math.max(0, inp.salary - std) + inp.other_income + inp.dividends;
  const deductionsUsed = Math.min(Math.max(0, deductions), normal);
  normal -= deductionsUsed;
  let stcg = Math.max(0, inp.stcg_equity);
  let ltcgEq = Math.max(0, inp.ltcg_equity);
  let ltcgOth = Math.max(0, inp.ltcg_other);

  if (scaleTo !== undefined) {
    // Reduce total income to the threshold (normal income first) for marginal-relief tests.
    let excess = normal + stcg + ltcgEq + ltcgOth - scaleTo;
    const parts = [normal, ltcgOth, ltcgEq, stcg];
    for (let i = 0; i < parts.length; i++) {
      const cut = Math.min(parts[i], Math.max(0, excess));
      parts[i] -= cut;
      excess -= cut;
    }
    [normal, ltcgOth, ltcgEq, stcg] = parts;
  }

  const totalIncome = normal + stcg + ltcgEq + ltcgOth;
  const ltcgEqTaxable = Math.max(0, ltcgEq - LTCG_EQUITY_EXEMPT);

  // Residents may use unused basic exemption against special-rate gains, highest rate first.
  const nilBand = slabs[0][0];
  let unused = inp.resident ? Math.max(0, nilBand - normal) : 0;
  const stcgT = Math.max(0, stcg - unused);
  unused = Math.max(0, unused - stcg);
  const ltcgEqT = Math.max(0, ltcgEqTaxable - unused);
  unused = Math.max(0, unused - ltcgEqTaxable);
  const ltcgOthT = Math.max(0, ltcgOth - unused);

  const slab = slabTax(normal, slabs);
  const taxStcg = stcgT * STCG_EQUITY_RATE;
  const taxLtcgEq = ltcgEqT * LTCG_RATE;
  const taxLtcgOth = ltcgOthT * LTCG_RATE;

  let rebate = 0;
  let marginalRebateRelief = 0;
  if (inp.resident) {
    if (isNew) {
      if (totalIncome <= NEW_REBATE_LIMIT) rebate = Math.min(slab, NEW_REBATE_MAX);
      else if (slab > totalIncome - NEW_REBATE_LIMIT) marginalRebateRelief = slab - (totalIncome - NEW_REBATE_LIMIT);
    } else if (totalIncome <= OLD_REBATE_LIMIT) {
      rebate = Math.min(slab + taxStcg + taxLtcgOth, OLD_REBATE_MAX);
    }
  }

  const tax = slab + taxStcg + taxLtcgEq + taxLtcgOth - rebate - marginalRebateRelief;
  const dividendShare = normal > 0 && inp.dividends > 0 ? slab * (inp.dividends / normal) : 0;
  const capped = Math.min(tax, dividendShare + taxStcg + taxLtcgEq);
  return {
    standard_deduction: std,
    deductions_used: deductionsUsed,
    normal_income: normal,
    total_income: totalIncome,
    slab_tax: slab,
    tax_stcg_equity: taxStcg,
    tax_ltcg_equity: taxLtcgEq,
    tax_ltcg_other: taxLtcgOth,
    rebate,
    marginal_relief_rebate: marginalRebateRelief,
    tax_before_surcharge: Math.max(0, tax),
    capped_portion: Math.max(0, capped),
  };
}

function surchargeRate(totalIncome: number, regime: Regime): number {
  for (const [threshold, rate] of SURCHARGE_BANDS) {
    if (totalIncome > threshold) return regime === "new" ? Math.min(rate, 0.25) : rate;
  }
  return 0;
}

function surcharge(base: BaseTax, regime: Regime): number {
  const rate = surchargeRate(base.total_income, regime);
  const rest = base.tax_before_surcharge - base.capped_portion;
  return rest * rate + base.capped_portion * Math.min(rate, CAPPED_SURCHARGE);
}

export interface TaxResult extends Omit<BaseTax, "capped_portion"> {
  regime: Regime;
  surcharge: number;
  marginal_relief_surcharge: number;
  cess: number;
  total_tax: number;
}

export function computeTax(partial: Partial<TaxInput>, regime: Regime): TaxResult {
  if (regime !== "new" && regime !== "old") throw new Error("regime must be 'new' or 'old'");
  const inp: TaxInput = { ...DEFAULT_INPUT, ...partial };
  const base = baseTax(inp, regime);
  let sur = surcharge(base, regime);

  // Marginal relief: tax + surcharge above a threshold may not exceed the tax +
  // surcharge at the threshold plus the income above it.
  let relief = 0;
  for (const [threshold] of SURCHARGE_BANDS) {
    if (base.total_income > threshold) {
      const at = baseTax(inp, regime, threshold);
      const cap = at.tax_before_surcharge + surcharge(at, regime) + (base.total_income - threshold);
      const actual = base.tax_before_surcharge + sur;
      if (actual > cap) relief = Math.min(sur, actual - cap);
      break;
    }
  }
  sur -= relief;

  const cess = (base.tax_before_surcharge + sur) * CESS_RATE;
  const total = base.tax_before_surcharge + sur + cess;
  const { capped_portion: _ignored, ...rest } = base;
  const rounded = Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, Math.round(v)])) as Omit<BaseTax, "capped_portion">;
  return {
    ...rounded,
    regime,
    surcharge: Math.round(sur),
    marginal_relief_surcharge: Math.round(relief),
    cess: Math.round(cess),
    total_tax: Math.round(total / 10) * 10, // rounded to the nearest Rs 10
  };
}

export function compareRegimes(partial: Partial<TaxInput>) {
  const input: TaxInput = { ...DEFAULT_INPUT, ...partial };
  const newR = computeTax(input, "new");
  const oldR = computeTax(input, "old");
  return {
    input,
    new_regime: newR,
    old_regime: oldR,
    better_regime: newR.total_tax <= oldR.total_tax ? "new" : "old",
    saving: Math.abs(newR.total_tax - oldR.total_tax),
    notes: [
      "Estimate for tax year 2026-27 (assessment year 2027-28). Verify against the return utility.",
      "Not modelled: losses brought forward, agricultural income, AMT, foreign tax credit, and some rebate limits on special-rate income.",
    ],
  };
}
