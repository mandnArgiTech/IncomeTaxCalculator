import { MessageSquare } from "lucide-react";
import { useState } from "react";
import { api, inr } from "../api";
import { useApp } from "../state";

const FIELDS: Array<[string, string, string]> = [
  ["salary", "Salary", "Gross salary incl. RSU/ESPP perquisites, after exempt allowances"],
  ["other_income", "Interest, rent and other income", "Savings and FD interest, net rent"],
  ["dividends", "Dividends", "Indian and foreign, in rupees"],
  ["stcg_equity", "Short-term gains on Indian shares/equity funds", "Taxed at 20%"],
  ["ltcg_equity", "Long-term gains on Indian shares/equity funds", "12.5% above ₹1.25 lakh"],
  ["ltcg_other", "Other long-term gains", "e.g. foreign shares held over 24 months, 12.5%"],
  ["deductions_old", "Deductions in the old regime", "80C, 80D, HRA, home-loan interest… total"],
  ["deductions_new", "Deductions in the new regime", "e.g. employer NPS contribution"],
];

type Result = {
  new_regime: Record<string, number>;
  old_regime: Record<string, number>;
  better_regime: "new" | "old";
  saving: number;
};

export default function Regime() {
  const { ask } = useApp();
  const [form, setForm] = useState<Record<string, number>>({ age: 35 });
  const [resident, setResident] = useState(true);
  const [res, setRes] = useState<Result | null>(null);

  const calc = async () => setRes(await api.post<Result>("/calculate", { ...form, resident }));
  const rows: Array<[string, (r: Record<string, number>) => number]> = [
    ["Total income", (r) => r.total_income],
    ["Standard deduction", (r) => r.standard_deduction],
    ["Tax at slab rates", (r) => r.slab_tax],
    ["Tax on capital gains", (r) => r.tax_stcg_equity + r.tax_ltcg_equity + r.tax_ltcg_other],
    ["Rebate and relief", (r) => -(r.rebate + r.marginal_relief_rebate)],
    ["Surcharge", (r) => r.surcharge],
    ["Cess (4%)", (r) => r.cess],
    ["Total tax", (r) => r.total_tax],
  ];
  const max = res ? Math.max(res.new_regime.total_tax, res.old_regime.total_tax, 1) : 1;

  return (
    <div className="page">
      <h1>Regime planner</h1>
      <p className="muted">Enter yearly amounts in rupees. The figures use the 2026-27 slabs, rebate, surcharge and capital gains rates.</p>
      <div className="two-col">
        <div className="card">
          {FIELDS.map(([k, label, hint]) => (
            <label key={k} className="field">
              <span>
                {label}
                <small>{hint}</small>
              </span>
              <input type="number" min={0} step={1000} value={form[k] ?? ""} onChange={(e) => setForm({ ...form, [k]: Number(e.target.value) })} />
            </label>
          ))}
          <label className="field">
            <span>Age</span>
            <input type="number" min={0} max={120} value={form.age ?? 35} onChange={(e) => setForm({ ...form, age: Number(e.target.value) })} />
          </label>
          <label className="field check">
            <span>Resident in India</span>
            <input type="checkbox" checked={resident} onChange={(e) => setResident(e.target.checked)} />
          </label>
          <button className="btn primary wide" onClick={calc}>
            Compare regimes
          </button>
        </div>
        <div>
          {res ? (
            <div className="card">
              <div className="verdict">
                The <strong>{res.better_regime} regime</strong> is lower by <strong>{inr(res.saving)}</strong>.
              </div>
              <div className="bars">
                {(["new", "old"] as const).map((r) => {
                  const v = (r === "new" ? res.new_regime : res.old_regime).total_tax;
                  return (
                    <div key={r} className="bar-row">
                      <span>{r === "new" ? "New" : "Old"}</span>
                      <div className="bar">
                        <div className={`fill ${res.better_regime === r ? "best" : ""}`} style={{ width: `${(v / max) * 100}%` }} />
                      </div>
                      <strong>{inr(v)}</strong>
                    </div>
                  );
                })}
              </div>
              <table className="table compact">
                <thead>
                  <tr>
                    <th />
                    <th className="num">New</th>
                    <th className="num">Old</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(([label, f]) => (
                    <tr key={label} className={label === "Total tax" ? "total" : ""}>
                      <td>{label}</td>
                      <td className="num">{inr(f(res.new_regime))}</td>
                      <td className="num">{inr(f(res.old_regime))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <button
                className="btn ghost"
                onClick={() =>
                  void ask(
                    `Here are my figures for 2026-27: ${JSON.stringify({ ...form, resident })}. The calculator says the ${res.better_regime} regime saves ${inr(res.saving)}. Check this, tell me which regime to choose, and what I could do to pay less tax legally.`,
                  )
                }
              >
                <MessageSquare size={14} /> Ask the assistant how to pay less
              </button>
              <p className="hint">Estimate only. Not modelled: losses brought forward, agricultural income, AMT and foreign tax credit.</p>
            </div>
          ) : (
            <div className="card muted">Results appear here.</div>
          )}
        </div>
      </div>
    </div>
  );
}
