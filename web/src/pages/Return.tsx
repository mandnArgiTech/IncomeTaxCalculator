import { AlertCircle, CheckCircle2, Download, Plus, Printer, Save, Trash2, TriangleAlert, Upload, Wand2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { api, inr } from "../api";
import DocPicker from "../components/DocPicker";
import FetchPanel from "../components/FetchPanel";
import { useApp } from "../state";
import { FetchButton } from "./Accounts";

type Row = Record<string, string | number | boolean | null>;
interface Draft {
  tax_year: string;
  residential_status: string;
  age: number | null;
  itr_form: string;
  regime: string;
  sections: Record<string, Row[]>;
  form_67: { required: boolean | null; notes: string };
  notes: string;
  updated_at: string;
}
interface Summary {
  suggested_form: { form: string; reason: string };
  comparison: { new_regime: Record<string, number>; old_regime: Record<string, number>; better_regime: string; saving: number };
  regime: string;
  tax_liability: number;
  taxes_paid: number;
  balance: number;
  checks: Array<{ level: "error" | "warning" | "ok"; text: string }>;
}
type SectionMeta = Record<string, { title: string; schedule: string; columns: Array<[string, string]> }>;

const YEARS = ["2026-27", "2025-26"];
const NUMERIC = /amount|value|salary|tds|gain|cost|income|rent|tax|interest|credit|proceeds|perquisite|allowances|turnover|profit|^net$|expenses|qty|fmv|units/;

export default function ReturnPage() {
  const { ask, go, draftVersion, selected } = useApp();
  const [year, setYear] = useState("2026-27");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [meta, setMeta] = useState<SectionMeta>({});
  const [dirty, setDirty] = useState(false);
  const [tab, setTab] = useState<"gather" | "review" | "file">("gather");

  const load = useCallback(async () => {
    const [{ sections }, r] = await Promise.all([
      api.get<{ sections: SectionMeta }>("/returns"),
      api.get<{ draft: Draft; summary: Summary }>(`/returns/${year}`),
    ]);
    setMeta(sections);
    setDraft(r.draft);
    setSummary(r.summary);
    setDirty(false);
  }, [year]);
  useEffect(() => {
    void load();
  }, [load, draftVersion]);

  const save = async () => {
    if (!draft) return;
    const r = await api.put<{ draft: Draft; summary: Summary }>(`/returns/${year}`, draft);
    setDraft(r.draft);
    setSummary(r.summary);
    setDirty(false);
  };
  const edit = (fn: (d: Draft) => Draft) => {
    setDraft((d) => (d ? fn(structuredClone(d)) : d));
    setDirty(true);
  };

  const fill = () =>
    ask(
      `Prepare my income-tax return draft for tax year ${year} from the attached documents. Read the current draft first (get_return_draft). ` +
        "Fill every section with update_return_draft: salary from Form 16 (show the RSU/ESPP perquisite separately), interest and dividends (foreign dividends with their country), capital gains (foreign share sales with dates, holding period, sale value and cost in rupees at the SBI TT buying rate, stating the rate), " +
        "Schedule FA for every foreign account and holding (initial, peak and closing values in the reporting period), Schedule FSI and the foreign tax credit (TR) with Form 67, deductions, and taxes paid from 26AS/AIS. " +
        "Then reconcile against the AIS in the ais_reconciliation section, set the residential status, ITR form and regime, and give me a short list of what is still missing or needs my confirmation. Put the document and page in each row's source.",
    );

  if (!draft || !summary) return <div className="page" />;
  const s = summary;

  return (
    <div className="page wide">
      <div className="row between">
        <h1>Prepare my return</h1>
        <select value={year} onChange={(e) => setYear(e.target.value)}>
          {YEARS.map((y) => (
            <option key={y} value={y}>
              Tax year {y}
            </option>
          ))}
        </select>
      </div>

      <div className="summary-strip">
        <div className="stat">
          <span>Form</span>
          <strong>{draft.itr_form || s.suggested_form.form}</strong>
          <small>{draft.itr_form ? "chosen" : "suggested"}</small>
        </div>
        <div className="stat">
          <span>Regime</span>
          <strong>{s.regime === "new" ? "New" : "Old"}</strong>
          <small>{s.comparison.better_regime === s.regime ? `saves ${inr(s.comparison.saving)}` : `costs ${inr(s.comparison.saving)} more`}</small>
        </div>
        <div className="stat">
          <span>Tax</span>
          <strong>{inr(s.tax_liability)}</strong>
          <small>after rebate, surcharge, cess</small>
        </div>
        <div className="stat">
          <span>Already paid</span>
          <strong>{inr(s.taxes_paid)}</strong>
          <small>TDS, TCS, advance tax</small>
        </div>
        <div className={`stat ${s.balance > 0 ? "due" : "refund"}`}>
          <span>{s.balance > 0 ? "To pay" : "Refund"}</span>
          <strong>{inr(Math.abs(s.balance))}</strong>
          <small>estimate</small>
        </div>
      </div>

      <div className="tabs">
        <button className={tab === "gather" ? "active" : ""} onClick={() => setTab("gather")}>1. Gather and fill</button>
        <button className={tab === "review" ? "active" : ""} onClick={() => setTab("review")}>2. Review every schedule</button>
        <button className={tab === "file" ? "active" : ""} onClick={() => setTab("file")}>3. File</button>
      </div>

      {tab === "gather" && (
        <>
          <div className="card">
            <h3>Documents you need</h3>
            <ul className="small">
              <li>Form 16 (Parts A and B) from your employer, and payslips showing RSU perquisites</li>
              <li>AIS, TIS and Form 26AS from the income tax portal</li>
              <li>Schwab and Fidelity: year-end statements, Form 1042-S, vest, sale and dividend history for the calendar year and the financial year</li>
              <li>Bank interest certificates, rent receipts, home-loan certificate, 80C/80D proofs (old regime)</li>
            </ul>
            <div className="row wrap gap">
              <FetchButton site="incometax" label="Fetch AIS and 26AS" />
              <FetchButton site="schwab" label="Fetch from Schwab" />
              <FetchButton site="fidelity" label="Fetch from Fidelity" />
              <button className="btn ghost small" onClick={() => go("documents")}>
                <Upload size={14} /> Upload files
              </button>
            </div>
            <FetchPanel />
          </div>
          <div className="card">
            <h3>Choose documents and let the assistant fill the draft</h3>
            <DocPicker />
            <button className="btn primary" onClick={() => void fill()} style={{ marginTop: 12 }}>
              <Wand2 size={14} /> Fill my {year} return {selected.size ? `from ${selected.size} document${selected.size > 1 ? "s" : ""}` : ""}
            </button>
            <p className="hint">You'll see the assistant work in Ask your CA. Come back here to review: the draft updates as it goes.</p>
          </div>
        </>
      )}

      {tab === "review" && (
        <>
          <div className="card">
            <h3>Checks</h3>
            {s.checks.map((c, i) => (
              <div key={i} className={`check ${c.level}`}>
                {c.level === "ok" ? <CheckCircle2 size={14} /> : c.level === "error" ? <AlertCircle size={14} /> : <TriangleAlert size={14} />} {c.text}
              </div>
            ))}
            <div className="small muted">Suggested form: {s.suggested_form.form}. {s.suggested_form.reason}</div>
          </div>
          <div className="card">
            <h3>Basics</h3>
            <div className="row wrap gap">
              <label className="field-inline">
                Residential status
                <select value={draft.residential_status} onChange={(e) => edit((d) => ({ ...d, residential_status: e.target.value }))}>
                  <option value="">Not set</option>
                  <option value="resident">Resident</option>
                  <option value="rnor">Resident but not ordinarily resident</option>
                  <option value="non-resident">Non-resident</option>
                </select>
              </label>
              <label className="field-inline">
                Age
                <input type="number" value={draft.age ?? ""} onChange={(e) => edit((d) => ({ ...d, age: e.target.value ? Number(e.target.value) : null }))} />
              </label>
              <label className="field-inline">
                ITR form
                <select value={draft.itr_form} onChange={(e) => edit((d) => ({ ...d, itr_form: e.target.value }))}>
                  <option value="">Suggested ({s.suggested_form.form})</option>
                  <option>ITR-1</option>
                  <option>ITR-2</option>
                  <option>ITR-3</option>
                </select>
              </label>
              <label className="field-inline">
                Regime
                <select value={draft.regime} onChange={(e) => edit((d) => ({ ...d, regime: e.target.value }))}>
                  <option value="">Cheaper one</option>
                  <option value="new">New</option>
                  <option value="old">Old</option>
                </select>
              </label>
              <label className="field-inline">
                Form 67 needed
                <select
                  value={draft.form_67.required === null ? "" : String(draft.form_67.required)}
                  onChange={(e) => edit((d) => ({ ...d, form_67: { ...d.form_67, required: e.target.value === "" ? null : e.target.value === "true" } }))}
                >
                  <option value="">Not decided</option>
                  <option value="true">Yes</option>
                  <option value="false">No</option>
                </select>
              </label>
            </div>
          </div>
          {Object.entries(meta).map(([key, m]) => (
            <div key={key} className="card">
              <div className="row between">
                <h3>
                  {m.title} <span className="muted small">{m.schedule}</span>
                </h3>
                <button className="btn ghost small" onClick={() => edit((d) => ({ ...d, sections: { ...d.sections, [key]: [...d.sections[key], {}] } }))}>
                  <Plus size={12} /> Add row
                </button>
              </div>
              {draft.sections[key]?.length ? (
                <div className="table-scroll">
                  <table className="table compact edit">
                    <thead>
                      <tr>
                        {m.columns.map(([c, label]) => (
                          <th key={c}>{label}</th>
                        ))}
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {draft.sections[key].map((row, i) => (
                        <tr key={i}>
                          {m.columns.map(([c]) => (
                            <td key={c}>
                              <input
                                className={NUMERIC.test(c) ? "num" : ""}
                                value={row[c] === null || row[c] === undefined ? "" : String(row[c])}
                                onChange={(e) =>
                                  edit((d) => {
                                    const v = e.target.value;
                                    d.sections[key][i][c] = NUMERIC.test(c) && v !== "" && !isNaN(Number(v)) ? Number(v) : v;
                                    return d;
                                  })
                                }
                              />
                            </td>
                          ))}
                          <td>
                            <button className="btn icon ghost" onClick={() => edit((d) => ({ ...d, sections: { ...d.sections, [key]: d.sections[key].filter((_, j) => j !== i) } }))}>
                              <Trash2 size={12} />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="muted small">Nothing entered.</div>
              )}
            </div>
          ))}
          {dirty && (
            <div className="save-bar">
              <span>You have unsaved changes.</span>
              <button className="btn ghost" onClick={() => void load()}>Discard</button>
              <button className="btn primary" onClick={() => void save()}>
                <Save size={14} /> Save and recalculate
              </button>
            </div>
          )}
        </>
      )}

      {tab === "file" && <FileTab draft={draft} summary={s} meta={meta} />}
    </div>
  );
}

function FileTab({ draft, summary, meta }: { draft: Draft; summary: Summary; meta: SectionMeta }) {
  const errors = summary.checks.filter((c) => c.level === "error");
  const download = () => {
    const blob = new Blob([JSON.stringify({ draft, summary }, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `return-draft-${draft.tax_year}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  const form = draft.itr_form || summary.suggested_form.form;
  return (
    <>
      {errors.length > 0 && (
        <div className="card alert">
          <AlertCircle size={18} /> Fix {errors.length} problem{errors.length > 1 ? "s" : ""} in Review before filing.
        </div>
      )}
      <div className="card">
        <h3>How to file</h3>
        <ol className="small">
          {draft.form_67.required && <li>File Form 67 first (e-File &gt; Income Tax Forms &gt; File Income Tax Forms &gt; Form 67), with the foreign income and tax figures from Schedule FSI/TR below.</li>}
          <li>Sign in to the e-filing portal: e-File &gt; Income Tax Returns &gt; File Income Tax Return &gt; Assessment year {Number(draft.tax_year.slice(0, 4)) + 1}-{String(Number(draft.tax_year.slice(5)) + 1).padStart(2, "0")} &gt; Online.</li>
          <li>Choose {form}, and {summary.regime === "new" ? "stay in the new regime (default)" : "opt out of the new regime (old regime)"}.</li>
          <li>The portal pre-fills from AIS. Check each schedule against the filing sheet below and correct any difference.</li>
          <li>Pay any balance through e-Pay Tax before submitting, then e-verify with Aadhaar OTP within 30 days.</li>
        </ol>
        <p className="hint">
          The department publishes the JSON upload format for each year's forms around April. Until then, use the filing sheet to enter figures online. Upload-ready JSON will be added once the format for this year is out.
        </p>
        <div className="row gap">
          <button className="btn primary" onClick={() => window.print()}>
            <Printer size={14} /> Print or save the filing sheet
          </button>
          <button className="btn ghost" onClick={download}>
            <Download size={14} /> Download draft (JSON)
          </button>
        </div>
      </div>
      <div className="card print-area">
        <h2>
          Filing sheet: {form}, tax year {draft.tax_year}
        </h2>
        <p className="small">
          Residential status: {draft.residential_status || "not set"} · Regime: {summary.regime} · Tax {inr(summary.tax_liability)} · Paid {inr(summary.taxes_paid)} ·{" "}
          {summary.balance > 0 ? `To pay ${inr(summary.balance)}` : `Refund ${inr(-summary.balance)}`}
        </p>
        {Object.entries(meta).map(([key, m]) =>
          draft.sections[key]?.length ? (
            <div key={key}>
              <h4>
                {m.schedule}: {m.title}
              </h4>
              <table className="table compact">
                <thead>
                  <tr>{m.columns.map(([c, label]) => <th key={c}>{label}</th>)}</tr>
                </thead>
                <tbody>
                  {draft.sections[key].map((r, i) => (
                    <tr key={i}>
                      {m.columns.map(([c]) => (
                        <td key={c} className={typeof r[c] === "number" ? "num" : ""}>
                          {typeof r[c] === "number" ? inr(r[c] as number) : String(r[c] ?? "")}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null,
        )}
        <h4>Tax computation</h4>
        <table className="table compact">
          <tbody>
            {(["total_income", "slab_tax", "rebate", "marginal_relief_rebate", "surcharge", "cess", "total_tax"] as const).map((k) => (
              <tr key={k}>
                <td>{k.replace(/_/g, " ")}</td>
                <td className="num">{inr((summary.regime === "new" ? summary.comparison.new_regime : summary.comparison.old_regime)[k])}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {draft.notes && <p className="small">{draft.notes}</p>}
      </div>
    </>
  );
}
