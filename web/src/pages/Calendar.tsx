import { Bell, BellOff, CalendarPlus, ExternalLink, MessageSquare } from "lucide-react";
import { useState } from "react";
import { api } from "../api";
import { calendarChanged, daysUntil, fmtLongDate, useCalendar, whenText, type TaxEvent } from "../calendar";
import { useApp } from "../state";

export default function CalendarPage() {
  const cal = useCalendar();
  const { ask } = useApp();
  const [showPast, setShowPast] = useState(false);
  const [busy, setBusy] = useState("");

  if (!cal) return <div className="page"><h1>Tax calendar</h1></div>;
  const upcoming = cal.events.filter((e) => daysUntil(e.date) >= 0);
  const past = cal.events.filter((e) => daysUntil(e.date) < 0).reverse();
  const next = upcoming.find((e) => !e.dismissed);

  const toggle = async (e: TaxEvent) => {
    setBusy(e.id);
    try {
      await api.put(`/calendar/${encodeURIComponent(e.id)}/reminder`, { on: e.dismissed });
      calendarChanged();
    } finally {
      setBusy("");
    }
  };

  const exportIcs = async () => {
    const { ics } = await api.get<{ ics: string }>("/calendar/ics");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([ics], { type: "text/calendar" }));
    a.download = "india-tax-dates.ics";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  const row = (e: TaxEvent) => {
    const d = daysUntil(e.date);
    const urgent = !e.dismissed && d >= 0 && d <= 7;
    return (
      <div key={e.id} className={`card event ${d < 0 ? "past" : ""} ${urgent ? "urgent" : ""} ${e.dismissed ? "off" : ""}`}>
        <div className="event-date">
          <div className="event-day">{Number(e.date.slice(8))}</div>
          <div className="small">{new Date(e.date + "T00:00:00").toLocaleDateString("en-IN", { month: "short", year: "numeric" })}</div>
        </div>
        <div className="event-body">
          <div className="row between">
            <strong>{e.title}</strong>
            <span className={`tag ${urgent ? "warn" : "neutral"}`}>{whenText(d)}</span>
          </div>
          <div className="small">{e.detail}</div>
          <div className="small muted">
            {e.who} · Tax year {e.tax_year}
          </div>
          <div className="small muted event-src">
            {e.sources.map((s) => (
              <a key={s.url} href={s.url} target="_blank" rel="noopener noreferrer">
                {s.title} <ExternalLink size={10} />
              </a>
            ))}
            <span>{e.verification}</span>
          </div>
        </div>
        <div className="event-actions">
          {d >= 0 && (
            <button className={`btn small ${e.dismissed ? "ghost" : ""}`} disabled={busy === e.id} onClick={() => void toggle(e)} title={e.dismissed ? "Turn the reminder on" : "Stop reminding me"}>
              {e.dismissed ? <BellOff size={14} /> : <Bell size={14} />} {e.dismissed ? "Reminder off" : "Reminder on"}
            </button>
          )}
          <button className="btn ghost small" onClick={() => void ask(`Does "${e.title}" (${fmtLongDate(e.date)}) apply to me, and what exactly do I need to do for it?`)}>
            <MessageSquare size={14} /> Does this apply to me?
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="page">
      <div className="row between">
        <h1>Tax calendar</h1>
        <button className="btn" onClick={() => void exportIcs()}>
          <CalendarPlus size={16} /> Add to my calendar
        </button>
      </div>
      <p className="muted">
        {cal.name}. {cal.note}
      </p>
      <p className="hint">
        Reminders show on the Home page and in the sidebar from a week before each date. <em>Add to my calendar</em> saves a file for your calendar app with alerts a week
        and a day before every date that has its reminder on.
      </p>
      {next && (
        <div className="card alert">
          <Bell size={20} />
          <div>
            <strong>
              Next: {next.title}, {whenText(daysUntil(next.date)).toLowerCase()} ({fmtLongDate(next.date)})
            </strong>
            <div className="small">{next.detail}</div>
          </div>
        </div>
      )}
      <h3>Coming up</h3>
      <div className="event-list">{upcoming.map(row)}</div>
      {past.length > 0 && (
        <>
          <button className="link" onClick={() => setShowPast(!showPast)}>
            {showPast ? "Hide" : "Show"} {past.length} past date{past.length === 1 ? "" : "s"}
          </button>
          {showPast && <div className="event-list">{past.map(row)}</div>}
        </>
      )}
    </div>
  );
}
