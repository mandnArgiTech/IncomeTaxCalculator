/**
 * Indian shares, mutual funds and trading: capital gains engine for tax year 2026-27.
 *
 * Rules (Income-tax Act, 2025 as amended by Finance Act, 2026; see knowledge/indian-stocks-2026.md):
 *  - FIFO matching per demat account and security (s.67(7)(c)).
 *  - Long term: more than 12 months for listed securities, equity-oriented fund units,
 *    business trust units, listed ETFs; more than 24 months otherwise (s.2(101)).
 *  - Section 196: STCG on STT-paid listed equity / equity fund / business trust units at 20%.
 *    Section 198: LTCG on the same, 12.5% above Rs 1.25 lakh, with the 31 Jan 2018
 *    grandfathered cost (s.90(7)). Section 197: other LTCG at 12.5%. Specified mutual
 *    funds bought on or after 1 Apr 2023: always short-term at slab rates (s.76).
 *  - Transfer expenses are deductible, STT is not (s.72). Bonus shares nil cost (s.90(6)(d)).
 *  - Set-off: short-term losses against any gains, long-term losses against long-term gains
 *    (s.108); brought-forward losses for 8 years (s.111). Speculative (intraday) losses only
 *    against speculative income, 4 years (s.113). F&O is non-speculative business.
 *  - Buyback by a promoter: additional tax 10% / 17.5% (s.69(2) as substituted by FA 2026).
 */

export const TAX_YEAR = "2026-27";
export const YEAR_START = "2026-04-01";
export const YEAR_END = "2027-03-31";
const GRANDFATHER_CUTOFF = "2018-02-01";
const SPECIFIED_FUND_CUTOFF = "2023-04-01";
export const LTCG_198_EXEMPTION = 125_000;

export const ASSET_TYPES = {
  equity_share: "Listed equity share",
  equity_fund: "Equity-oriented mutual fund / equity ETF",
  business_trust: "REIT / InvIT unit",
  specified_fund: "Debt (specified) mutual fund / debt ETF",
  other_fund: "Hybrid, gold, international or other fund (unlisted units)",
  listed_other: "Other listed security (gold/silver ETF, listed bond)",
  sgb: "Sovereign Gold Bond",
  unlisted_share: "Unlisted share",
  other: "Other capital asset",
} as const;
export type AssetType = keyof typeof ASSET_TYPES;

export const CATEGORIES = {
  stcg_196: "Short-term, listed equity (20%, s.196)",
  ltcg_198: "Long-term, listed equity (12.5% above ₹1.25 lakh, s.198)",
  ltcg_197: "Long-term, other (12.5%, s.197)",
  stcg_slab: "Short-term at slab rates",
  exempt: "Exempt",
} as const;
export type Category = keyof typeof CATEGORIES;

export interface Trade {
  id: string;
  date: string; // yyyy-mm-dd
  side: "buy" | "sell";
  symbol: string;
  isin?: string;
  name?: string;
  type: AssetType;
  qty: number;
  price: number;
  /** Brokerage, exchange/SEBI fees, stamp duty and GST (not STT). */
  charges?: number;
  stt_paid?: boolean;
  account?: string;
  /** Sale is a buyback; promoter flags the FA 2026 additional tax. */
  buyback?: boolean;
  promoter?: boolean;
  source?: string;
}

/** A sale already matched to its purchase, as in broker tax P&L and CAMS/KFintech statements. */
export interface ClosedLot {
  id: string;
  symbol: string;
  isin?: string;
  name?: string;
  type: AssetType;
  qty: number;
  buy_date: string;
  sell_date: string;
  buy_value: number;
  sell_value: number;
  /** Transfer expenses on the sale (brokerage etc., not STT). */
  expenses?: number;
  /** Total FMV on 31 Jan 2018 for these units (grandfathering), if bought before 1 Feb 2018. */
  fmv_2018?: number;
  stt_paid?: boolean;
  buyback?: boolean;
  promoter?: boolean;
  /** SGB redeemed at maturity by an original subscriber. */
  exempt?: boolean;
  source?: string;
}

