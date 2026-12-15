/**
 * Turn broker and RTA spreadsheets into trades, matched sales, dividends and trading totals.
 *
 * Formats differ between brokers and change often, so this reads headers rather than fixed
 * layouts: it looks for a header row in each sheet, maps column names through synonyms, and
 * decides from the columns whether the sheet holds matched sales (tax P&L, capital gains
 * statements: Zerodha, Groww, Upstox, ICICI Direct, CAMS, KFintech), raw trades (tradebooks,
 * contract-note exports), dividends, or F&O / intraday results. Anything it can't place is
 * reported, and the assistant can read the file instead.
 */
import { newId, type AssetType, type ClosedLot, type Dividend, type Trade, type TradingIncome } from "./equity.js";
import { excelDate, type Row, type Sheet } from "./tables.js";

type Field =
  | "symbol" | "name" | "isin" | "trade_date" | "side" | "qty" | "price" | "buy_date" | "sell_date" | "buy_value" | "sell_value"
  | "buy_price" | "sell_price" | "fmv" | "fmv_unit" | "expenses" | "pnl" | "segment" | "category" | "turnover" | "amount" | "tds" | "stt" | "account" | "trade_value";

const SYNONYMS: Array<[Field, RegExp]> = [
  ["isin", /^isin( ?(code|no\.?))?$/],
  ["fmv_unit", /(fmv|fair market value|grandfather(ed)?|31[- ]?(01|jan)[- ]?2018).*(per unit|per share|price|nav|rate)|^(fmv|grandfathered) ?(price|nav)/],
  ["fmv", /fmv|fair market value|grandfather|31[- ]?(01|jan)[- ]?2018/],
  ["buy_date", /^(buy|purchase|entry|acquisition|acquired)( ?date)?$|date of (purchase|acquisition)|^(purchase|buy|entry) (date|on)|^acquired on$/],
  ["sell_date", /^(sell|sale|exit|redemption|redeemed|transfer)( ?date)?$|date of (sale|redemption|transfer)|^(sell|sale|exit|redemption) (date|on)/],
  ["buy_value", /^(buy|purchase|entry) ?(value|amount|cost)|^total (buy|purchase)|cost of acquisition|^(acquisition|actual) cost|^invested (value|amount)|^purchase consideration/],
  ["sell_value", /^(sell|sale|exit|redemption) ?(value|amount|consideration)|^total (sell|sale)|full value of consideration|^sale consideration|^redemption amount/],
  ["buy_price", /^(buy|purchase|entry|avg\.? buy|average buy) ?(price|rate|nav)/],
  ["sell_price", /^(sell|sale|exit|redemption|avg\.? sell) ?(price|rate|nav)/],
  ["trade_date", /^(trade|order|transaction|txn|execution)?[ _]?(date|time)$|^date$|order execution time/],
  ["side", /^(trade|transaction|txn|buy ?\/ ?sell|b\/s|side|action)( ?type)?$|^type$/],
  ["qty", /^(qty|quantity|units|no\.? of (shares|units)|shares)\b/],
  ["price", /^(price|rate|trade price|nav|avg\.? price|average price)$/],
  ["expenses", /^(brokerage|charges|total charges|transfer expenses|expenses|other charges)/],
  ["stt", /^stt\b|securities transaction tax/],
  ["pnl", /realis(ed|ed p&l)|^(p&l|pnl|profit|gain|profit ?\/ ?loss|net p&l|realized p&l|gain ?\/ ?loss|short term|long term)\b|capital gain/],
  ["segment", /^(segment|exchange segment|product|instrument type)$/],
  ["category", /^(asset class|scheme category|category|fund type|scheme type|asset type)$/],
  ["turnover", /^turnover$/],
  ["tds", /^tds|tax deducted/],
  ["amount", /^(dividend|net dividend|gross dividend|dividend amount|amount)( ?\(.*\))?$/],
  ["account", /^(client ?id|account|demat|dp id|folio( no\.?)?)$/],
  ["trade_value", /^(trade value|value|amount|net amount|total value)$/],
  ["name", /^(scheme( ?name)?|security( ?name)?|stock( ?name)?|company( ?name)?|scrip( ?name)?|instrument|name|description|fund( ?name)?)$/],
  ["symbol", /^(symbol|tradingsymbol|trading symbol|scrip( ?code)?|ticker|nse symbol|stock symbol)$/],
];

