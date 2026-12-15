import { describe, expect, it } from "vitest";
import { compareRegimes, computeTax, type TaxInput } from "../src/taxCalc.js";

const L = 100_000;
const tax = (regime: "new" | "old", input: Partial<TaxInput>) => computeTax(input, regime);

describe("tax calculator, TY 2026-27", () => {
  it("full rebate at Rs 12 lakh in the new regime", () => {
    const r = tax("new", { salary: 12.75 * L });
    expect(r.total_income).toBe(12 * L);
    expect(r.total_tax).toBe(0);
  });
  it("marginal relief just above Rs 12 lakh", () => {
    const r = tax("new", { salary: 13 * L });
    expect(r.slab_tax).toBe(63_750);
    expect(r.marginal_relief_rebate).toBe(38_750);
    expect(r.total_tax).toBe(26_000);
  });
  it("Rs 20 lakh new regime", () => expect(tax("new", { salary: 20.75 * L }).total_tax).toBe(208_000));
  it("old regime with deductions", () => {
    const r = tax("old", { salary: 10.5 * L, deductions_old: 1.5 * L });
    expect(r.total_income).toBe(8.5 * L);
    expect(r.total_tax).toBe(85_800);
  });
  it("old regime rebate at Rs 5 lakh", () => expect(tax("old", { salary: 5.5 * L }).total_tax).toBe(0));
  it("senior citizen threshold", () => {
    expect(tax("old", { other_income: 6 * L, age: 40 }).slab_tax - tax("old", { other_income: 6 * L, age: 65 }).slab_tax).toBe(2_500);
  });
  it("10% surcharge", () => {
    const r = tax("new", { other_income: 60 * L });
    expect(r.surcharge).toBe(138_000);
    expect(r.total_tax).toBe(1_578_720);
  });
  it("surcharge marginal relief just above Rs 50 lakh", () => {
    const r = tax("new", { other_income: 50.1 * L });
    expect(r.marginal_relief_surcharge).toBe(101_300);
    expect(r.surcharge).toBe(7_000);
  });
  it("new regime surcharge capped at 25%, old at 37%", () => {
    const n = tax("new", { other_income: 6e7 });
    expect(n.surcharge / n.tax_before_surcharge).toBeLessThanOrEqual(0.25 + 1e-9);
    const o = tax("old", { other_income: 6e7 });
    expect(Math.round((o.surcharge / o.tax_before_surcharge) * 100) / 100).toBe(0.37);
  });
  it("equity LTCG exemption and rate", () => expect(tax("new", { salary: 20.75 * L, ltcg_equity: 2 * L }).tax_ltcg_equity).toBe(9_375));
  it("unused basic exemption against gains", () => expect(tax("new", { stcg_equity: 5 * L }).tax_stcg_equity).toBe(20_000));
  it("non-resident gets no rebate", () => {
    const r = tax("new", { salary: 12.75 * L, resident: false });
    expect(r.rebate).toBe(0);
    expect(r.total_tax).toBeGreaterThan(0);
  });
  it("comparison picks the cheaper regime", () => {
    expect(compareRegimes({ salary: 15 * L }).better_regime).toBe("new");
    expect(compareRegimes({ salary: 15 * L, deductions_old: 8 * L }).better_regime).toBe("old");
  });
});
