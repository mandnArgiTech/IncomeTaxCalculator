import { FileText, MessageSquare, Trash2, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { api, type DocItem } from "../api";
import { useApp } from "../state";

const SOURCE: Record<string, string> = { upload: "Uploaded", incometax: "Income tax portal", schwab: "Schwab", fidelity: "Fidelity" };

export default function Documents() {
  const { docs, refreshDocs, selected, setSelected, ask } = useApp();
  const input = useRef<HTMLInputElement>(null);
  const [drag, setDrag] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const upload = async (files: FileList | File[]) => {
    setError("");
    const fd = new FormData();
    for (const f of files) fd.append("files", f);
    setBusy(true);
    try {
      const added = await api.post<DocItem[]>("/documents", fd);
      setSelected(new Set([...selected, ...added.map((d) => d.id)]));
      await refreshDocs();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const chosen = docs.filter((d) => selected.has(d.id));
  return (
    <div className="page">
      <h1>Documents</h1>
      <p className="muted">ITR PDFs or JSON, Form 16, AIS, 26AS, broker statements, 1042-S, award history. Stored encrypted on this computer.</p>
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
        <Upload size={22} />
        <div>{busy ? "Encrypting and saving…" : "Drop files here or click to choose"}</div>
        <div className="muted small">PDF, JSON, CSV, TXT or images, up to 25 MB each. Password-protected PDFs are unlocked with the PDF passwords saved under Accounts.</div>
        <input ref={input} type="file" multiple hidden accept=".pdf,.json,.csv,.txt,.md,.xml,.tsv,.xlsx,.png,.jpg,.jpeg,.webp" onChange={(e) => e.target.files && upload(e.target.files)} />
      </div>
      {error && <div className="error">{error}</div>}

      {chosen.length > 0 && (
        <div className="card row between">
          <span>{chosen.length} selected</span>
          <button className="btn primary" onClick={() => void ask("Review these documents. Summarise what each one shows for my taxes, list the key figures, and flag anything I should act on.", chosen.map((d) => d.id))}>
            <MessageSquare size={14} /> Review with the assistant
          </button>
        </div>
      )}

      <table className="table">
        <thead>
          <tr>
            <th />
            <th>Name</th>
            <th>From</th>
            <th>Size</th>
            <th>Added</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {docs.map((d) => (
            <tr key={d.id}>
              <td>
                <input
                  type="checkbox"
                  checked={selected.has(d.id)}
                  onChange={(e) => {
                    const s = new Set(selected);
                    if (e.target.checked) s.add(d.id);
                    else s.delete(d.id);
                    setSelected(s);
                  }}
                />
              </td>
              <td>
                <FileText size={14} /> {d.name} {d.note && <span className="tag warn">{d.note.split(":")[0]}</span>}
                {d.in_chat && <span className="tag">in chat</span>}
              </td>
              <td>{SOURCE[d.source] ?? d.source}</td>
              <td>{(d.bytes / 1024).toFixed(0)} KB</td>
              <td>{new Date(d.added_at).toLocaleDateString("en-IN")}</td>
              <td>
                <button
                  className="btn icon ghost"
                  title="Delete from this computer"
                  onClick={async () => {
                    if (!confirm(`Delete ${d.name} from this computer?`)) return;
                    await api.del(`/documents/${d.id}`);
                    await refreshDocs();
                  }}
                >
                  <Trash2 size={14} />
                </button>
              </td>
            </tr>
          ))}
          {!docs.length && (
            <tr>
              <td colSpan={6} className="muted center">
                No documents yet.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
