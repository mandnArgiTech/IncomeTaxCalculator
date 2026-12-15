/**
 * The taxpayer's Indian investments for one tax year: stored encrypted in
 * DATA_DIR/investments/<year>.enc, filled from broker / RTA imports, manual edits and
 * the assistant, and sent into the return draft.
 */
import path from "node:path";
import { DATA_DIR } from "./config.js";
import {
  ASSET_TYPES, emptyBook, newId, summarize, TAX_YEAR,
  type AssetType, type BroughtForward, type ClosedLot, type CorporateAction, type Dividend, type EquityBook, type Trade, type TradingIncome,
} from "./equity.js";
import { importSheets, type ImportResult } from "./importers.js";
import { applyUpdate, loadDraft, type Row } from "./returns.js";
import { readTables, type Sheet } from "./tables.js";
import { readJson, writeJson } from "./vault.js";

const fileFor = (year: string) => {
  if (!/^\d{4}-\d{2}$/.test(year)) throw new Error("Tax year must look like 2026-27");
  return path.join(DATA_DIR, "investments", `${year}.enc`);
};

export function loadBook(year = TAX_YEAR): EquityBook {
  const b = readJson<EquityBook | null>(fileFor(year), null);
  return { ...emptyBook(), ...(b ?? {}), trading: { ...emptyBook().trading, ...(b?.trading ?? {}) } };
}

export function saveBook(b: EquityBook): EquityBook {
  b.updated_at = new Date().toISOString();
  writeJson(fileFor(b.tax_year), b);
  return b;
}

// ---------------------------------------------------------------- validation of edits

const isDate = (s: unknown) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);
const n = (v: unknown, name: string, { min = -1e13, optional = false } = {}): number | undefined => {
  if ((v === undefined || v === null || v === "") && optional) return undefined;
  const x = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(x) || x < min || x > 1e13) throw new Error(`${name} must be a number`);
  return x;
};
const str = (v: unknown, max = 200) => String(v ?? "").replace(/[\u0000-\u001f]/g, "").slice(0, max).trim();
const type = (v: unknown): AssetType => {
  if (typeof v === "string" && v in ASSET_TYPES) return v as AssetType;
  throw new Error(`type must be one of ${Object.keys(ASSET_TYPES).join(", ")}`);
};
const bool = (v: unknown) => (v === undefined || v === null || v === "" ? undefined : v === true || v === "true");

export function cleanClosedLot(x: Record<string, unknown>): ClosedLot {
  if (!isDate(x.sell_date)) throw new Error("sell_date must be yyyy-mm-dd");
  if (x.buy_date && !isDate(x.buy_date)) throw new Error("buy_date must be yyyy-mm-dd");
  return {
    id: str(x.id, 60) || newId("c"),
    symbol: str(x.symbol) || str(x.name) || "?",
    name: str(x.name) || undefined,
    isin: str(x.isin, 12).toUpperCase() || undefined,
    type: type(x.type),
    qty: n(x.qty, "qty", { min: 0 })!,
    buy_date: str(x.buy_date, 10),
    sell_date: String(x.sell_date),
    buy_value: n(x.buy_value, "buy_value", { min: 0 })!,
    sell_value: n(x.sell_value, "sell_value", { min: 0 })!,
    expenses: n(x.expenses, "expenses", { min: 0, optional: true }),
    fmv_2018: n(x.fmv_2018, "fmv_2018", { min: 0, optional: true }),
    stt_paid: bool(x.stt_paid),
    buyback: bool(x.buyback),
    promoter: bool(x.promoter),
    exempt: bool(x.exempt),
    source: str(x.source) || undefined,
  };
}

