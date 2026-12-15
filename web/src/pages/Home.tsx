import { ArrowRight, BookOpenCheck, Calculator, CheckCircle2, Circle, Globe2, MessageSquare, ReceiptText } from "lucide-react";
import { useApp, type Page } from "../state";

const FAST_DS_DEADLINE = new Date("2026-12-31T23:59:59+05:30");

export default function Home() {
  const { go, status, docs } = useApp();
  const days = Math.ceil((FAST_DS_DEADLINE.getTime() - Date.now()) / 86_400_000);
  const steps: Array<[boolean, string, Page]> = [
    [!!status?.api_key.set, "Add your Claude API key", "settings"],
    [!!status?.profile_set, "Tell the assistant about yourself", "settings"],
    [docs.length > 0, "Add your documents (upload or fetch from your accounts)", "documents"],
  ];
  const flows: Array<{ id: Page; icon: React.ReactNode; title: string; text: string }> = [
    { id: "return", icon: <ReceiptText />, title: "Prepare my return", text: "From Form 16, AIS and broker statements to every schedule, checked and computed." },
    { id: "fastds", icon: <Globe2 />, title: "FAST-DS check", text: "Find foreign assets or income missing from past returns, and what the scheme would cost." },
    { id: "regime", icon: <Calculator />, title: "Regime planner", text: "Old vs new regime, side by side, with the rebate, surcharge and capital gains rules." },
    { id: "deductions", icon: <BookOpenCheck />, title: "Deductions finder", text: "Browse 534 tax breaks for 2026-27 and check which ones fit you." },
  ];
  return (
    <div className="page">
      <h1>Good to see you</h1>
      <p className="muted">Your personal tax assistant for India, tax year 2026-27 under the Income-tax Act, 2025.</p>

      {days > 0 && (
        <div className="card alert">
          <Globe2 size={20} />
          <div>
            <strong>FAST-DS closes in {days} day{days === 1 ? "" : "s"} (31 December 2026).</strong>
            <div className="small">If you hold RSUs or other foreign assets, check your past returns now.</div>
          </div>
          <button className="btn primary" onClick={() => go("fastds")}>
            Check now <ArrowRight size={14} />
          </button>
        </div>
      )}

      {steps.some(([done]) => !done) && (
        <div className="card">
          <h3>Get set up</h3>
          {steps.map(([done, label, target]) => (
            <button key={label} className="setup-step" onClick={() => go(target)}>
              {done ? <CheckCircle2 size={16} className="ok" /> : <Circle size={16} />} {label}
            </button>
          ))}
        </div>
      )}

      <div className="grid">
        {flows.map((f) => (
          <button key={f.id} className="card flow" onClick={() => go(f.id)}>
            <div className="flow-icon">{f.icon}</div>
            <h3>{f.title}</h3>
            <p className="muted small">{f.text}</p>
          </button>
        ))}
      </div>

      <button className="card ask-card" onClick={() => go("chat")}>
        <MessageSquare size={18} /> Ask anything about your taxes
      </button>
    </div>
  );
}