export interface ImportResult {
  format: string;
  trades: Trade[];
  closed_lots: ClosedLot[];
  dividends: Dividend[];
  trading: Partial<TradingIncome>;
  fmv_2018: Record<string, number>;
  notes: string[];
}

const norm = (s: string) => s.toLowerCase().replace(/[₹*]/g, "").replace(/_/g, " ").replace(/\s+/g, " ").replace(/\(.*?\)/g, (m) => (/2018|unit|share|nav/i.test(m) ? m : "")).trim();

function mapHeader(row: Row): Map<Field, number> {
  const map = new Map<Field, number>();
  row.forEach((cell, i) => {
    const h = norm(cell);
    if (!h || h.length > 80) return;
    for (const [field, re] of SYNONYMS) {
      if (re.test(h) && !map.has(field)) {
        map.set(field, i);
        break;
      }
    }
  });
  return map;
}

/** First row (of the first 40) that maps enough known columns. */
function findHeader(rows: Row[]): { index: number; map: Map<Field, number> } | null {
  let best: { index: number; map: Map<Field, number> } | null = null;
  for (let i = 0; i < Math.min(rows.length, 40); i++) {
    const map = mapHeader(rows[i]);
    if (map.size >= 3 && (!best || map.size > best.map.size)) best = { index: i, map };
  }
  return best;
}

export function parseNumber(s: string | undefined): number | undefined {
  if (s === undefined) return undefined;
  let t = s.replace(/[₹,\s]|INR|Rs\.?/gi, "");
  if (!t || t === "-" || t === "--") return undefined;
  let neg = false;
  if (/^\(.*\)$/.test(t)) {
    neg = true;
    t = t.slice(1, -1);
  }
  const n = Number(t);
  return Number.isFinite(n) ? (neg ? -n : n) : undefined;
}

const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const pad = (n: number) => String(n).padStart(2, "0");

/** Dates as Indian statements write them (day first), ISO, or Excel serials. */
export function parseDate(s: string | undefined): string | undefined {
  if (!s) return undefined;
  const t = s.trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(t);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/.exec(t);
  if (m) {
    const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    return `${y}-${pad(Number(m[2]))}-${pad(Number(m[1]))}`;
  }
  m = /^(\d{1,2})[-\s/]([A-Za-z]{3})[A-Za-z]*[-\s/,]+(\d{2,4})/.exec(t);
  if (m && MONTHS[m[2].toLowerCase()]) {
    const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    return `${y}-${pad(MONTHS[m[2].toLowerCase()])}-${pad(Number(m[1]))}`;
  }
  m = /^([A-Za-z]{3})[A-Za-z]*\s+(\d{1,2}),?\s+(\d{4})/.exec(t);
  if (m && MONTHS[m[1].toLowerCase()]) return `${m[3]}-${pad(MONTHS[m[1].toLowerCase()])}-${pad(Number(m[2]))}`;
  const serial = Number(t);
  if (Number.isFinite(serial) && serial > 20_000 && serial < 80_000) return excelDate(serial);
  return undefined;
}

const DEBT = /liquid|overnight|money market|gilt|debt|bond|corporate|banking (&|and) psu|credit risk|duration|ultra short|low duration|floater|treasury|income fund|fixed maturity|fmp|target maturity|g-?sec|sdl|psu bond|savings fund/i;
const OTHER = /gold|silver|international|global|overseas|us equity|nasdaq|s&p|fang|hang seng|world|commodit|conservative hybrid/i;
/** Often equity-oriented for tax (65%+ gross equity through arbitrage), but it depends on the scheme. */
const DEPENDS = /balanced advantage|dynamic asset|asset allocat|multi asset|equity savings|hybrid/i;
const EQUITY = /equity|flexi|large|mid|small|multi ?cap|elss|tax saver|index|nifty|sensex|focused|value|contra|dividend yield|sectoral|thematic|arbitrage|aggressive hybrid|bluechip|opportunit|growth|infrastructure|pharma|banking fund|technology|consumption/i;