export interface CorporateAction {
  id: string;
  symbol: string;
  isin?: string;
  date: string;
  kind: "bonus" | "split";
  /** bonus: new shares per `old` held; split: `old` shares become `new` shares. */
  new: number;
  old: number;
}

export interface TradingIncome {
  /** Intraday equity (speculative business). */
  intraday_profit: number;
  intraday_turnover: number;
  intraday_expenses: number;
  /** Futures and options (non-speculative business). */
  fo_profit: number;
  fo_turnover: number;
  fo_expenses: number;
}

export interface BroughtForward {
  tax_year: string; // year the loss arose, e.g. 2024-25
  stcl: number;
  ltcl: number;
  speculative: number;
  business: number;
}

export interface Dividend {
  id: string;
  company: string;
  date?: string;
  amount: number;
  tds: number;
  source?: string;
}

export interface ImportRecord {
  id: string;
  file: string;
  doc_id?: string;
  format: string;
  at: string;
  counts: Record<string, number>;
  notes: string[];
  /** Trading totals this import added (subtracted again if the import is removed). */
  trading?: Partial<TradingIncome>;
}

export interface EquityBook {
  tax_year: string;
  trades: Trade[];
  closed_lots: ClosedLot[];
  actions: CorporateAction[];
  /** FMV per unit on 31 Jan 2018 by ISIN or symbol. */
  fmv_2018: Record<string, number>;
  /** Optional current prices for harvesting hints, by ISIN or symbol. */
  prices: Record<string, number>;
  trading: TradingIncome;
  brought_forward: BroughtForward[];
  dividends: Dividend[];
  imports: ImportRecord[];
  updated_at?: string;
}

export const emptyBook = (): EquityBook => ({
  tax_year: TAX_YEAR,
  trades: [],
  closed_lots: [],
  actions: [],
  fmv_2018: {},
  prices: {},
  trading: { intraday_profit: 0, intraday_turnover: 0, intraday_expenses: 0, fo_profit: 0, fo_turnover: 0, fo_expenses: 0 },
  brought_forward: [],
  dividends: [],
  imports: [],
});

// ---------------------------------------------------------------- dates

