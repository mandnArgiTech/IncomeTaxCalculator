import { CheckCircle2, ExternalLink, Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import { api, type FetchStatus } from "../api";
import { useApp } from "../state";

/** Shows the open browser window's status and the files saved so far. */
export default function FetchPanel() {
  const { fetchVersion, refreshDocs, selected, setSelected } = useApp();
  const [st, setSt] = useState<FetchStatus>({ state: "idle" });

  useEffect(() => {
    let alive = true;
    let seen = 0;
    const tick = async () => {
      const s = await api.get<FetchStatus>("/fetch").catch(() => null);
      if (!alive || !s) return;
      setSt(s);
      const files = s.files ?? [];
      if (files.length > seen) {
        const add = files.slice(seen).filter((f) => f.id).map((f) => f.id!);
        seen = files.length;
        if (add.length) {
          setSelected(new Set([...selected, ...add]));
          void refreshDocs();
        }
      }
    };
    void tick();
    const t = setInterval(tick, 2000);
    return () => {
      alive = false;
      clearInterval(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fetchVersion]);

  if (st.state === "idle") return null;
  const open = st.state === "open" || st.state === "starting";
  return (
    <div className={`card fetch ${st.state}`}>
      <div className="row between">
        <strong>
          {open && <Loader2 size={14} className="spin" />} {st.site_name}: {open ? "browser window open" : st.state}
        </strong>
        {open && (
          <button className="btn primary small" onClick={async () => setSt(await api.post<FetchStatus>("/fetch/close"))}>
            Done, close browser
          </button>
        )}
      </div>
      <p className="muted small">{st.message}</p>
      {open && st.guide && (
        <ol className="guide">
          {st.guide.map((g) => (
            <li key={g}>{g}</li>
          ))}
        </ol>
      )}
      {open && !!st.shortcuts?.length && (
        <div className="row wrap gap">
          {st.shortcuts.map((label) => (
            <button key={label} className="btn ghost small" onClick={() => api.post("/fetch/shortcut", { label })}>
              <ExternalLink size={12} /> {label}
            </button>
          ))}
        </div>
      )}
      <div className="files">
        {(st.files ?? []).length === 0 ? (
          <span className="muted small">No files downloaded yet.</span>
        ) : (
          st.files!.map((f, i) => (
            <div key={i} className="small">
              <CheckCircle2 size={12} /> {f.name} {f.note && <span className="tag">{f.note.split(":")[0]}</span>}
              {f.error && <span className="error"> {f.error}</span>}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