/** Best guess of the tax type from the name, ISIN, category and sheet. */
export function guessType(name: string, isin: string | undefined, category: string | undefined, sheet: string): { type: AssetType; sure: boolean } {
  const text = `${category ?? ""} ${name}`;
  if (/^SGB/i.test(name) || /sovereign gold/i.test(text)) return { type: "sgb", sure: true };
  if (/reit|invit|infrastructure investment trust|real estate investment trust/i.test(text) && !/fund/i.test(text)) return { type: "business_trust", sure: true };
  const isFund = /mutual|fund|scheme|\bmf\b|etf|bees|plan|growth|idcw|direct|regular/i.test(`${text} ${sheet}`) || /^INF/i.test(isin ?? "");
  if (/etf|bees/i.test(name)) {
    if (/liquid|gilt|bond|bharat bond|g-?sec|sdl|debt/i.test(name)) return { type: "specified_fund", sure: true };
    if (/gold|silver|nasdaq|s&p|hang|global|us |mon100|mafang|international/i.test(name)) return { type: "listed_other", sure: true };
    return { type: "equity_fund", sure: true };
  }
  if (isFund) {
    // "Aggressive hybrid" and "arbitrage" are equity-oriented; check them before the generic hybrid rule.
    if (/aggressive hybrid|arbitrage/i.test(text)) return { type: "equity_fund", sure: true };
    if (/fund of fund|fof/i.test(text) && DEBT.test(text)) return { type: "specified_fund", sure: false };
    if (DEBT.test(text)) return { type: "specified_fund", sure: true };
    if (OTHER.test(text)) return { type: "other_fund", sure: true };
    if (DEPENDS.test(text)) return { type: "other_fund", sure: false };
    if (EQUITY.test(text)) return { type: "equity_fund", sure: !/fof|fund of fund/i.test(text) };
    return { type: "other_fund", sure: false };
  }
  if (/^INE/i.test(isin ?? "") || /equity|stock|share|delivery|cash/i.test(sheet) || !isin) return { type: "equity_share", sure: !!isin };
  return { type: "other", sure: false };
}

const sheetKind = (name: string) =>
  /f\s?&\s?o|fno|f_o|deriv|futures|options/i.test(name) ? "fo" : /intraday|speculat/i.test(name) ? "intraday" : /dividend/i.test(name) ? "dividend" : /summary|charges|disclaimer|ledger|info/i.test(name) ? "skip" : "data";