export function cleanTrade(x: Record<string, unknown>): Trade {
  if (!isDate(x.date)) throw new Error("date must be yyyy-mm-dd");
  if (x.side !== "buy" && x.side !== "sell") throw new Error("side must be buy or sell");
  return {
    id: str(x.id, 60) || newId("t"),
    date: String(x.date),
    side: x.side,
    symbol: str(x.symbol) || str(x.name) || "?",
    name: str(x.name) || undefined,
    isin: str(x.isin, 12).toUpperCase() || undefined,
    type: type(x.type),
    qty: n(x.qty, "qty", { min: 0 })!,
    price: n(x.price, "price", { min: 0 })!,
    charges: n(x.charges, "charges", { min: 0, optional: true }),
    stt_paid: bool(x.stt_paid),
    account: str(x.account, 40) || undefined,
    buyback: bool(x.buyback),
    promoter: bool(x.promoter),
    source: str(x.source) || undefined,
  };
}

const cleanDividend = (x: Record<string, unknown>): Dividend => ({
  id: str(x.id, 60) || newId("d"),
  company: str(x.company) || "Dividend",
  date: isDate(x.date) ? String(x.date) : undefined,
  amount: n(x.amount, "amount")!,
  tds: n(x.tds, "tds", { min: 0, optional: true }) ?? 0,
  source: str(x.source) || undefined,
});

const cleanAction = (x: Record<string, unknown>): CorporateAction => {
  if (!isDate(x.date)) throw new Error("date must be yyyy-mm-dd");
  if (x.kind !== "bonus" && x.kind !== "split") throw new Error("kind must be bonus or split");
  return { id: str(x.id, 60) || newId("a"), symbol: str(x.symbol), isin: str(x.isin, 12).toUpperCase() || undefined, date: String(x.date), kind: x.kind, new: n(x.new, "new", { min: 0 })!, old: n(x.old, "old", { min: 0 })! };
};

const cleanBf = (x: Record<string, unknown>): BroughtForward => {
  if (!/^\d{4}-\d{2}$/.test(String(x.tax_year))) throw new Error("tax_year must look like 2024-25");
  return { tax_year: String(x.tax_year), stcl: n(x.stcl, "stcl", { min: 0, optional: true }) ?? 0, ltcl: n(x.ltcl, "ltcl", { min: 0, optional: true }) ?? 0, speculative: n(x.speculative, "speculative", { min: 0, optional: true }) ?? 0, business: n(x.business, "business", { min: 0, optional: true }) ?? 0 };
};

const cleanTrading = (x: Record<string, unknown>): Partial<TradingIncome> => {
  const out: Partial<TradingIncome> = {};
  for (const k of ["intraday_profit", "intraday_turnover", "intraday_expenses", "fo_profit", "fo_turnover", "fo_expenses"] as const)
    if (x[k] !== undefined) out[k] = n(x[k], k)!;
  return out;
};

const cleanPrices = (x: unknown, name: string): Record<string, number> => {
  if (!x || typeof x !== "object") return {};
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(x as Record<string, unknown>).slice(0, 5000)) {
    const key = str(k, 40).toUpperCase();
    if (!key) continue;
    if (v === null || v === "") continue;
    out[key] = n(v, name, { min: 0 })!;
  }
  return out;
};

// ---------------------------------------------------------------- operations

export interface BookUpdate {
  mode?: "append" | "replace";
  trades?: Record<string, unknown>[];
  closed_lots?: Record<string, unknown>[];
  dividends?: Record<string, unknown>[];
  actions?: Record<string, unknown>[];
  brought_forward?: Record<string, unknown>[];
  trading?: Record<string, unknown>;
  fmv_2018?: Record<string, unknown>;
  prices?: Record<string, unknown>;
  remove_ids?: string[];
  source?: string;
}

