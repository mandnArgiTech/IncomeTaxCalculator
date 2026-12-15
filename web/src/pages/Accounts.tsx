import { Download, KeyRound, ShieldCheck, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { api, type Account } from "../api";
import FetchPanel from "../components/FetchPanel";
import { useApp } from "../state";

export function useAccounts() {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const refresh = async () => setAccounts(await api.get<Account[]>("/accounts"));
  useEffect(() => {
    void refresh();
  }, []);
  return { accounts, refresh };
}

export function FetchButton({ site, label = "Fetch documents" }: { site: string; label?: string }) {
  const { bumpFetch } = useApp();
  const [error, setError] = useState("");
  return (
    <>
      <button
        className="btn primary small"
        onClick={async () => {
          setError("");
          try {
            const st = await api.post<{ state: string; message?: string }>(`/accounts/${site}/fetch`);
            if (st.state === "error") setError(st.message ?? "Could not open the browser");
            bumpFetch();
          } catch (e) {
            setError((e as Error).message);
          }
        }}
      >
        <Download size={14} /> {label}
      </button>
      {error && <div className="error small">{error}</div>}
    </>
  );
}

function LoginForm({ a, onSaved }: { a: Account; onSaved: () => void }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [pdf, setPdf] = useState("");
  const [error, setError] = useState("");
  return (
    <form
      className="login-form"
      autoComplete="off"
      onSubmit={async (e) => {
        e.preventDefault();
        try {
          await api.put(`/accounts/${a.site}`, { username, password, pdf_password: pdf });
          setUsername("");
          setPassword("");
          setPdf("");
          onSaved();
        } catch (err) {
          setError((err as Error).message);
        }
      }}
    >
      <input placeholder={a.username_label} value={username} onChange={(e) => setUsername(e.target.value)} />
      <input type="password" placeholder="Password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" />
      {a.pdf_password_hint && (
        <>
          <input type="password" placeholder="PDF password (optional)" value={pdf} onChange={(e) => setPdf(e.target.value)} autoComplete="new-password" />
          <div className="hint">{a.pdf_password_hint}</div>
        </>
      )}
      {error && <div className="error small">{error}</div>}
      <button className="btn primary small" disabled={!username || !password}>
        <KeyRound size={14} /> Save encrypted
      </button>
    </form>
  );
}

export default function Accounts() {
  const { accounts, refresh } = useAccounts();
  const [editing, setEditing] = useState<string | null>(null);
  return (
    <div className="page">
      <h1>Accounts</h1>
      <p className="muted">Save your logins once. When you fetch documents, the app opens the site in a private browser window and fills in your login. You type the OTP or captcha, then download what you need; every download is saved here, encrypted.</p>
      <div className="grid">
        {accounts.map((a) => (
          <div key={a.site} className="card">
            <h3>{a.name}</h3>
            <div className="muted small">{a.saved ? `Saved as ${a.username}${a.pdf_password_saved ? " · PDF password saved" : ""}` : "No login saved"}</div>
            <div className="row gap wrap" style={{ marginTop: 10 }}>
              <FetchButton site={a.site} />
              <button className="btn ghost small" onClick={() => setEditing(editing === a.site ? null : a.site)}>
                {a.saved ? "Change login" : "Save login"}
              </button>
              {a.saved && (
                <button
                  className="btn ghost small"
                  onClick={async () => {
                    await api.del(`/accounts/${a.site}`);
                    void refresh();
                  }}
                >
                  <Trash2 size={12} /> Forget
                </button>
              )}
            </div>
            {editing === a.site && (
              <LoginForm
                a={a}
                onSaved={() => {
                  setEditing(null);
                  void refresh();
                }}
              />
            )}
            <details className="small">
              <summary>Where to find each document</summary>
              <ul>
                {a.guide.map((g) => (
                  <li key={g}>{g}</li>
                ))}
              </ul>
            </details>
          </div>
        ))}
      </div>
      <FetchPanel />
      <div className="card info">
        <ShieldCheck size={18} />
        <div className="small">
          Your logins are encrypted with your passcode and are only ever typed into the matching website over HTTPS. They are never shown again,
          never sent to Claude, and the browser window keeps no cookies after you close it. One-time passwords and captchas are always yours to enter.
        </div>
      </div>
    </div>
  );
}
