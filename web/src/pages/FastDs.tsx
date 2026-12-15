import { AlertTriangle, Globe2, Upload } from "lucide-react";
import { useState } from "react";
import DocPicker from "../components/DocPicker";
import FetchPanel from "../components/FetchPanel";
import { useApp } from "../state";
import { FetchButton } from "./Accounts";

const YEARS = ["AY 2026-27 (FY 2025-26)", "AY 2025-26 (FY 2024-25)", "AY 2024-25 (FY 2023-24)", "Earlier years"];

export default function FastDs() {
  const { ask, go, selected } = useApp();
  const [years, setYears] = useState<string[]>(YEARS.slice(0, 3));
  const days = Math.ceil((new Date("2026-12-31T23:59:59+05:30").getTime() - Date.now()) / 86_400_000);

  const run = () =>
    ask(
      `Run a FAST-DS 2026 check on my returns for: ${years.join(", ")}. Use the attached ITRs and broker documents (Schwab, Fidelity). ` +
        "For each year, make a table of what the broker statements show (accounts, shares held, vests, sales, dividends, tax withheld, peak and closing values in the Schedule FA reporting period, converted at the SBI TT buying rate with the rate stated) against what the return reports in Schedules FA, FSI, TR and OS. " +
        "Then list every gap, its FAST-DS category, the amount payable under the scheme, and what I should do before 31 December 2026. Tell me which documents are missing for a complete check.",
    );

  return (
    <div className="page">
      <h1>
        <Globe2 /> FAST-DS check
      </h1>
      <div className="card alert">
        <AlertTriangle size={20} />
        <div>
          <strong>The scheme closes on 31 December 2026{days > 0 ? `, in ${days} days` : ""}.</strong>
          <div className="small">
            It covers foreign assets or income left out of past returns. Category 1 (untaxed asset or income, up to ₹1 crore) costs 60% of the value. Category 2 (asset bought from
            taxed or non-resident income but not reported, under ₹5 crore) costs a flat ₹1 lakh. RSUs from a foreign employer are the most common case.
          </div>
        </div>
      </div>

      <div className="step">
        <div className="step-num">1</div>
        <div className="grow">
          <h3>Which returns should I check?</h3>
          <div className="row wrap gap">
            {YEARS.map((y) => (
              <label key={y} className="chip">
                <input type="checkbox" checked={years.includes(y)} onChange={(e) => setYears(e.target.checked ? [...years, y] : years.filter((x) => x !== y))} /> {y}
              </label>
            ))}
          </div>
        </div>
      </div>

      <div className="step">
        <div className="step-num">2</div>
        <div className="grow">
          <h3>Get the documents</h3>
          <ul className="small">
            <li>
              <strong>Each filed return</strong> (full PDF or JSON) and its AIS from the income tax portal.
            </li>
            <li>
              <strong>Schwab and Fidelity</strong>: the December statement for each year, Form 1042-S, and the award, vest, sale and dividend history.
            </li>
          </ul>
          <div className="row wrap gap">
            <FetchButton site="incometax" label="Fetch from income tax portal" />
            <FetchButton site="schwab" label="Fetch from Schwab" />
            <FetchButton site="fidelity" label="Fetch from Fidelity" />
            <button className="btn ghost small" onClick={() => go("documents")}>
              <Upload size={14} /> Upload files
            </button>
          </div>
          <FetchPanel />
        </div>
      </div>

      <div className="step">
        <div className="step-num">3</div>
        <div className="grow">
          <h3>Choose the documents to check</h3>
          <DocPicker />
        </div>
      </div>

      <div className="step">
        <div className="step-num">4</div>
        <div className="grow">
          <h3>Run the check</h3>
          <p className="muted small">The assistant compares the statements with each return, year by year, and estimates what the scheme would cost for each gap.</p>
          <button className="btn primary" disabled={!years.length} onClick={() => void run()}>
            Check {selected.size ? `${selected.size} document${selected.size > 1 ? "s" : ""}` : "my returns"}
          </button>
        </div>
      </div>
    </div>
  );
}
