import { FileText } from "lucide-react";
import { useApp } from "../state";

/** Tick documents to attach. Documents already in the chat are shown as attached. */
export default function DocPicker({ filter }: { filter?: (source: string) => boolean }) {
  const { docs, selected, setSelected } = useApp();
  const list = docs.filter((d) => !filter || filter(d.source));
  if (!list.length) return <p className="muted small">No documents yet. Upload them or fetch them from your accounts.</p>;
  return (
    <div className="doc-picker">
      {list.map((d) => (
        <label key={d.id} className={`doc-pick ${d.in_chat ? "in-chat" : ""}`}>
          <input
            type="checkbox"
            disabled={d.in_chat}
            checked={d.in_chat || selected.has(d.id)}
            onChange={(e) => {
              const s = new Set(selected);
              if (e.target.checked) s.add(d.id);
              else s.delete(d.id);
              setSelected(s);
            }}
          />
          <FileText size={14} />
          <span className="name">{d.name}</span>
          {d.in_chat && <span className="tag">in chat</span>}
          {d.note && <span className="tag warn">{d.note.split(":")[0]}</span>}
        </label>
      ))}
    </div>
  );
}