/** Apply edits from the app or the assistant. Lists append by default; "replace" replaces each list given. */
export function updateBook(u: BookUpdate, year = TAX_YEAR): EquityBook {
  const b = loadBook(year);
  const replace = u.mode === "replace";
  const merge = <T,>(cur: T[], add: Record<string, unknown>[] | undefined, clean: (x: Record<string, unknown>) => T): T[] => {
    if (!add) return cur;
    if (add.length > 20_000) throw new Error("Too many rows in one update");
    const rows = add.map((x) => clean({ source: u.source, ...x }));
    return replace ? rows : [...cur, ...rows];
  };
  b.trades = merge(b.trades, u.trades, cleanTrade);
  b.closed_lots = merge(b.closed_lots, u.closed_lots, cleanClosedLot);
  b.dividends = merge(b.dividends, u.dividends, cleanDividend);
  b.actions = merge(b.actions, u.actions, cleanAction);
  if (u.brought_forward) b.brought_forward = u.brought_forward.map(cleanBf);
  if (u.trading) b.trading = { ...b.trading, ...cleanTrading(u.trading) };
  if (u.fmv_2018) b.fmv_2018 = { ...(replace ? {} : b.fmv_2018), ...cleanPrices(u.fmv_2018, "fmv_2018") };
  if (u.prices) b.prices = { ...(replace ? {} : b.prices), ...cleanPrices(u.prices, "price") };
  if (u.remove_ids?.length) {
    const drop = new Set(u.remove_ids.map(String));
    b.trades = b.trades.filter((x) => !drop.has(x.id));
    b.closed_lots = b.closed_lots.filter((x) => !drop.has(x.id));
    b.dividends = b.dividends.filter((x) => !drop.has(x.id));
    b.actions = b.actions.filter((x) => !drop.has(x.id));
  }
  return saveBook(b);
}

/** Import a broker / RTA spreadsheet into the book. */
export function importFile(data: Buffer, filename: string, docId?: string, year = TAX_YEAR): { book: EquityBook; result: ImportResult; importId: string } {
  const sheets: Sheet[] = readTables(data, filename);
  const result = importSheets(sheets, filename);
  const b = loadBook(year);
  const importId = newId("i");
  const tag = <T extends { source?: string }>(x: T) => ({ ...x, source: `${filename}#${importId}` });
  b.trades.push(...result.trades.map(tag));
  b.closed_lots.push(...result.closed_lots.map(tag));
  b.dividends.push(...result.dividends.map(tag));
  for (const [k, v] of Object.entries(result.trading)) (b.trading as unknown as Record<string, number>)[k] = ((b.trading as unknown as Record<string, number>)[k] ?? 0) + (v as number);
  Object.assign(b.fmv_2018, result.fmv_2018);
  b.imports.push({
    id: importId, file: filename, doc_id: docId, format: result.format, at: new Date().toISOString(),
    counts: { trades: result.trades.length, sales: result.closed_lots.length, dividends: result.dividends.length, prices: Object.keys(result.fmv_2018).length },
    notes: result.notes,
    trading: result.trading,
  });
  return { book: saveBook(b), result, importId };
}

/** Remove everything one import added (trading totals from it are subtracted). */
export function removeImport(importId: string, year = TAX_YEAR): EquityBook {
  const b = loadBook(year);
  const imp = b.imports.find((i) => i.id === importId);
  if (!imp) throw new Error("Import not found");
  const mine = (x: { source?: string }) => x.source?.endsWith(`#${importId}`);
  b.trades = b.trades.filter((x) => !mine(x));
  b.closed_lots = b.closed_lots.filter((x) => !mine(x));
  b.dividends = b.dividends.filter((x) => !mine(x));
  b.imports = b.imports.filter((i) => i.id !== importId);
  for (const [k, v] of Object.entries(imp.trading ?? {})) (b.trading as unknown as Record<string, number>)[k] -= v as number;
  return saveBook(b);
}

export function bookSummary(year = TAX_YEAR) {
  const book = loadBook(year);
  return { book, summary: summarize(book) };
}

const ENGINE = "Indian investments";
const notEngine = (r: Row) => !String(r.source ?? "").startsWith(ENGINE);

