import { Paperclip, Plus, Send, Square } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import DocPicker from "../components/DocPicker";
import FetchPanel from "../components/FetchPanel";
import Markdown from "../components/Markdown";
import { useApp } from "../state";

const STARTERS = [
  "Fetch my filed ITRs and AIS from the income tax portal",
  "How are RSUs from a US employer taxed in India, at vest and on sale?",
  "Which deductions can I still claim under the new regime?",
  "Explain FAST-DS Category 1 vs Category 2 with an example",
];

export default function Chat() {
  const { messages, ask, busy, stop, newChat, selected } = useApp();
  const [text, setText] = useState("");
  const [showDocs, setShowDocs] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // scrollIntoView returns a promise in newer browsers; an effect must not return it.
    void end.current?.scrollIntoView({ block: "end" });
  }, [messages]);

  const submit = () => {
    if (!text.trim() || busy) return;
    void ask(text);
    setText("");
    setShowDocs(false);
  };

  return (
    <div className="chat">
      <div className="chat-head">
        <h2>Ask your CA</h2>
        <button className="btn ghost small" onClick={() => void newChat()} disabled={busy}>
          <Plus size={14} /> New conversation
        </button>
      </div>
      <div className="chat-log">
        {messages.length === 0 && (
          <div className="empty">
            <p>Ask about Indian income tax, your documents, or your return. I can also open your income tax, Schwab or Fidelity account to fetch documents.</p>
            <div className="starters">
              {STARTERS.map((s) => (
                <button key={s} onClick={() => void ask(s)}>
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}
        {messages.map((m, i) => (
          <div key={i} className={`msg ${m.role}`}>
            {m.role === "user" ? (
              <div className="bubble user">
                {m.text}
                {!!m.attachments?.length && <div className="attach">📎 {m.attachments.join(", ")}</div>}
              </div>
            ) : (
              <div className="bubble assistant">
                {m.thinking && (
                  <details className="thinking">
                    <summary>How I worked this out</summary>
                    <div>{m.thinking}</div>
                  </details>
                )}
                {!!m.steps?.length && (
                  <div className="steps">
                    {m.steps.map((s, j) => (
                      <div key={j}>
                        • {s.label}
                        {s.error && <span className="error"> ({s.error})</span>}
                      </div>
                    ))}
                  </div>
                )}
                {m.text ? <Markdown text={m.text} /> : busy && i === messages.length - 1 ? <div className="typing"><span /><span /><span /></div> : null}
                {m.notices?.map((n) => (
                  <div key={n} className="notice">{n}</div>
                ))}
                {m.errors?.map((e) => (
                  <div key={e} className="error">{e}</div>
                ))}
              </div>
            )}
          </div>
        ))}
        <FetchPanel />
        <div ref={end} />
      </div>
      <div className="composer">
        {showDocs && (
          <div className="card picker-pop">
            <DocPicker />
          </div>
        )}
        <div className="composer-row">
          <button className={`btn icon ${selected.size ? "active" : ""}`} title="Attach documents" onClick={() => setShowDocs(!showDocs)}>
            <Paperclip size={18} />
            {selected.size > 0 && <span className="badge">{selected.size}</span>}
          </button>
          <textarea
            value={text}
            placeholder="Ask a tax question…"
            rows={1}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                submit();
              }
            }}
          />
          {busy ? (
            <button className="btn icon" title="Stop" onClick={stop}>
              <Square size={16} />
            </button>
          ) : (
            <button className="btn primary icon" title="Send" onClick={submit} disabled={!text.trim()}>
              <Send size={16} />
            </button>
          )}
        </div>
        <div className="privacy-line">Your message and any attached documents are sent to the Claude API to answer. Nothing else leaves this computer.</div>
      </div>
    </div>
  );
}
