import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { addMonths, classify, emptyBook, isLongTerm, summarize, type ClosedLot } from "../src/equity.js";
import { guessType, importSheets, parseDate, parseNumber } from "../src/importers.js";
import { applyUpdate, emptyDraft, summarize as summarizeReturn, suggestForm, taxInputFor } from "../src/returns.js";
import { parseCsv, readTables } from "../src/tables.js";
import * as vault from "../src/vault.js";

const FIX = path.join(import.meta.dirname, "fixtures");
const lot = (x: Partial<ClosedLot>): ClosedLot => ({ id: "x", symbol: "X", type: "equity_share", qty: 1, buy_date: "2025-01-01", sell_date: "2026-06-01", buy_value: 100, sell_value: 200, ...x });

describe("holding period and classification", () => {
  it("counts more than 12 / 24 months", () => {
    expect(addMonths("2025-01-31", 1)).toBe("2025-02-28");
    expect(isLongTerm("equity_share", "2025-05-01", "2026-05-01")).toBe(false); // exactly 12 months is short
    expect(isLongTerm("equity_share", "2025-05-01", "2026-05-02")).toBe(true);
    expect(isLongTerm("unlisted_share", "2025-05-01", "2026-05-02")).toBe(false);
    expect(isLongTerm("other_fund", "2024-05-01", "2026-05-02")).toBe(true);
  });
  it("puts each asset in the right section", () => {
    expect(classify(lot({ buy_date: "2026-01-01" })).category).toBe("stcg_196");
    expect(classify(lot({})).category).toBe("ltcg_198");
    expect(classify(lot({ stt_paid: false })).category).toBe("ltcg_197");
    expect(classify(lot({ type: "specified_fund", buy_date: "2023-05-01" })).category).toBe("stcg_slab");
    expect(classify(lot({ type: "specified_fund", buy_date: "2023-05-01" })).term).toBe("short");
    expect(classify(lot({ type: "specified_fund", buy_date: "2022-05-01" })).category).toBe("ltcg_197");
    expect(classify(lot({ type: "listed_other", buy_date: "2025-01-01" })).category).toBe("ltcg_197");
    expect(classify(lot({ type: "sgb", exempt: true })).category).toBe("exempt");
  });
  it("applies grandfathering: higher of cost and lower of FMV and sale value", () => {
    const base = { buy_date: "2017-01-01", buy_value: 100 };
    expect(classify(lot({ ...base, fmv_2018: 150, sell_value: 200 })).cost).toBe(150);
    expect(classify(lot({ ...base, fmv_2018: 250, sell_value: 200 })).cost).toBe(200); // capped at sale value: no artificial loss
    expect(classify(lot({ ...base, fmv_2018: 80, sell_value: 200 })).cost).toBe(100);
    expect(classify(lot({ ...base })).issues[0]).toMatch(/31 Jan 2018/);
  });
});

