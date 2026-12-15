import { CheckCircle2, ExternalLink, KeyRound, Lock, ShieldCheck, Trash2, UserRound } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "../api";
import { useApp } from "../state";

function Section({ icon, title, children }: { icon: React.ReactNode; title: string; children: React.ReactNode }) {
  return (
    <div className="card">
      <h3 className="row gap">
        {icon} {title}
      </h3>
      {children}
    </div>
  );
}

export default function Settings() {
  const { status, refreshStatus } = useApp();
  const [key, setKey] = useState("");
  const [keyMsg, setKeyMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [profile, setProfile] = useState("");
  const [profileSaved, setProfileSaved] = useState(false);
  const [pc, setPc] = useState({ current: "", next: "", again: "" });
  const [pcMsg, setPcMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [erasePass, setErasePass] = useState("");

  useEffect(() => {
    api.get<{ text: string }>("/profile").then((p) => setProfile(p.text));
  }, []);

  return (
    <div className="page">
      <h1>Settings</h1>

      <Section icon={<KeyRound size={18} />} title="Claude API key">
        <p className="muted small">
          The assistant uses your own Claude Platform account. Create a key at{" "}
          <a href="https://platform.claude.com/settings/keys" target="_blank" rel="noopener noreferrer">
            platform.claude.com <ExternalLink size={11} />
          </a>{" "}
          and paste it here. It is checked, then stored encrypted.
        </p>
        {status?.api_key.set && (
          <div className="ok-line">
            <CheckCircle2 size={14} /> Key saved ({status.api_key.hint}){status.api_key.source === "environment" ? " from the environment" : ""}. Model: {status.model}
          </div>
        )}
        <form
          className="row gap"
          onSubmit={async (e) => {
            e.preventDefault();
            setSaving(true);
            setKeyMsg(null);
            try {
              await api.put("/settings/api-key", { key });
              setKey("");
              setKeyMsg({ ok: true, text: "Key works and is saved." });
              await refreshStatus();
            } catch (err) {
              setKeyMsg({ ok: false, text: (err as Error).message });
            } finally {
              setSaving(false);
            }
          }}
        >
          <input type="password" className="grow" placeholder="sk-ant-…" value={key} onChange={(e) => setKey(e.target.value)} autoComplete="off" />
          <button className="btn primary" disabled={!key || saving}>
            {saving ? "Checking…" : "Save key"}
          </button>
          {status?.api_key.source === "app" && (
            <button
              type="button"
              className="btn ghost"
              onClick={async () => {
                await api.del("/settings/api-key");
                await refreshStatus();
              }}
            >
              Remove
            </button>
          )}
        </form>
        {keyMsg && <div className={keyMsg.ok ? "ok-line" : "error"}>{keyMsg.text}</div>}
      </Section>

      <Section icon={<UserRound size={18} />} title="About me">
        <p className="muted small">A few lines the assistant reads before every answer: residency, age, employer, brokers, which returns you filed. Encrypted like everything else.</p>
        <textarea
          className="profile"
          rows={6}
          value={profile}
          placeholder={"Resident individual, age 38, salaried.\nEmployer: US parent company; RSUs vest quarterly, held at Schwab and Fidelity.\nFiled ITR-2 for AY 2024-25 to 2026-27."}
          onChange={(e) => {
            setProfile(e.target.value);
            setProfileSaved(false);
          }}
        />
        <div className="row gap">
          <button
            className="btn primary"
            onClick={async () => {
              await api.put("/profile", { text: profile });
              setProfileSaved(true);
              await refreshStatus();
            }}
          >
            Save
          </button>
          {profileSaved && <span className="ok-line">Saved</span>}
        </div>
      </Section>

      <Section icon={<ShieldCheck size={18} />} title="Privacy: what leaves this computer">
        <ul className="small">
          <li>Your questions, and the documents you attach, go to the Claude API (Anthropic) over HTTPS so the assistant can answer. Anthropic's API terms apply to that data.</li>
          <li>Your saved logins are typed only into the matching website (income tax portal, Schwab, Fidelity) when you choose Fetch documents.</li>
          <li>Nothing else: no analytics, no telemetry, no other servers. Documents, return drafts, logins and the API key are encrypted on this computer with your passcode.</li>
          <li>The app locks itself after {status?.idle_lock_minutes ?? 15} minutes without activity.</li>
        </ul>
      </Section>

      <Section icon={<Lock size={18} />} title="Change passcode">
        <form
          className="stack"
          onSubmit={async (e) => {
            e.preventDefault();
            setPcMsg(null);
            if (pc.next !== pc.again) return setPcMsg({ ok: false, text: "The new passcodes don't match." });
            try {
              await api.post("/settings/passcode", { current: pc.current, next: pc.next });
              setPc({ current: "", next: "", again: "" });
              setPcMsg({ ok: true, text: "Passcode changed." });
            } catch (err) {
              setPcMsg({ ok: false, text: (err as Error).message });
            }
          }}
        >
          <input type="password" placeholder="Current passcode" value={pc.current} onChange={(e) => setPc({ ...pc, current: e.target.value })} />
          <input type="password" placeholder="New passcode (8+ characters)" value={pc.next} onChange={(e) => setPc({ ...pc, next: e.target.value })} />
          <input type="password" placeholder="Repeat new passcode" value={pc.again} onChange={(e) => setPc({ ...pc, again: e.target.value })} />
          <button className="btn primary" disabled={!pc.current || !pc.next}>
            Change passcode
          </button>
          {pcMsg && <div className={pcMsg.ok ? "ok-line" : "error"}>{pcMsg.text}</div>}
        </form>
      </Section>

      <Section icon={<ExternalLink size={18} />} title="Browser for fetching documents">
        <p className="muted small">
          Fetching documents opens Google Chrome or Microsoft Edge from this computer in a separate, private window that has none of your own browsing data and keeps nothing after it closes.
          If neither is installed, install one of them.
        </p>
      </Section>

      <Section icon={<Trash2 size={18} />} title="Erase all data">
        <p className="muted small">Deletes every document, return draft, saved login, the API key and the passcode from this computer. This cannot be undone.</p>
        <div className="row gap">
          <input type="password" placeholder="Passcode to confirm" value={erasePass} onChange={(e) => setErasePass(e.target.value)} />
          <button
            className="btn danger"
            disabled={!erasePass}
            onClick={async () => {
              if (!confirm("Erase everything this app has stored on this computer?")) return;
              try {
                await api.post("/settings/erase", { passcode: erasePass });
              } catch {
                /* the app locks itself */
              }
              location.reload();
            }}
          >
            Erase everything
          </button>
        </div>
      </Section>
    </div>
  );
}
