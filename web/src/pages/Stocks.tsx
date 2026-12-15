import { AlertTriangle, ArrowRight, FileSpreadsheet, Lightbulb, MessageSquare, Send, Trash2, Upload } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, inr } from "../api";
import { useApp } from "../state";

type Cat = "stcg_196" | "ltcg_198" | "ltcg_197" | "stcg_slab" | "exempt";
interface Realised {
  id: string; symbol: string; isin?: string; name?: string; type: string; qty: number; buy_date: string; sell_date: string;
  sale_value: number; actual_cost: number; fmv_2018?: number; cost: number; expenses: number; gain: number; term: string; category: Cat;
  grandfathered: boolean; issues: string[]; source?: string;
}
interface OpenLot { symbol: string; isin?: string; name?: string; type: string; qty: number; buy_date: string; cost: number; long_term_from: string; price?: number; unrealised?: number }
interface Trading { intraday_profit: number; intraday_turnover: number; intraday_expenses: number; fo_profit: number; fo_turnover: number; fo_expenses: number; speculative_net: number; fo_net: number; fo_after_bf: number; speculative_after_bf: number }
interface Summary {
  realised: Realised[];
  totals: Record<Cat, { gains: number; losses: number; net: number; sale_value: number }>;
  setoff: Array<{ from: string; against: Cat; amount: number }>;
  after_setoff: Record<Exclude<Cat, "exempt">, number>;
  ltcg_198_exempt_used: number;
  ltcg_198_taxable: number;
  carry_forward: { stcl: number; ltcl: number; speculative: number; business: number };
  trading: Trading;
  promoter_buyback_additional_tax: number;
  dividends: { total: number; tds: number; count: number };
  sale_value_total: number;
  schedule_112a: Array<{ isin: string; name: string; qty: number; sale_value: number; actual_cost: number; fmv_2018: number | null; cost: number; gain: number; grandfathered: boolean }>;
  open_lots: OpenLot[];
  hints: string[];
  issues: string[];
  needs_itr3: boolean;
  audit: { turnover: number; books_required: boolean; audit_required: boolean; note: string };
}
interface Book {
  trades: Array<{ id: string }>;
  closed_lots: Array<{ id: string; type: string; fmv_2018?: number }>;
  dividends: Array<{ id: string; company: string; date?: string; amount: number; tds: number; source?: string }>;
  brought_forward: Array<{ tax_year: string; stcl: number; ltcl: number; speculative: number; business: number }>;
  imports: Array<{ id: string; file: string; format: string; at: string; counts: Record<string, number>; notes: string[] }>;
  trading: Record<string, number>;
  fmv_2018: Record<string, number>;
  prices: Record<string, number>;
}
interface View { book: Book; summary: Summary; meta: { asset_types: Record<string, string>; categories: Record<Cat, string> } }

const TABS = ["Summary", "Sales", "Holdings", "Trading", "Dividends", "Losses brought forward", "Imports"] as const;
const RATE: Record<Cat, string> = { stcg_196: "20%", ltcg_198: "12.5% above ₹1.25 lakh", ltcg_197: "12.5%", stcg_slab: "Slab rates", exempt: "Exempt" };