export function addMonths(date: string, months: number): string {
  const [y, m, d] = date.split("-").map(Number);
  const total = m - 1 + months;
  const ny = y + Math.floor(total / 12);
  const nm = ((total % 12) + 12) % 12;
  const last = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
  return `${ny}-${String(nm + 1).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
}

/** Holding limit in months for the asset (s.2(101)). */
export function holdingMonths(type: AssetType): number {
  return type === "equity_share" || type === "equity_fund" || type === "business_trust" || type === "listed_other" || type === "sgb" ? 12 : 24;
}

/** Long term if held for more than the limit: sold after the same date `months` later. */
export const isLongTerm = (type: AssetType, buy: string, sell: string) => sell > addMonths(buy, holdingMonths(type));

const equityLike = (t: AssetType) => t === "equity_share" || t === "equity_fund" || t === "business_trust";

// ---------------------------------------------------------------- results

export interface Realised {
  id: string;
  symbol: string;
  isin?: string;
  name?: string;
  type: AssetType;
  qty: number;
  buy_date: string;
  sell_date: string;
  sale_value: number;
  actual_cost: number;
  fmv_2018?: number;
  cost: number; // after grandfathering
  expenses: number;
  gain: number;
  term: "short" | "long";
  category: Category;
  grandfathered: boolean;
  buyback?: boolean;
  promoter?: boolean;
  source?: string;
  issues: string[];
}

export interface OpenLot {
  symbol: string;
  isin?: string;
  name?: string;
  type: AssetType;
  account?: string;
  qty: number;
  buy_date: string;
  cost: number;
  long_term_from: string;
  price?: number;
  unrealised?: number;
}

export interface Summary {
  tax_year: string;
  realised: Realised[];
  totals: Record<Category, { gains: number; losses: number; net: number; sale_value: number }>;
  setoff: Array<{ from: string; against: Category; amount: number }>;
  after_setoff: Record<Exclude<Category, "exempt">, number>;
  ltcg_198_exempt_used: number;
  ltcg_198_taxable: number;
  /** business = brought-forward business loss left unused; this year's F&O loss is set off against other heads in the return first. */
  carry_forward: { stcl: number; ltcl: number; speculative: number; business: number };
  trading: TradingIncome & { speculative_net: number; fo_net: number; speculative_after_bf: number; fo_after_bf: number };
  promoter_buyback_additional_tax: number;
  dividends: { total: number; tds: number; count: number };
  sale_value_total: number;
  schedule_112a: Array<{ isin: string; name: string; qty: number; sale_value: number; actual_cost: number; fmv_2018: number | null; cost: number; expenses: number; gain: number; grandfathered: boolean }>;
  open_lots: OpenLot[];
  hints: string[];
  issues: string[];
  needs_itr3: boolean;
  audit: { turnover: number; books_required: boolean; audit_required: boolean; note: string };
}

let seq = 0;
const nextId = (p: string) => `${p}${Date.now().toString(36)}${(seq++).toString(36)}`;
export const newId = nextId;

/** Match trades FIFO per account and security, applying bonus and split actions to open lots. */
export function matchTrades(book: EquityBook): { closed: ClosedLot[]; open: OpenLot[]; issues: string[] } {
  const issues: string[] = [];
  const key = (t: { isin?: string; symbol: string; account?: string }) => `${t.account ?? ""}|${(t.isin || t.symbol).toUpperCase()}`;
  type Lot = { qty: number; date: string; costPerUnit: number; type: AssetType; symbol: string; isin?: string; name?: string; account?: string };
  const lots = new Map<string, Lot[]>();
  const events: Array<{ date: string; order: number; run: () => void }> = [];
  const closed: ClosedLot[] = [];

  for (const t of book.trades) {
    if (!(t.qty > 0) || !(t.price >= 0) || !/^\d{4}-\d{2}-\d{2}$/.test(t.date)) {
      issues.push(`Skipped a trade in ${t.symbol} with a missing date, quantity or price.`);
      continue;
    }
    events.push({
      date: t.date,
      order: t.side === "buy" ? 1 : 2,
      run: () => {
        const k = key(t);
        const q = lots.get(k) ?? [];
        lots.set(k, q);
        if (t.side === "buy") {
          q.push({ qty: t.qty, date: t.date, costPerUnit: (t.qty * t.price + (t.charges ?? 0)) / t.qty, type: t.type, symbol: t.symbol, isin: t.isin, name: t.name, account: t.account });
          return;
        }
        let remaining = t.qty;
        const saleCharges = t.charges ?? 0;
        while (remaining > 1e-9 && q.length) {
          const lot = q[0];
          const take = Math.min(lot.qty, remaining);
          const share = take / t.qty;
          closed.push({
            id: `${t.id}:${closed.length}`,
            symbol: t.symbol, isin: t.isin ?? lot.isin, name: t.name ?? lot.name, type: t.type,
            qty: take, buy_date: lot.date, sell_date: t.date,
            buy_value: take * lot.costPerUnit, sell_value: take * t.price, expenses: saleCharges * share,
            stt_paid: t.stt_paid, buyback: t.buyback, promoter: t.promoter, source: t.source,
          });
          lot.qty -= take;
          remaining -= take;
          if (lot.qty <= 1e-9) q.shift();
        }
        if (remaining > 1e-9) {
          issues.push(`Sale of ${remaining} ${t.symbol} on ${t.date} has no matching purchase. Import older tradebooks or add the purchase.`);
          closed.push({
            id: `${t.id}:unmatched`, symbol: t.symbol, isin: t.isin, name: t.name, type: t.type, qty: remaining,
            buy_date: "", sell_date: t.date, buy_value: 0, sell_value: remaining * t.price, expenses: saleCharges * (remaining / t.qty),
            stt_paid: t.stt_paid, source: t.source,
          });
        }
      },
    });
  }
  for (const a of book.actions) {
    if (!(a.new > 0 && a.old > 0)) continue;
    events.push({
      date: a.date,
      order: 0, // before trades on the ex-date
      run: () => {
        const id = (a.isin || a.symbol).toUpperCase();
        for (const [k, q] of lots) {
          if (k.split("|")[1] !== id || !q.length) continue;
          if (a.kind === "split") {
            for (const l of q) {
              l.qty = (l.qty * a.new) / a.old;
              l.costPerUnit = (l.costPerUnit * a.old) / a.new;
            }
          } else {
            const held = q.reduce((s, l) => s + l.qty, 0);
            const extra = Math.floor((held * a.new) / a.old);
            if (extra > 0) q.push({ ...q[0], qty: extra, date: a.date, costPerUnit: 0 });
          }
        }
      },
    });
  }
  events.sort((x, y) => (x.date === y.date ? x.order - y.order : x.date < y.date ? -1 : 1));
  for (const e of events) e.run();

  const open: OpenLot[] = [];
  for (const q of lots.values())
    for (const l of q)
      if (l.qty > 1e-9)
        open.push({ symbol: l.symbol, isin: l.isin, name: l.name, type: l.type, account: l.account, qty: l.qty, buy_date: l.date, cost: l.qty * l.costPerUnit, long_term_from: addMonths(l.date, holdingMonths(l.type)) });
  return { closed, open, issues };
}

/** Classify one sale and apply grandfathering. */
export function classify(lot: ClosedLot, fmvPerUnit?: number): Realised {
  const issues: string[] = [];
  const stt = lot.stt_paid !== false;
  const hasBuy = /^\d{4}-\d{2}-\d{2}$/.test(lot.buy_date);
  const term: "short" | "long" = hasBuy && isLongTerm(lot.type, lot.buy_date, lot.sell_date) ? "long" : "short";
  if (!hasBuy) issues.push("Purchase date missing: treated as short-term.");

  let category: Category;
  if (lot.exempt && lot.type === "sgb") category = "exempt";
  else if (lot.type === "specified_fund" && (!hasBuy || lot.buy_date >= SPECIFIED_FUND_CUTOFF)) category = "stcg_slab"; // deemed short-term (s.76)
  else if (equityLike(lot.type) && stt) category = term === "long" ? "ltcg_198" : "stcg_196";
  else category = term === "long" ? "ltcg_197" : "stcg_slab";

  const deemedShort = category === "stcg_slab" && lot.type === "specified_fund";
  const actual = lot.buy_value;
  let cost = actual;
  let fmv = lot.fmv_2018;
  if (fmv === undefined && fmvPerUnit !== undefined) fmv = fmvPerUnit * lot.qty;
  const grandfather = category === "ltcg_198" && hasBuy && lot.buy_date < GRANDFATHER_CUTOFF;
  if (grandfather) {
    if (fmv === undefined) issues.push("Bought before 1 Feb 2018: add the 31 Jan 2018 price to apply grandfathering.");
    else cost = Math.max(actual, Math.min(fmv, lot.sell_value));
  }
  const expenses = Math.max(0, lot.expenses ?? 0);
  const gain = category === "exempt" ? 0 : lot.sell_value - cost - expenses;
  return {
    id: lot.id, symbol: lot.symbol, isin: lot.isin, name: lot.name, type: lot.type, qty: lot.qty,
    buy_date: lot.buy_date, sell_date: lot.sell_date, sale_value: lot.sell_value, actual_cost: actual,
    fmv_2018: grandfather ? fmv : undefined, cost, expenses, gain, term: deemedShort ? "short" : term, category, grandfathered: grandfather && fmv !== undefined,
    buyback: lot.buyback, promoter: lot.promoter, source: lot.source, issues,
  };
}

const round = (n: number) => Math.round(n);
const inYear = (d: string) => d >= YEAR_START && d <= YEAR_END;

export function summarize(book: EquityBook): Summary {
  const fmvFor = (l: { isin?: string; symbol: string }) => book.fmv_2018[(l.isin || "").toUpperCase()] ?? book.fmv_2018[l.symbol.toUpperCase()];
  const matched = matchTrades(book);
  const issues = [...matched.issues];
  const all = [...matched.closed, ...book.closed_lots];
  const realised = all.filter((l) => inYear(l.sell_date)).map((l) => classify(l, fmvFor(l)));
  const outside = all.filter((l) => !inYear(l.sell_date) && l.sell_date).length;
  if (book.closed_lots.some((l) => !inYear(l.sell_date))) issues.push(`${book.closed_lots.filter((l) => !inYear(l.sell_date)).length} imported sale(s) fall outside tax year ${TAX_YEAR} and are ignored.`);
  void outside;

  const cats = Object.keys(CATEGORIES) as Category[];
  const totals = Object.fromEntries(cats.map((c) => [c, { gains: 0, losses: 0, net: 0, sale_value: 0 }])) as Summary["totals"];
  for (const r of realised) {
    const t = totals[r.category];
    if (r.gain >= 0) t.gains += r.gain;
    else t.losses += -r.gain;
    t.net += r.gain;
    t.sale_value += r.sale_value;
  }

  // ---- current-year set-off (s.108): losses within a category net off first.
  const net: Record<Exclude<Category, "exempt">, number> = {
    stcg_slab: totals.stcg_slab.net, stcg_196: totals.stcg_196.net, ltcg_197: totals.ltcg_197.net, ltcg_198: totals.ltcg_198.net,
  };
  const setoff: Summary["setoff"] = [];
  const stOrder: Array<Exclude<Category, "exempt">> = ["stcg_slab", "stcg_196", "ltcg_197", "ltcg_198"];
  const ltOrder: Array<Exclude<Category, "exempt">> = ["ltcg_197", "ltcg_198"];
  const absorb = (loss: number, order: Array<Exclude<Category, "exempt">>, from: string) => {
    for (const c of order) {
      if (loss <= 0) break;
      if (net[c] <= 0) continue;
      const use = Math.min(loss, net[c]);
      net[c] -= use;
      loss -= use;
      setoff.push({ from, against: c, amount: round(use) });
    }
    return loss;
  };
  let stLoss = 0;
  let ltLoss = 0;
  for (const c of ["stcg_slab", "stcg_196"] as const) if (net[c] < 0) { stLoss += -net[c]; net[c] = 0; }
  for (const c of ["ltcg_197", "ltcg_198"] as const) if (net[c] < 0) { ltLoss += -net[c]; net[c] = 0; }
  stLoss = absorb(stLoss, stOrder, "This year's short-term loss");
  ltLoss = absorb(ltLoss, ltOrder, "This year's long-term loss");

  // ---- brought-forward losses (s.111, 8 years; s.113, 4 years), oldest first.
  const startYear = Number(TAX_YEAR.slice(0, 4));
  const bf = [...book.brought_forward].sort((a, b) => a.tax_year.localeCompare(b.tax_year));
  let bfSt = 0, bfLt = 0, bfSpec = 0, bfBus = 0;
  for (const b of bf) {
    const age = startYear - Number(b.tax_year.slice(0, 4));
    if (age < 1) continue;
    if (age <= 8) {
      const leftSt = absorb(Math.max(0, b.stcl), stOrder, `Short-term loss brought forward from ${b.tax_year}`);
      const leftLt = absorb(Math.max(0, b.ltcl), ltOrder, `Long-term loss brought forward from ${b.tax_year}`);
      bfSt += leftSt;
      bfLt += leftLt;
      bfBus += Math.max(0, b.business);
    } else if (b.stcl + b.ltcl + b.business > 0) issues.push(`Losses from ${b.tax_year} are older than 8 years and can no longer be used.`);
    if (age <= 4) bfSpec += Math.max(0, b.speculative);
    else if (b.speculative > 0) issues.push(`Speculative loss from ${b.tax_year} is older than 4 years and has lapsed.`);
  }

  // ---- trading income (business).
  const tr = book.trading;
  const specNet = tr.intraday_profit - tr.intraday_expenses;
  const foNet = tr.fo_profit - tr.fo_expenses;
  let specAfter = specNet;
  if (specAfter > 0 && bfSpec > 0) {
    const use = Math.min(specAfter, bfSpec);
    specAfter -= use;
    bfSpec -= use;
  }
  const specCarry = (specNet < 0 ? -specNet : 0) + bfSpec;
  // Brought-forward business loss (s.112): against any business profit, F&O first, then speculative.
  let foAfter = foNet;
  for (const which of ["fo", "spec"] as const) {
    const avail = which === "fo" ? foAfter : specAfter;
    if (avail > 0 && bfBus > 0) {
      const use = Math.min(avail, bfBus);
      bfBus -= use;
      if (which === "fo") foAfter -= use;
      else specAfter -= use;
    }
  }

  const ltcg198 = net.ltcg_198;
  const exemptUsed = Math.min(LTCG_198_EXEMPTION, Math.max(0, ltcg198));

  // ---- promoter buybacks (FA 2026 s.69(2)): additional 10% STCG / 17.5% LTCG for individuals.
  const promoterExtra = realised
    .filter((r) => r.buyback && r.promoter && r.gain > 0)
    .reduce((s, r) => s + r.gain * (r.category === "stcg_196" ? 0.1 : r.term === "long" ? 0.175 : 0), 0);

  // ---- Schedule 112A rows: grandfathered lots individually, later lots grouped by ISIN.
  const s112: Summary["schedule_112a"] = [];
  const groups = new Map<string, Summary["schedule_112a"][number]>();
  for (const r of realised.filter((x) => x.category === "ltcg_198")) {
    const row = {
      isin: r.isin ?? "", name: r.name ?? r.symbol, qty: r.qty, sale_value: r.sale_value, actual_cost: r.actual_cost,
      fmv_2018: r.grandfathered ? (r.fmv_2018 ?? null) : null, cost: r.cost, expenses: r.expenses, gain: r.gain, grandfathered: r.grandfathered,
    };
    if (r.grandfathered) s112.push(row);
    else {
      const k = row.isin || row.name;
      const g = groups.get(k);
      if (!g) groups.set(k, { ...row });
      else {
        g.qty += row.qty; g.sale_value += row.sale_value; g.actual_cost += row.actual_cost; g.cost += row.cost; g.expenses += row.expenses; g.gain += row.gain;
      }
    }
  }
  s112.push(...groups.values());
  for (const r of s112) for (const k of ["sale_value", "actual_cost", "cost", "expenses", "gain"] as const) r[k] = round(r[k]);
  if (s112.some((r) => !r.isin)) issues.push("Some long-term equity sales have no ISIN; Schedule 112A needs one for each share or fund.");

  // ---- open lots and hints.
  const today = new Date().toISOString().slice(0, 10);
  const open = matched.open.map((l) => {
    const p = book.prices[(l.isin || "").toUpperCase()] ?? book.prices[l.symbol.toUpperCase()];
    return p === undefined ? l : { ...l, price: p, unrealised: round(l.qty * p - l.cost) };
  });
  const hints: string[] = [];
  const remainingExemption = Math.max(0, LTCG_198_EXEMPTION - Math.max(0, ltcg198));
  if (remainingExemption > 0) {
    const harvestable = open.filter((l) => equityLike(l.type) && l.long_term_from <= today && (l.unrealised ?? 0) > 0).reduce((s, l) => s + (l.unrealised ?? 0), 0);
    hints.push(
      harvestable > 0
        ? `You can still realise about ₹${remainingExemption.toLocaleString("en-IN")} of long-term equity gains tax-free before 31 March 2027; your long-term holdings show ₹${harvestable.toLocaleString("en-IN")} of unrealised gains.`
        : `₹${remainingExemption.toLocaleString("en-IN")} of the ₹1.25 lakh long-term exemption is unused this year. Add current prices to holdings to see what you could harvest.`,
    );
  }
  const soon = open.filter((l) => equityLike(l.type) && l.long_term_from > today && l.long_term_from <= addMonths(today, 2) && (l.unrealised ?? 1) > 0);
  for (const l of soon.slice(0, 5)) hints.push(`${l.name ?? l.symbol}: ${l.qty} units become long-term on ${l.long_term_from}. Selling after that date moves the gain from 20% to 12.5%.`);
  const losses = open.filter((l) => (l.unrealised ?? 0) < 0);
  if (losses.length && Object.values(net).some((v) => v > 0))
    hints.push(`Holdings below cost (${losses.map((l) => l.name ?? l.symbol).slice(0, 4).join(", ")}) could be sold before 31 March 2027 to offset this year's gains, and bought back.`);
  if (stLoss + ltLoss + bfSt + bfLt > 0) hints.push("File the return by the due date (31 July 2027, or 31 October if audited) to carry forward this year's losses.");

  const turnover = Math.abs(tr.fo_turnover) + Math.abs(tr.intraday_turnover);
  const tradingIncome = specNet !== 0 || foNet !== 0 || turnover > 0;
  const audit = {
    turnover: round(turnover),
    books_required: tradingIncome && (turnover > 25 * 100_000 || specNet + foNet > 250_000),
    audit_required: turnover > 10 * 10_000_000,
    note: turnover > 10 * 10_000_000
      ? "Trading turnover is above ₹10 crore: a tax audit is required (Section 63)."
      : turnover > 10_000_000
        ? "Turnover is above ₹1 crore but within ₹10 crore; no audit if cash receipts and payments are each at most 5% (normal for exchange trading)."
        : "No tax audit needed on turnover. Audit can still apply if you declared presumptive income in an earlier year and now show a loss or lower profit.",
  };
  if (realised.some((r) => r.issues.length)) issues.push(`${realised.filter((r) => r.issues.length).length} sale(s) need attention (see the Sales tab).`);
  if (realised.some((r) => r.type === "other_fund")) issues.push("Some funds are classed as 'other' (24-month rule). Check whether each is equity-oriented, a debt (specified) fund or hybrid.");

  const div = { total: round(book.dividends.reduce((s, d) => s + d.amount, 0)), tds: round(book.dividends.reduce((s, d) => s + d.tds, 0)), count: book.dividends.length };

  return {
    tax_year: TAX_YEAR,
    realised: realised.map((r) => ({ ...r, sale_value: round(r.sale_value), actual_cost: round(r.actual_cost), cost: round(r.cost), expenses: round(r.expenses), gain: round(r.gain), fmv_2018: r.fmv_2018 === undefined ? undefined : round(r.fmv_2018) })),
    totals: Object.fromEntries(Object.entries(totals).map(([k, v]) => [k, { gains: round(v.gains), losses: round(v.losses), net: round(v.net), sale_value: round(v.sale_value) }])) as Summary["totals"],
    setoff,
    after_setoff: Object.fromEntries(Object.entries(net).map(([k, v]) => [k, round(v)])) as Summary["after_setoff"],
    ltcg_198_exempt_used: round(exemptUsed),
    ltcg_198_taxable: round(Math.max(0, ltcg198 - LTCG_198_EXEMPTION)),
    carry_forward: { stcl: round(stLoss + bfSt), ltcl: round(ltLoss + bfLt), speculative: round(specCarry), business: round(bfBus) },
    trading: { ...tr, speculative_net: round(specNet), fo_net: round(foNet), speculative_after_bf: round(Math.max(0, specAfter)), fo_after_bf: round(foAfter) },
    promoter_buyback_additional_tax: round(promoterExtra),
    dividends: div,
    sale_value_total: round(realised.reduce((s, r) => s + r.sale_value, 0)),
    schedule_112a: s112,
    open_lots: open.map((l) => ({ ...l, cost: round(l.cost) })),
    hints,
    issues,
    needs_itr3: tradingIncome,
    audit,
  };
}