/** Write the computed figures into the return draft, replacing rows written earlier by this step. */
export function sendToReturn(year = TAX_YEAR) {
  const { summary: s } = bookSummary(year);
  const d = loadDraft(year);
  const src = `${ENGINE} (${new Date().toISOString().slice(0, 10)})`;
  const cgRows: Row[] = [];
  const add = (type: string, label: string, gain: number, sale: number) => {
    if (gain || sale) cgRows.push({ asset: label, country: "India", acquired: "", sold: "", type, sale_value: sale, cost: sale - gain, gain, source: src });
  };
  const t = s.totals;
  add("stcg_equity", "Listed shares and equity funds, short-term (s.196, after set-off)", s.after_setoff.stcg_196, t.stcg_196.sale_value);
  add("ltcg_equity", "Listed shares and equity funds, long-term (s.198, after set-off, before ₹1.25 lakh exemption)", s.after_setoff.ltcg_198, t.ltcg_198.sale_value);
  add("ltcg_other", "Other long-term gains (s.197, after set-off)", s.after_setoff.ltcg_197, t.ltcg_197.sale_value);
  add("stcg_other", "Short-term at slab rates (debt funds, unlisted, no-STT sales; after set-off)", s.after_setoff.stcg_slab, t.stcg_slab.sale_value);
  if (t.exempt.sale_value) cgRows.push({ asset: "Exempt (SGB held to maturity)", country: "India", type: "exempt", sale_value: t.exempt.sale_value, cost: t.exempt.sale_value, gain: 0, source: src });

  const sections: Record<string, Row[]> = {
    capital_gains: [...d.sections.capital_gains.filter(notEngine), ...cgRows],
    schedule_112a: s.schedule_112a.map((r) => ({ ...r, fmv_2018: r.fmv_2018 ?? "" })),
    trading_business: [
      ...(d.sections.trading_business ?? []).filter(notEngine),
      ...(s.trading.intraday_turnover || s.trading.speculative_net
        ? [{ nature: "Speculative (intraday)", turnover: Math.round(s.trading.intraday_turnover), profit: Math.round(s.trading.intraday_profit), expenses: Math.round(s.trading.intraday_expenses), net: s.trading.speculative_after_bf, source: src }]
        : []),
      ...(s.trading.fo_turnover || s.trading.fo_net
        ? [{ nature: "Non-speculative (F&O)", turnover: Math.round(s.trading.fo_turnover), profit: Math.round(s.trading.fo_profit), expenses: Math.round(s.trading.fo_expenses), net: s.trading.fo_after_bf, source: src }]
        : []),
    ],
    other_sources: [
      ...d.sections.other_sources.filter(notEngine),
      ...loadBook(year).dividends.map((x) => ({ nature: "Dividend", country: "India", amount: Math.round(x.amount), tds: Math.round(x.tds), source: `${src}: ${x.company}` })),
    ],
  };
  if (s.dividends.tds) {
    sections.taxes_paid = [...d.sections.taxes_paid.filter(notEngine), { type: "TDS", payer: "Dividends (Indian companies)", amount: s.dividends.tds, source: src }];
  }
  if (!d.sections.ais_reconciliation.some((r) => /securit|mutual|unit/i.test(String(r.item)))) {
    sections.ais_reconciliation = [
      ...d.sections.ais_reconciliation,
      { item: "Sale of securities and mutual fund units", ais_amount: "", return_amount: s.sale_value_total, status: "To check", note: "Enter the AIS total for sale of securities and units and compare.", source: src },
      ...(s.dividends.total ? [{ item: "Dividends (Indian companies)", ais_amount: "", return_amount: s.dividends.total, status: "To check", note: "Compare with the AIS dividend lines.", source: src }] : []),
    ];
  }
  let draft = d;
  for (const [section, rows] of Object.entries(sections)) draft = applyUpdate({ tax_year: year, section, mode: "replace", rows });
  const notes: string[] = [];
  if (s.carry_forward.stcl + s.carry_forward.ltcl + s.carry_forward.speculative + s.carry_forward.business > 0)
    notes.push(`Losses to carry forward (Schedule CFL): short-term ₹${s.carry_forward.stcl.toLocaleString("en-IN")}, long-term ₹${s.carry_forward.ltcl.toLocaleString("en-IN")}, speculative ₹${s.carry_forward.speculative.toLocaleString("en-IN")}, business ₹${s.carry_forward.business.toLocaleString("en-IN")} (plus any F&O loss not absorbed by other income).`);
  if (s.promoter_buyback_additional_tax) notes.push(`Promoter buyback additional tax of about ₹${s.promoter_buyback_additional_tax.toLocaleString("en-IN")} is not in the tax estimate; add it when filing.`);
  return { draft, notes };
}
