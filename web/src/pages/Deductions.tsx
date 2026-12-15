import { AlertTriangle, CalendarClock, ExternalLink, FileCheck2, Info, MessageSquare, Search } from "lucide-react";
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
  worth?: string;
  worth_up_to?: number | null;
  deadline?: string | null;
  deadline_words?: string;
  steps?: Array<{ step: string; detail: string }>;
  what_you_need?: string[];
  watch_out?: string[];
  guidance_level?: "specific" | "general";
  topic?: string;
  guidance_note?: string;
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
  const [sort, setSort] = useState("relevance");
  const [topic, setTopic] = useState("any");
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
      if (topic !== "any" && b.topic !== topic) return false;
      const hay = `${b.title} ${b.summary} ${b.section} ${b.legacy} ${b.id}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    });
  }, [all, q, regime, category, situation, topic]);
  const sorted = useMemo(() => {
    if (sort === "worth") return [...list].sort((a, b) => (b.worth_up_to ?? -1) - (a.worth_up_to ?? -1));
    if (sort === "deadline") return [...list].sort((a, b) => (a.deadline ?? "9999").localeCompare(b.deadline ?? "9999"));
    if (sort === "specific") return [...list].sort((a, b) => Number(b.guidance_level === "specific") - Number(a.guidance_level === "specific"));
    return list;
  }, [list, sort]);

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
        <select value={topic} onChange={(e) => setTopic(e.target.value)} aria-label="Topic">
          <option value="any">All topics</option>
          <option value="indian-stocks">Indian shares, funds and F&amp;O</option>
        </select>
        <select value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Sort">
          <option value="relevance">Sort: catalogue order</option>
          <option value="worth">Sort: biggest saving first</option>
          <option value="deadline">Sort: earliest deadline first</option>
          <option value="specific">Sort: specific guidance first</option>
        </select>
      </div>
      <div className="muted small">{list.length} shown</div>
      <div className="break-list">
        {sorted.slice(0, 200).map((b) => (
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
            <div className="break-meta small">
              {!!b.worth_up_to && <span className="tag">Saves up to {inr(b.worth_up_to)}</span>}
              {b.deadline && <span className="tag neutral">By {fmtDate(b.deadline)}</span>}
              <GuidanceTag level={b.guidance_level} />
            </div>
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
            <div className={`guidance-box ${open.guidance_level ?? "general"}`}>
              <Info size={14} />
              <div>
                <strong>{open.guidance_level === "specific" ? "Specific guidance" : "General guidance"}</strong>
                {open.guidance_note && <div className="small">{open.guidance_note}</div>}
              </div>
            </div>
            {open.worth && (
              <>
                <h4>What it's worth</h4>
                <p>{open.worth}</p>
              </>
            )}
            {(open.deadline_words || open.deadline) && (
              <>
                <h4>
                  <CalendarClock size={14} /> Deadline
                </h4>
                <p>{open.deadline_words || fmtDate(open.deadline!)}</p>
              </>
            )}
            {open.eligibility && (
              <>
                <h4>Who qualifies</h4>
                <p>{open.eligibility}</p>
              </>
            )}
            {open.steps?.length ? (
              <>
                <h4>Steps</h4>
                <ol className="steps">
                  {open.steps.map((st, i) => (
                    <li key={i}>
                      <strong>{st.step}.</strong> {st.detail}
                    </li>
                  ))}
                </ol>
              </>
            ) : (
              open.action && (
                <>
                  <h4>What to do</h4>
                  <p>{open.action}</p>
                </>
              )
            )}
            {!!open.what_you_need?.length && (
              <>
                <h4>
                  <FileCheck2 size={14} /> What you need
                </h4>
                <ul>
                  {open.what_you_need.map((w) => (
                    <li key={w}>{w}</li>
                  ))}
                </ul>
              </>
            )}
            {!!open.watch_out?.length && (
              <>
                <h4>
                  <AlertTriangle size={14} /> Watch out
                </h4>
                <ul className="watch">
                  {open.watch_out.map((w) => (
                    <li key={w}>{w}</li>
                  ))}
                </ul>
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

const inr = (n: number) => "₹" + n.toLocaleString("en-IN");
const fmtDate = (d: string) => new Date(d + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

function GuidanceTag({ level }: { level?: string }) {
  return level === "specific" ? (
    <span className="tag" title="Written for this entry from the Act and the Department's pages">Specific guidance</span>
  ) : (
    <span className="tag warn" title="Assembled from this entry's own text; not separately verified">General guidance</span>
  );
}