export function importSheets(sheets: Sheet[], file: string): ImportResult {
  const res: ImportResult = { format: "", trades: [], closed_lots: [], dividends: [], trading: {}, fmv_2018: {}, notes: [] };
  const formats = new Set<string>();
  const broker = /zerodha|console|kite/i.test(file) ? "Zerodha" : /groww/i.test(file) ? "Groww" : /upstox/i.test(file) ? "Upstox" : /icici/i.test(file) ? "ICICI Direct" : /cams/i.test(file) ? "CAMS" : /kfin|karvy/i.test(file) ? "KFintech" : "";
  let unsure = 0;

  for (const sheet of sheets) {
    const kind = sheetKind(sheet.name);
    if (kind === "skip") continue;
    const head = findHeader(sheet.rows);
    if (!head) continue;
    const m = head.map;
    const col = (row: Row, f: Field) => (m.has(f) ? row[m.get(f)!] : undefined);
    const body = sheet.rows.slice(head.index + 1).filter((r) => r.some((c) => c !== "") && !/^(total|grand total|sub ?total)/i.test(r.find((c) => c !== "") ?? ""));

    // ---- F&O and intraday results: keep totals only (business income).
    if (kind === "fo" || kind === "intraday" || (m.has("segment") && body.every((r) => /f&o|fo|deriv|fut|opt|intraday/i.test(col(r, "segment") ?? "")))) {
      let profit = 0, turnover = 0, expenses = 0, n = 0;
      for (const r of body) {
        const p = parseNumber(col(r, "pnl"));
        if (p === undefined) continue;
        profit += p;
        turnover += Math.abs(p);
        expenses += parseNumber(col(r, "expenses")) ?? 0;
        n++;
      }
      if (!n) continue;
      if (kind === "intraday") {
        res.trading.intraday_profit = (res.trading.intraday_profit ?? 0) + profit;
        res.trading.intraday_turnover = (res.trading.intraday_turnover ?? 0) + turnover;
        res.trading.intraday_expenses = (res.trading.intraday_expenses ?? 0) + expenses;
        formats.add("intraday P&L");
      } else {
        res.trading.fo_profit = (res.trading.fo_profit ?? 0) + profit;
        res.trading.fo_turnover = (res.trading.fo_turnover ?? 0) + turnover;
        res.trading.fo_expenses = (res.trading.fo_expenses ?? 0) + expenses;
        formats.add("F&O P&L");
      }
      res.notes.push(`${sheet.name}: ${n} ${kind === "intraday" ? "intraday" : "F&O"} rows, net ${profit < 0 ? "−" : ""}₹${Math.abs(Math.round(profit)).toLocaleString("en-IN")}, turnover ₹${Math.round(turnover).toLocaleString("en-IN")} (sum of absolute profits and losses). Check charges in the Trading tab.`);
      continue;
    }

    // ---- Dividends.
    if ((kind === "dividend" || (m.has("amount") && !m.has("qty"))) && m.has("amount") && !m.has("sell_value")) {
      for (const r of body) {
        const amount = parseNumber(col(r, "amount"));
        if (!amount) continue;
        res.dividends.push({ id: newId("d"), company: col(r, "name") || col(r, "symbol") || "Dividend", date: parseDate(col(r, "trade_date")), amount, tds: Math.abs(parseNumber(col(r, "tds")) ?? 0), source: file });
      }
      formats.add("dividends");
      continue;
    }

    const name = (r: Row) => col(r, "name") || col(r, "symbol") || "";
    // ---- Matched sales (tax P&L / capital gains statement).
    if (m.has("sell_date") && (m.has("buy_date") || m.has("buy_value") || m.has("buy_price"))) {
      for (const r of body) {
        const qty = parseNumber(col(r, "qty"));
        const sellDate = parseDate(col(r, "sell_date"));
        if (!sellDate) continue;
        const q = qty ?? 0;
        const sellValue = parseNumber(col(r, "sell_value")) ?? (q * (parseNumber(col(r, "sell_price")) ?? NaN));
        let buyValue = parseNumber(col(r, "buy_value")) ?? (q * (parseNumber(col(r, "buy_price")) ?? NaN));
        if (!Number.isFinite(buyValue) && Number.isFinite(sellValue)) {
          const p = parseNumber(col(r, "pnl"));
          if (p !== undefined) buyValue = sellValue - p;
        }
        if (!Number.isFinite(sellValue) || !Number.isFinite(buyValue)) continue;
        const nm = name(r);
        const isin = col(r, "isin")?.toUpperCase() || undefined;
        const g = guessType(nm, isin, col(r, "category"), sheet.name);
        if (!g.sure) unsure++;
        const fmvUnit = parseNumber(col(r, "fmv_unit"));
        let fmvTotal = parseNumber(col(r, "fmv"));
        // A bare "FMV" column may be per unit or for the whole lot: compare with the sale price per unit.
        if (fmvTotal !== undefined && q > 1 && Number.isFinite(sellValue)) {
          const perUnit = sellValue / q;
          if (fmvTotal > perUnit / 20 && fmvTotal <= perUnit * Math.min(20, q / 2)) fmvTotal *= q;
        }
        const fmv = fmvUnit !== undefined && q ? fmvUnit * q : fmvTotal;
        res.closed_lots.push({
          id: newId("c"), symbol: col(r, "symbol") || nm, name: nm || undefined, isin, type: g.type, qty: q,
          buy_date: parseDate(col(r, "buy_date")) ?? "", sell_date: sellDate, buy_value: Math.abs(buyValue), sell_value: Math.abs(sellValue),
          expenses: Math.abs(parseNumber(col(r, "expenses")) ?? 0) || undefined,
          fmv_2018: fmv && fmv > 0 ? fmv : undefined,
          stt_paid: /^(no|n|false)$/i.test(col(r, "stt") ?? "") ? false : undefined,
          source: file,
        });
      }
      formats.add("realised sales");
      continue;
    }

    // ---- Tradebook.
    if (m.has("trade_date") && m.has("qty") && (m.has("price") || m.has("trade_value")) && m.has("side")) {
      for (const r of body) {
        const sideText = (col(r, "side") ?? "").toLowerCase();
        const side = /^(b|buy|purchase|p|switch in|sip|bonus)/.test(sideText) ? "buy" : /^(s|sell|sale|redemption|r|switch out)/.test(sideText) ? "sell" : undefined;
        const date = parseDate(col(r, "trade_date"));
        const qty = Math.abs(parseNumber(col(r, "qty")) ?? NaN);
        let price = parseNumber(col(r, "price"));
        if (price === undefined && qty) price = Math.abs(parseNumber(col(r, "trade_value")) ?? NaN) / qty;
        if (!side || !date || !(qty > 0) || price === undefined || !Number.isFinite(price)) continue;
        const seg = col(r, "segment") ?? "";
        if (/f&o|fo|fut|opt|deriv|nfo|bfo|mcx|cds/i.test(seg)) continue; // derivatives are handled from the P&L
        const nm = name(r);
        const isin = col(r, "isin")?.toUpperCase() || undefined;
        const g = guessType(nm, isin, col(r, "category"), sheet.name);
        if (!g.sure) unsure++;
        res.trades.push({
          id: newId("t"), date, side, symbol: col(r, "symbol") || nm, name: nm || undefined, isin, type: g.type, qty, price,
          charges: Math.abs(parseNumber(col(r, "expenses")) ?? 0) || undefined, account: col(r, "account") || undefined, source: file,
        });
      }
      formats.add("tradebook");
      continue;
    }

    // ---- 31 Jan 2018 price list.
    if (m.has("fmv_unit") && (m.has("isin") || m.has("symbol")) && !m.has("qty")) {
      for (const r of body) {
        const v = parseNumber(col(r, "fmv_unit"));
        const k = (col(r, "isin") || col(r, "symbol") || "").toUpperCase();
        if (v && k) res.fmv_2018[k] = v;
      }
      formats.add("31 Jan 2018 prices");
    }
  }

  // Intraday rows inside an equity P&L: same buy and sell date means no delivery.
  const intraday = res.closed_lots.filter((l) => l.buy_date && l.buy_date === l.sell_date && l.type === "equity_share");
  if (intraday.length) {
    const profit = intraday.reduce((s, l) => s + l.sell_value - l.buy_value - (l.expenses ?? 0), 0);
    res.trading.intraday_profit = (res.trading.intraday_profit ?? 0) + profit;
    res.trading.intraday_turnover = (res.trading.intraday_turnover ?? 0) + intraday.reduce((s, l) => s + Math.abs(l.sell_value - l.buy_value), 0);
    res.closed_lots = res.closed_lots.filter((l) => !intraday.includes(l));
    res.notes.push(`${intraday.length} same-day trades moved to intraday (speculative business income).`);
  }
  if (unsure) res.notes.push(`${unsure} row(s) had an uncertain type (for example, which kind of fund). Check the Type column.`);
  res.format = [broker, [...formats].join(" + ") || "nothing recognised"].filter(Boolean).join(": ");
  if (!formats.size) res.notes.push("No sales, trades or dividends were recognised. Ask the assistant to read this file instead.");
  return res;
}