export default function StocksPage() {
  const { ask, go, invVersion } = useApp();
  const [view, setView] = useState<View | null>(null);
  const [tab, setTab] = useState<(typeof TABS)[number]>("Summary");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState<string[]>([]);
  const [drag, setDrag] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const load = useCallback(() => api.get<View>("/investments").then(setView).catch((e) => setError(String((e as Error).message))), []);
  useEffect(() => {
    void load();
  }, [load, invVersion]);

  const run = async (label: string, fn: () => Promise<unknown>) => {
    setBusy(label);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : String(e));
    } finally {
      setBusy("");
    }
  };
  const put = (body: Record<string, unknown>) => run("Saving", async () => setView(await api.put<View>("/investments", body)));

  const upload = (files: FileList) =>
    run("Reading statements", async () => {
      const fd = new FormData();
      for (const f of Array.from(files)) fd.append("files", f);
      const r = await api.post<View & { results: Array<{ file: string; format: string; counts: Record<string, number>; notes: string[] }> }>("/investments/import", fd);
      setView(r);
      setMessage(r.results.flatMap((x) => [`${x.file}: ${x.format} — ${x.counts.sales} sales, ${x.counts.trades} trades, ${x.counts.dividends} dividends.`, ...x.notes]));
      setTab("Summary");
    });

  const toReturn = () =>
    run("Sending to your return", async () => {
      const r = await api.post<{ notes: string[]; summary: { suggested_form: { form: string } } }>("/investments/to-return");
      setMessage([`Sent to your 2026-27 return. Suggested form: ${r.summary.suggested_form.form}.`, ...r.notes]);
    });

  if (!view) return <div className="page"><h1>Indian shares and funds</h1>{error && <div className="error">{error}</div>}</div>;
  const s = view.summary;
  const empty = !s.realised.length && !s.open_lots.length && !view.book.dividends.length && !s.trading.fo_turnover && !s.trading.intraday_turnover;
  const estTax = Math.round(s.after_setoff.stcg_196 * 0.2 + s.ltcg_198_taxable * 0.125 + s.after_setoff.ltcg_197 * 0.125) * 1.04;

  return (
    <div className="page wide stocks-page">
      <div className="row between">
        <h1>Indian shares and funds</h1>
        <div className="row">
          <button className="btn ghost" onClick={() => void ask("Look at my Indian shares, mutual funds and trading for 2026-27 (use get_indian_investments). Explain my capital gains tax, check anything that looks wrong, and tell me what I can still do before 31 March 2027 to pay less tax legally.")}>
            <MessageSquare size={14} /> Review with assistant
          </button>
          <button className="btn primary" disabled={empty || !!busy} onClick={() => void toReturn()}>
            <Send size={14} /> Send to my return
          </button>
        </div>
      </div>
      <p className="muted">
        Tax year 2026-27. Import your broker's tax P&L or tradebook (Zerodha, Groww, Upstox, ICICI Direct and others) and CAMS or KFintech capital gains statements. The app matches sales first-in-first-out, applies the 31 Jan 2018 grandfathering, sets off losses and works out each tax rate.
      </p>

      <div
        className={`dropzone ${drag ? "drag" : ""}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDrag(false);
          void upload(e.dataTransfer.files);
        }}
        onClick={() => input.current?.click()}
      >
        <FileSpreadsheet size={22} />
        <div>{busy || "Drop broker or CAMS/KFintech statements here (.xlsx or .csv)"}</div>
        <div className="muted small">
          PDF statements (CAMS CAS, contract notes): add them under <button className="link" onClick={(e) => { e.stopPropagation(); go("documents"); }}>Documents</button> and ask the assistant to read them into this page.
        </div>
        <input ref={input} type="file" multiple hidden accept=".xlsx,.csv,.tsv,.txt" onChange={(e) => e.target.files && upload(e.target.files)} />
      </div>
      {error && <div className="error">{error}</div>}
      {message.length > 0 && (
        <div className="card note">
          {message.map((m, i) => (
            <div key={i} className={i ? "small" : ""}>{m}</div>
          ))}
          {message[0]?.startsWith("Sent") && (
            <button className="link" onClick={() => go("return")}>
              Open my return <ArrowRight size={12} />
            </button>
          )}
        </div>
      )}

      <div className="summary-strip">
        <div className="stat"><span>Short-term (20%)</span><strong>{inr(s.after_setoff.stcg_196)}</strong><small>after set-off</small></div>
        <div className="stat"><span>Long-term equity</span><strong>{inr(s.after_setoff.ltcg_198)}</strong><small>{inr(s.ltcg_198_exempt_used)} tax-free, {inr(s.ltcg_198_taxable)} at 12.5%</small></div>
        <div className="stat"><span>Other gains</span><strong>{inr(s.after_setoff.ltcg_197 + s.after_setoff.stcg_slab)}</strong><small>12.5% long-term / slab short-term</small></div>
        <div className="stat"><span>Trading (business)</span><strong>{inr(s.trading.fo_net + s.trading.speculative_net)}</strong><small>F&O {inr(s.trading.fo_net)} · intraday {inr(s.trading.speculative_net)}</small></div>
        <div className="stat"><span>Dividends</span><strong>{inr(s.dividends.total)}</strong><small>TDS {inr(s.dividends.tds)} · slab rates</small></div>
      </div>

      <div className="tabs">
        {TABS.map((t) => (
          <button key={t} className={tab === t ? "active" : ""} onClick={() => setTab(t)}>{t}</button>
        ))}
      </div>

      {tab === "Summary" && (
        <div className="stack">
          {empty && <div className="card muted">Nothing imported yet. Drop your statements above, or ask the assistant to read a PDF statement.</div>}
          {[...s.issues].map((x) => (
            <div key={x} className="check warning"><AlertTriangle size={14} /> {x}</div>
          ))}
          {s.hints.map((x) => (
            <div key={x} className="check hint"><Lightbulb size={14} /> {x}</div>
          ))}
          <div className="table-scroll"><table className="table">
            <thead>
              <tr><th>Category</th><th>Rate</th><th className="num">Sale value</th><th className="num">Gains</th><th className="num">Losses</th><th className="num">After set-off</th></tr>
            </thead>
            <tbody>
              {(Object.keys(view.meta.categories) as Cat[]).filter((c) => s.totals[c].sale_value || s.totals[c].net).map((c) => (
                <tr key={c}>
                  <td>{view.meta.categories[c]}</td>
                  <td>{RATE[c]}</td>
                  <td className="num">{inr(s.totals[c].sale_value)}</td>
                  <td className="num">{inr(s.totals[c].gains)}</td>
                  <td className="num">{s.totals[c].losses ? `(${inr(s.totals[c].losses)})` : "–"}</td>
                  <td className="num">{c === "exempt" ? "–" : inr(s.after_setoff[c])}</td>
                </tr>
              ))}
              <tr className="total"><td>Estimated tax on these gains</td><td colSpan={4} className="small muted">before surcharge, rebate and basic-exemption adjustments; the return computes the exact figure</td><td className="num">{inr(estTax)}</td></tr>
            </tbody>
          </table></div>
          {s.setoff.length > 0 && (
            <div className="card">
              <h4>Losses set off</h4>
              {s.setoff.map((x, i) => (
                <div key={i} className="small">{x.from}: {inr(x.amount)} against {view.meta.categories[x.against].toLowerCase()}</div>
              ))}
            </div>
          )}
          {(s.carry_forward.stcl + s.carry_forward.ltcl + s.carry_forward.speculative + s.carry_forward.business > 0 || s.trading.fo_net < 0) && (
            <div className="card">
              <h4>To carry forward (Schedule CFL)</h4>
              <div className="small">Short-term capital loss {inr(s.carry_forward.stcl)} · long-term {inr(s.carry_forward.ltcl)} · speculative {inr(s.carry_forward.speculative)} · business {inr(s.carry_forward.business)}{s.trading.fo_net < 0 ? ` · plus this year's F&O loss of ${inr(-s.trading.fo_net)} not absorbed by your other income` : ""}</div>
              <div className="small muted">Only if you file by the due date.</div>
            </div>
          )}
          {s.needs_itr3 && <div className="check warning"><AlertTriangle size={14} /> Trading income needs ITR-3. {s.audit.note}</div>}
          {s.promoter_buyback_additional_tax > 0 && <div className="check warning"><AlertTriangle size={14} /> Promoter buyback additional tax: about {inr(s.promoter_buyback_additional_tax)}.</div>}
          {s.schedule_112a.length > 0 && (
            <details className="card">
              <summary>Schedule 112A ({s.schedule_112a.length} rows)</summary>
              <div className="table-scroll"><table className="table compact">
                <thead><tr><th>ISIN</th><th>Share / fund</th><th className="num">Qty</th><th className="num">Sale value</th><th className="num">Actual cost</th><th className="num">FMV 31 Jan 2018</th><th className="num">Gain</th></tr></thead>
                <tbody>
                  {s.schedule_112a.map((r, i) => (
                    <tr key={i}><td>{r.isin || <em className="err">missing</em>}</td><td>{r.name}</td><td className="num">{r.qty}</td><td className="num">{inr(r.sale_value)}</td><td className="num">{inr(r.actual_cost)}</td><td className="num">{r.fmv_2018 ? inr(r.fmv_2018) : "–"}</td><td className="num">{inr(r.gain)}</td></tr>
                  ))}
                </tbody>
              </table></div>
            </details>
          )}
        </div>
      )}

      {tab === "Sales" && <SalesTable view={view} put={put} />}
      {tab === "Holdings" && <Holdings view={view} put={put} />}
      {tab === "Trading" && <TradingForm view={view} put={put} />}
      {tab === "Dividends" && <Dividends view={view} put={put} />}
      {tab === "Losses brought forward" && <BroughtForward view={view} put={put} />}
      {tab === "Imports" && (
        <div className="table-scroll"><table className="table">
          <thead><tr><th>File</th><th>Read as</th><th>Added</th><th>Notes</th><th /></tr></thead>
          <tbody>
            {view.book.imports.map((i) => (
              <tr key={i.id}>
                <td>{i.file}</td>
                <td>{i.format}</td>
                <td className="small">{i.counts.sales} sales, {i.counts.trades} trades, {i.counts.dividends} dividends</td>
                <td className="small">{i.notes.join(" ")}</td>
                <td><button className="btn ghost small" title="Remove everything this file added" onClick={() => void run("Removing", async () => setView(await api.del<View>(`/investments/imports/${i.id}`)))}><Trash2 size={14} /></button></td>
              </tr>
            ))}
            {!view.book.imports.length && <tr><td colSpan={5} className="muted">No files imported yet.</td></tr>}
          </tbody>
        </table></div>
      )}
    </div>
  );
}

