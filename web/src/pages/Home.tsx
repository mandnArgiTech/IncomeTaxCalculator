import { ArrowRight, Bell, BookOpenCheck, CalendarDays, Calculator, CheckCircle2, Circle, Globe2, MessageSquare, ReceiptText, TrendingUp } from "lucide-react";
import { dueSoon, fmtLongDate, useCalendar, whenText, daysUntil } from "../calendar";
import { useApp, type Page } from "../state";


export default function Home() {
  const { go, status, docs } = useApp();
  const cal = useCalendar();
  const days = daysUntil("2026-12-31");
  const steps: Array<[boolean, string, Page]> = [
    [!!status?.api_key.set, "Add your Claude API key", "settings"],
    [!!status?.profile_set, "Tell the assistant about yourself", "settings"],
    [docs.length > 0, "Add your documents (upload or fetch from your accounts)", "documents"],
  ];
  const flows: Array<{ id: Page; icon: React.ReactNode; title: string; text: string }> = [
    { id: "return", icon: <ReceiptText />, title: "Prepare my return", text: "From Form 16, AIS and broker statements to every schedule, checked and computed." },
    { id: "stocks", icon: <TrendingUp />, title: "Indian shares & funds", text: "Import your broker and CAMS/KFintech statements: gains share by share, the ₹1.25 lakh exemption, losses, F&O and dividends." },
    { id: "fastds", icon: <Globe2 />, title: "FAST-DS check", text: "Find foreign assets or income missing from past returns, and what the scheme would cost." },
    { id: "regime", icon: <Calculator />, title: "Regime planner", text: "Old vs new regime, side by side, with the rebate, surcharge and capital gains rules." },
    { id: "deductions", icon: <BookOpenCheck />, title: "Deductions finder", text: "569 tax breaks for 2026-27 with what each is worth, its deadline and the steps to claim it." },
    { id: "calendar", icon: <CalendarDays />, title: "Tax calendar", text: "Every due date for the year, with reminders here and in your own calendar app." },
  ];
  return (
    <div className="page">
      <h1>Good to see you</h1>
      <p className="muted">Your personal tax assistant for India, tax year 2026-27 under the Income-tax Act, 2025.</p>

      {days >= 0 && (
        <div className="card alert">
          <Globe2 size={20} />
          <div>
            <strong>{days === 0 ? "FAST-DS closes today (31 December 2026)." : `FAST-DS closes in ${days} day${days === 1 ? "" : "s"} (31 December 2026).`}</strong>
            <div className="small">If you hold RSUs or other foreign assets, check your past returns now.</div>
          </div>
          <button className="btn primary" onClick={() => go("fastds")}>
            Check now <ArrowRight size={14} />
          </button>
        </div>
      )}

      {(() => {
        // Upcoming dates with reminders on, a month ahead; FAST-DS has its own banner above.
        const soon = dueSoon(cal, 30).filter((e) => !(days >= 0 && e.title.startsWith("FAST-DS")));
        if (!soon.length) return null;
        return (
          <div className="card">
            <div className="row between">
              <h3>
                <Bell size={16} /> Coming up
              </h3>
              <button className="link" onClick={() => go("calendar")}>
                Full calendar
              </button>
            </div>
            {soon.map((e) => {
              const d = daysUntil(e.date);
              return (
                <div key={e.id} className={`due-row ${d <= 7 ? "urgent" : ""}`}>
                  <span className={`tag ${d <= 7 ? "warn" : "neutral"}`}>{whenText(d)}</span>
                  <div>
                    <strong>{e.title}</strong>
                    <div className="small muted">
                      {fmtLongDate(e.date)} · {e.who}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        );
      })()}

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