describe("FIFO, corporate actions and set-off", () => {
  it("matches FIFO and handles bonus and split", () => {
    const b = emptyBook();
    b.trades = [
      { id: "1", date: "2024-01-10", side: "buy", symbol: "A", type: "equity_share", qty: 10, price: 100 },
      { id: "2", date: "2025-06-01", side: "buy", symbol: "A", type: "equity_share", qty: 10, price: 200 },
      { id: "3", date: "2026-06-01", side: "sell", symbol: "A", type: "equity_share", qty: 50, price: 100 },
    ];
    b.actions = [
      { id: "s", symbol: "A", date: "2025-09-01", kind: "split", new: 2, old: 1 }, // 20 -> 40 shares
      { id: "b", symbol: "A", date: "2025-10-01", kind: "bonus", new: 1, old: 4 }, // +10 bonus at nil cost
    ];
    const s = summarize(b);
    const rows = s.realised;
    expect(rows.reduce((t, r) => t + r.qty, 0)).toBe(50);
    expect(rows[0]).toMatchObject({ buy_date: "2024-01-10", qty: 20, actual_cost: 1000, category: "ltcg_198" });
    expect(rows[1]).toMatchObject({ buy_date: "2025-06-01", qty: 20, actual_cost: 2000, category: "stcg_196" });
    expect(rows[2]).toMatchObject({ buy_date: "2025-10-01", qty: 10, actual_cost: 0, category: "stcg_196" });
  });

  it("sets off short-term losses against any gain and long-term only against long-term", () => {
    const b = emptyBook();
    b.closed_lots = [
      lot({ id: "a", buy_date: "2026-04-10", sell_date: "2026-05-10", buy_value: 1000, sell_value: 600 }), // STCL 400
      lot({ id: "b", buy_date: "2026-04-10", sell_date: "2026-06-10", type: "specified_fund", buy_value: 100, sell_value: 400 }), // slab 300
      lot({ id: "c", buy_date: "2020-01-01", buy_value: 1000, sell_value: 3000 }), // LTCG 198: 2000
      lot({ id: "d", buy_date: "2020-01-01", buy_value: 1000, sell_value: 500, stt_paid: false }), // LTCL 197: 500
    ];
    b.brought_forward = [{ tax_year: "2022-23", stcl: 0, ltcl: 1000, speculative: 0, business: 0 }, { tax_year: "2016-17", stcl: 999, ltcl: 0, speculative: 0, business: 0 }];
    const s = summarize(b);
    // STCL 400: slab 300 first, then 100 from LTCG 198. LTCL 500: LTCG 198. B/f LTCL 1000: LTCG 198.
    expect(s.after_setoff).toEqual({ stcg_slab: 0, stcg_196: 0, ltcg_197: 0, ltcg_198: 400 });
    expect(s.ltcg_198_exempt_used).toBe(400);
    expect(s.issues.some((i) => /2016-17.*older than 8 years/.test(i))).toBe(true);
    expect(s.carry_forward.stcl).toBe(0);
  });

  it("keeps speculative losses separate and reports turnover tests", () => {
    const b = emptyBook();
    b.trading = { intraday_profit: -5000, intraday_turnover: 5000, intraday_expenses: 0, fo_profit: 300_000, fo_turnover: 120_000_000, fo_expenses: 10_000 };
    b.brought_forward = [{ tax_year: "2025-26", stcl: 0, ltcl: 0, speculative: 2000, business: 50_000 }];
    const s = summarize(b);
    expect(s.carry_forward.speculative).toBe(7000);
    expect(s.trading.fo_after_bf).toBe(240_000);
    expect(s.carry_forward.business).toBe(0);
    expect(s.audit.audit_required).toBe(true);
    expect(s.needs_itr3).toBe(true);
  });

  it("adds the promoter buyback tax", () => {
    const b = emptyBook();
    b.closed_lots = [lot({ buyback: true, promoter: true, buy_date: "2020-01-01", buy_value: 0, sell_value: 100_000 })];
    expect(summarize(b).promoter_buyback_additional_tax).toBe(17_500);
  });
});

describe("statement import", () => {
  it("parses numbers and Indian dates", () => {
    expect(parseNumber("₹ 1,23,456.50")).toBe(123456.5);
    expect(parseNumber("(2,000)")).toBe(-2000);
    expect(parseDate("05-04-2026")).toBe("2026-04-05");
    expect(parseDate("12-Mar-2026")).toBe("2026-03-12");
    expect(parseDate("05 Jan 2024")).toBe("2024-01-05");
    expect(parseDate("2026-05-20T09:20:00")).toBe("2026-05-20");
    expect(parseDate("46000")).toBe("2025-12-09");
    expect(parseCsv('a,"b,c",d\n1,"x ""y""",3')).toEqual([["a", "b,c", "d"], ["1", 'x "y"', "3"]]);
  });

  it("guesses fund and ETF types", () => {
    expect(guessType("HDFC Liquid Fund - Direct Growth", "INF179KB1HK0", "Debt", "MF").type).toBe("specified_fund");
    expect(guessType("Parag Parikh Flexi Cap Fund", "INF879O01027", "", "MF").type).toBe("equity_fund");
    expect(guessType("GOLDBEES", "INF204KB17I5", "", "Equity").type).toBe("listed_other");
    expect(guessType("NIFTYBEES", "INF204KB14I2", "", "Equity").type).toBe("equity_fund");
    expect(guessType("SGBAUG28", "IN0020200153", "", "Equity").type).toBe("sgb");
    expect(guessType("ICICI Balanced Advantage Fund", "INF109K01BL4", "Hybrid", "MF")).toEqual({ type: "other_fund", sure: false });
    expect(guessType("Embassy Office Parks REIT", "INE041025011", "", "Equity").type).toBe("business_trust");
  });

  it("reads a Zerodha-style tax P&L workbook", () => {
    const f = "zerodha-taxpnl-2026-27.xlsx";
    const r = importSheets(readTables(fs.readFileSync(path.join(FIX, f)), f), f);
    expect(r.format).toMatch(/^Zerodha: realised sales \+ F&O P&L/);
    expect(r.closed_lots).toHaveLength(8);
    const infy = r.closed_lots.find((l) => l.symbol === "INFY")!;
    expect(infy).toMatchObject({ buy_date: "2017-06-01", sell_date: "2026-06-10", qty: 100, buy_value: 95000, sell_value: 160000, fmv_2018: 118050 });
    expect(r.trading).toMatchObject({ fo_profit: -25000, fo_turnover: 55000, fo_expenses: 80, intraday_profit: 490 });
  });

  it("reads a Groww-style report, a tradebook and dividends", () => {
    const read = (f: string) => importSheets(readTables(fs.readFileSync(path.join(FIX, f)), f), f);
    const g = read("groww-capital-gains.xlsx");
    expect(g.closed_lots.map((l) => [l.buy_date, l.sell_date, l.buy_value, l.sell_value])).toEqual([
      ["2026-03-12", "2026-04-20", 28000, 30000],
      ["2024-01-05", "2027-01-10", 40000, 45000],
    ]);
    const t = read("zerodha-tradebook.csv");
    expect(t.trades).toHaveLength(3); // the NFO futures row is left to the F&O P&L
    const d = read("dividends.csv");
    expect(d.dividends.map((x) => [x.company, x.amount, x.tds])).toEqual([["Infosys Ltd", 2100, 210], ["ITC Ltd", 650, 0]]);
  });

  it("rejects old .xls and non-spreadsheets", () => {
    expect(() => readTables(Buffer.from("x"), "a.xls")).toThrow(/save as .xlsx/);
    expect(() => readTables(Buffer.from("not a zip"), "a.xlsx")).toThrow(/xlsx/);
  });
});

