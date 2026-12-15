import { ExternalLink, MessageSquare, Search } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { api } from "../api";
import { useApp } from "../state";

interface Break {
  id: string;
  title: string;
  category?: string;
  regime?: string;
  kind?: string;
  section?: string;
  legacy?: string;
  amount?: string;
  label?: string;
  summary?: string;
  eligibility?: string;
  action?: string;
  timing?: string;
  situations?: string[];
  sources?: Array<{ title: string; url: string }>;
  verification?: string;
}
interface Meta {
  regimes: Record<string, string>;
  categories: Record<string, string>;
  situations: Record<string, string>;
  count: number;
  edition: string;
}

export default function Deductions() {
  const { ask } = useApp();
  const [all, setAll] = useState<Break[]>([]);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [q, setQ] = useState("");
  const [regime, setRegime] = useState("any");
  const [category, setCategory] = useState("all");
  const [situation, setSituation] = useState("any");
  const [open, setOpen] = useState<Break | null>(null);

  useEffect(() => {
    api.get<Break[]>("/knowledge/breaks").then(setAll);
    api.get<Meta>("/knowledge/meta").then(setMeta);
  }, []);

  const list = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    return all.filter((b) => {
      if (b.section?.startsWith("Not in")) return false;
      if (regime !== "any" && b.regime !== regime && b.regime !== "both") return false;
      if (category !== "all" && b.category !== category) return false;
      if (situation !== "any" && !(b.situations ?? []).includes(situation)) return false;
      const hay = `${b.title} ${b.summary} ${b.section} ${b.legacy} ${b.id}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    });
  }, [all, q, regime, category, situation]);

  return (
    <div className="page">
      <h1>Deductions finder</h1>
      <p className="muted">{meta ? `${meta.count} tax breaks for ${meta.edition}.` : ""} Filter by what applies to you, then ask whether you qualify.</p>
      <div className="filters">
        <div className="search">
          <Search size={16} />
          <input placeholder="Search: rent, 80C, NPS, foreign tax credit…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <select value={regime} onChange={(e) => setRegime(e.target.value)}>
          <option value="any">Any regime</option>
          <option value="new">Allowed in the new regime</option>
          <option value="old">Old regime</option>
        </select>
        <select value={category} onChange={(e) => setCategory(e.target.value)}>
          {meta && Object.entries(meta.categories).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <select value={situation} onChange={(e) => setSituation(e.target.value)}>
          <option value="any">Anyone</option>
          {meta && Object.entries(meta.situations).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </div>
      <div className="muted small">{list.length} shown</div>
      <div className="break-list">
        {list.slice(0, 200).map((b) => (
          <button key={b.id} className="card break" onClick={() => setOpen(b)}>
            <div className="row between">
              <strong>{b.title}</strong>
              <span className={`pill ${b.regime}`}>{meta?.regimes[b.regime ?? ""] ?? b.regime}</span>
            </div>
            <div className="small muted">
              {b.section}
              {b.legacy ? ` · old ${b.legacy}` : ""} · {b.amount}
            </div>
            <div className="small">{b.summary}</div>
          </button>
        ))}
      </div>
      {open && (
        <div className="drawer-back" onClick={() => setOpen(null)}>
          <aside className="drawer" onClick={(e) => e.stopPropagation()}>
            <button className="btn ghost small close" onClick={() => setOpen(null)}>
              Close
            </button>
            <h2>{open.title}</h2>
            <div className="muted small">
              {open.section}
              {open.legacy ? ` (old section ${open.legacy})` : ""} · {meta?.regimes[open.regime ?? ""]}
            </div>
            <div className="amount">{open.amount}</div>
            <p>{open.summary}</p>
            {open.eligibility && (
              <>
                <h4>Who qualifies</h4>
                <p>{open.eligibility}</p>
              </>
            )}
            {open.action && (
              <>
                <h4>What to do</h4>
                <p>{open.action}</p>
              </>
            )}
            {open.timing && <p className="small muted">{open.timing}</p>}
            {!!open.sources?.length && (
              <>
                <h4>Sources</h4>
                <ul className="small">
                  {open.sources.map((s) => (
                    <li key={s.url}>
                      <a href={s.url} target="_blank" rel="noopener noreferrer">
                        {s.title} <ExternalLink size={11} />
                      </a>
                    </li>
                  ))}
                </ul>
              </>
            )}
            {open.verification && <p className="hint">{open.verification}</p>}
            <button className="btn primary" onClick={() => void ask(`Do I qualify for "${open.title}" (${open.id}) for 2026-27, and how much would it save me? Ask me anything you need to know.`)}>
              <MessageSquare size={14} /> Do I qualify?
            </button>
          </aside>
        </div>
      )}
    </div>
  );
}