type Put = (body: Record<string, unknown>) => Promise<void>;

function SalesTable({ view, put }: { view: View; put: Put }) {
  const fromBook = new Set(view.book.closed_lots.map((l) => l.id));
  return (
    <>
      <p className="small muted">Sales in 2026-27. Change a row's type if the import guessed wrong (for example a hybrid fund). Rows from tradebooks are matched first-in-first-out; fix their type by editing the tradebook import.</p>
      <div className="table-scroll"><table className="table compact">
        <thead>
          <tr><th>Share / fund</th><th>Type</th><th>Bought</th><th>Sold</th><th className="num">Qty</th><th className="num">Sale value</th><th className="num">Cost</th><th className="num">FMV 2018</th><th className="num">Gain</th><th>Section</th></tr>
        </thead>
        <tbody>
          {view.summary.realised.map((r) => {
            const editable = fromBook.has(r.id);
            return (
              <tr key={r.id} className={r.issues.length ? "warn-row" : ""} title={r.issues.join(" ")}>
                <td>{r.name ?? r.symbol}<div className="small muted">{r.isin}</div></td>
                <td>
                  {editable ? (
                    <select className="mini wide-mini" value={r.type} onChange={(e) => void put({ closed_lots: [{ ...view.book.closed_lots.find((l) => l.id === r.id), type: e.target.value }], remove_ids: [r.id] })}>
                      {Object.entries(view.meta.asset_types).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                    </select>
                  ) : (
                    view.meta.asset_types[r.type]
                  )}
                </td>
                <td>{r.buy_date || <em className="err">missing</em>}</td>
                <td>{r.sell_date}</td>
                <td className="num">{+r.qty.toFixed(4)}</td>
                <td className="num">{inr(r.sale_value)}</td>
                <td className="num">{inr(r.cost)}{r.grandfathered && <div className="small muted">actual {inr(r.actual_cost)}</div>}</td>
                <td className="num">
                  {r.buy_date && r.buy_date < "2018-02-01" && (r.category === "ltcg_198") ? (
                    editable ? (
                      <input
                        className="mini"
                        defaultValue={r.fmv_2018 ?? ""}
                        placeholder="total FMV"
                        onBlur={(e) => {
                          const v = Number(e.target.value);
                          if (e.target.value && v !== r.fmv_2018) void put({ closed_lots: [{ ...view.book.closed_lots.find((l) => l.id === r.id), fmv_2018: v }], remove_ids: [r.id] });
                        }}
                      />
                    ) : (
                      r.fmv_2018 ? inr(r.fmv_2018) : <span className="err small">add price per unit under Holdings</span>
                    )
                  ) : "–"}
                </td>
                <td className={`num ${r.gain < 0 ? "err" : ""}`}>{inr(r.gain)}</td>
                <td className="small">{view.meta.categories[r.category]}{r.issues.length ? <div className="err">{r.issues.join(" ")}</div> : null}</td>
              </tr>
            );
          })}
          {!view.summary.realised.length && <tr><td colSpan={10} className="muted">No sales in 2026-27 yet.</td></tr>}
        </tbody>
      </table></div>
    </>
  );
}

function Holdings({ view, put }: { view: View; put: Put }) {
  const lots = view.summary.open_lots;
  const today = new Date().toISOString().slice(0, 10);
  const pre2018 = [...new Set(view.summary.realised.filter((r) => r.issues.some((i) => /2018/.test(i))).map((r) => (r.isin || r.symbol).toUpperCase()))];
  return (
    <div className="stack">
      {pre2018.length > 0 && (
        <div className="card">
          <h4>Prices on 31 Jan 2018 (per share or unit)</h4>
          <p className="small muted">Needed for shares and equity funds bought before 1 Feb 2018: the highest price that day on the exchange, or the NAV for fund units.</p>
          {pre2018.map((k) => (
            <label key={k} className="row small">
              <span style={{ width: 160 }}>{k}</span>
              <input className="mini" defaultValue={view.book.fmv_2018[k] ?? ""} onBlur={(e) => e.target.value && void put({ fmv_2018: { [k]: Number(e.target.value) } })} />
            </label>
          ))}
        </div>
      )}
      <p className="small muted">Holdings built from tradebooks (buys not yet sold). Add today's price to see unrealised gains and harvesting ideas.</p>
      <div className="table-scroll"><table className="table compact">
        <thead><tr><th>Share / fund</th><th>Bought</th><th className="num">Qty</th><th className="num">Cost</th><th>Long-term from</th><th className="num">Price now</th><th className="num">Unrealised</th></tr></thead>
        <tbody>
          {lots.map((l, i) => {
            const key = (l.isin || l.symbol).toUpperCase();
            return (
              <tr key={i}>
                <td>{l.name ?? l.symbol}</td>
                <td>{l.buy_date}</td>
                <td className="num">{+l.qty.toFixed(4)}</td>
                <td className="num">{inr(l.cost)}</td>
                <td>{l.long_term_from <= today ? <span className="tag">long-term</span> : l.long_term_from}</td>
                <td className="num"><input className="mini" defaultValue={view.book.prices[key] ?? ""} onBlur={(e) => e.target.value && void put({ prices: { [key]: Number(e.target.value) } })} /></td>
                <td className={`num ${(l.unrealised ?? 0) < 0 ? "err" : ""}`}>{l.unrealised === undefined ? "–" : inr(l.unrealised)}</td>
              </tr>
            );
          })}
          {!lots.length && <tr><td colSpan={7} className="muted">No open holdings from tradebooks. Import a full tradebook (all years) to see holdings and match old purchases.</td></tr>}
        </tbody>
      </table></div>
    </div>
  );
}

function NumberField({ label, value, onSave, hint }: { label: string; value: number; onSave: (v: number) => void; hint?: string }) {
  return (
    <label className="field">
      <span>{label}</span>
      <input type="number" defaultValue={value || ""} key={value} onBlur={(e) => Number(e.target.value || 0) !== value && onSave(Number(e.target.value || 0))} />
      {hint && <small className="muted">{hint}</small>}
    </label>
  );
}

function TradingForm({ view, put }: { view: View; put: Put }) {
  const t = view.book.trading;
  const s = view.summary;
  const save = (k: string) => (v: number) => void put({ trading: { [k]: v } });
  return (
    <div className="stack">
      <p className="small muted">Intraday equity is speculative business income; futures and options are non-speculative business income. Both are taxed at slab rates and need ITR-3. Profit is before the expenses below.</p>
      <div className="grid">
        <div className="card">
          <h4>Futures and options</h4>
          <NumberField label="Profit or loss (₹)" value={t.fo_profit} onSave={save("fo_profit")} />
          <NumberField label="Turnover (₹)" value={t.fo_turnover} onSave={save("fo_turnover")} hint="Sum of absolute profits and losses per contract (ICAI method)" />
          <NumberField label="Expenses (₹)" value={t.fo_expenses} onSave={save("fo_expenses")} hint="Brokerage, STT, exchange fees, stamp duty, GST, internet, advisory" />
          <div className="small">Net: <strong>{inr(s.trading.fo_net)}</strong></div>
        </div>
        <div className="card">
          <h4>Intraday equity</h4>
          <NumberField label="Profit or loss (₹)" value={t.intraday_profit} onSave={save("intraday_profit")} />
          <NumberField label="Turnover (₹)" value={t.intraday_turnover} onSave={save("intraday_turnover")} />
          <NumberField label="Expenses (₹)" value={t.intraday_expenses} onSave={save("intraday_expenses")} />
          <div className="small">Net: <strong>{inr(s.trading.speculative_net)}</strong></div>
        </div>
        <div className="card">
          <h4>Turnover tests</h4>
          <div className="small">Total turnover {inr(s.audit.turnover)}</div>
          <div className="small">{s.audit.books_required ? "Keep books of account (Section 62)." : "Books of account not required on these figures."}</div>
          <div className={`small ${s.audit.audit_required ? "err" : ""}`}>{s.audit.note}</div>
        </div>
      </div>
    </div>
  );
}

function Dividends({ view, put }: { view: View; put: Put }) {
  const [row, setRow] = useState({ company: "", amount: "", tds: "" });
  return (
    <div className="stack">
      <p className="small muted">Dividends are taxed at slab rates with no deduction for expenses or interest from 2026-27. Indian companies deduct 10% TDS above ₹10,000 a year per company.</p>
      <div className="table-scroll"><table className="table compact">
        <thead><tr><th>Company</th><th>Date</th><th className="num">Amount</th><th className="num">TDS</th><th /></tr></thead>
        <tbody>
          {view.book.dividends.map((d) => (
            <tr key={d.id}><td>{d.company}</td><td>{d.date ?? ""}</td><td className="num">{inr(d.amount)}</td><td className="num">{inr(d.tds)}</td><td><button className="btn ghost small" onClick={() => void put({ remove_ids: [d.id] })}><Trash2 size={13} /></button></td></tr>
          ))}
          <tr>
            <td><input placeholder="Company" value={row.company} onChange={(e) => setRow({ ...row, company: e.target.value })} /></td>
            <td />
            <td><input placeholder="Amount" type="number" value={row.amount} onChange={(e) => setRow({ ...row, amount: e.target.value })} /></td>
            <td><input placeholder="TDS" type="number" value={row.tds} onChange={(e) => setRow({ ...row, tds: e.target.value })} /></td>
            <td><button className="btn small" disabled={!row.company || !row.amount} onClick={() => { void put({ dividends: [{ company: row.company, amount: Number(row.amount), tds: Number(row.tds || 0) }] }); setRow({ company: "", amount: "", tds: "" }); }}>Add</button></td>
          </tr>
        </tbody>
      </table></div>
    </div>
  );
}

function BroughtForward({ view, put }: { view: View; put: Put }) {
  const [rows, setRows] = useState(view.book.brought_forward);
  const set = (i: number, k: string, v: string) => setRows(rows.map((r, j) => (j === i ? { ...r, [k]: k === "tax_year" ? v : Number(v || 0) } : r)));
  return (
    <div className="stack">
      <p className="small muted">Unused losses from earlier returns (Schedule CFL of last year's ITR). Capital and business losses last 8 years, speculative losses 4 years.</p>
      <div className="table-scroll"><table className="table compact edit">
        <thead><tr><th>Year of loss</th><th>Short-term capital</th><th>Long-term capital</th><th>Speculative</th><th>Business (F&O)</th><th /></tr></thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              <td><input value={r.tax_year} placeholder="2024-25" onChange={(e) => set(i, "tax_year", e.target.value)} /></td>
              {(["stcl", "ltcl", "speculative", "business"] as const).map((k) => (
                <td key={k}><input type="number" value={r[k] || ""} onChange={(e) => set(i, k, e.target.value)} /></td>
              ))}
              <td><button className="btn ghost small" onClick={() => setRows(rows.filter((_, j) => j !== i))}><Trash2 size={13} /></button></td>
            </tr>
          ))}
        </tbody>
      </table></div>
      <div className="row">
        <button className="btn ghost" onClick={() => setRows([...rows, { tax_year: "", stcl: 0, ltcl: 0, speculative: 0, business: 0 }])}>Add a year</button>
        <button className="btn primary" onClick={() => void put({ brought_forward: rows.filter((r) => /^\d{4}-\d{2}$/.test(r.tax_year)) })}>
          <Upload size={14} /> Save
        </button>
      </div>
    </div>
  );
}