describe("return integration", () => {
  it("uses trading income and F&O loss set-off, and suggests ITR-3", () => {
    const d = emptyDraft("2026-27");
    d.sections.other_sources = [{ nature: "Interest", amount: 50_000 }];
    d.sections.capital_gains = [{ type: "stcg_equity", gain: 100_000 }, { type: "ltcg_equity", gain: 300_000 }];
    d.sections.trading_business = [{ nature: "Non-speculative (F&O)", turnover: 1_000_000, net: -120_000 }];
    const t = taxInputFor(d, "new");
    expect(t.other_income).toBe(0); // interest absorbed first
    expect(t.stcg_equity).toBe(30_000); // then 70,000 of short-term gains
    expect(t.ltcg_equity).toBe(300_000);
    expect(suggestForm(d).form).toBe("ITR-3");
    d.sections.trading_business = [{ nature: "Speculative (intraday)", turnover: 10_000, net: -5_000 }];
    expect(taxInputFor(d, "new").other_income).toBe(50_000); // speculative loss does not cross heads
  });
});

describe("investments in the vault", () => {
  it("imports, computes and sends to the return; encrypted at rest", async () => {
    await vault.createVault("passcode for tests");
    const { importFile, bookSummary, sendToReturn, removeImport } = await import("../src/investments.js");
    const f = "zerodha-taxpnl-2026-27.xlsx";
    const { importId } = importFile(fs.readFileSync(path.join(FIX, f)), f);
    const { summary } = bookSummary();
    expect(summary.realised.length).toBe(8);
    const { draft } = sendToReturn();
    expect(draft.sections.schedule_112a.length).toBeGreaterThan(0);
    expect(draft.sections.trading_business.some((r) => /F&O/.test(String(r.nature)))).toBe(true);
    const ret = summarizeReturn(draft);
    expect(ret.suggested_form.form).toBe("ITR-3");
    // sending twice does not duplicate rows
    const again = sendToReturn().draft;
    expect(again.sections.capital_gains.length).toBe(draft.sections.capital_gains.length);
    const raw = fs.readFileSync(path.join(process.env.CA_DATA_DIR!, "investments", "2026-27.enc"));
    expect(raw.subarray(0, 4).toString()).toBe("CAV1");
    expect(raw.includes(Buffer.from("INFY"))).toBe(false);
    removeImport(importId);
    expect(bookSummary().summary.realised.length).toBe(0);
    expect(bookSummary().book.trading.fo_profit).toBe(0);
    applyUpdate({ tax_year: "2026-27", section: "trading_business", mode: "replace", rows: [] });
  });
});
