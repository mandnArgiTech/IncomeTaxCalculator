import { Lock, ShieldCheck } from "lucide-react";
import { useEffect, useState } from "react";

export default function LockScreen({ onUnlocked }: { onUnlocked: (token: string) => void }) {
  const [hasPasscode, setHasPasscode] = useState<boolean | null>(null);
  const [pass, setPass] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [working, setWorking] = useState(false);

  useEffect(() => {
    fetch("/api/lock-state").then((r) => r.json()).then((s) => setHasPasscode(s.has_passcode));
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (!hasPasscode) {
      if (pass.length < 8) return setError("Use at least 8 characters.");
      if (pass !== confirm) return setError("The two passcodes don't match.");
    }
    setWorking(true);
    try {
      const res = await fetch(hasPasscode ? "/api/unlock" : "/api/setup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ passcode: pass }),
      });
      const data = await res.json();
      if (!res.ok) {
        const wait = Math.ceil((data.retry_after_ms ?? 0) / 1000);
        setError(wait ? `Wrong passcode. Try again in ${wait} seconds.` : data.detail || "Could not unlock.");
        return;
      }
      setPass("");
      setConfirm("");
      onUnlocked(data.token);
    } finally {
      setWorking(false);
    }
  };

  if (hasPasscode === null) return <div className="lock-wrap" />;
  return (
    <div className="lock-wrap">
      <form className="lock-card" onSubmit={submit}>
        <div className="logo big">₹</div>
        <h1>CA Assistant</h1>
        {hasPasscode ? (
          <p className="muted">Enter your passcode to unlock your tax data.</p>
        ) : (
          <>
            <p className="muted">Create a passcode. It encrypts your documents, logins and API key on this computer.</p>
            <p className="hint">
              There is no way to recover it. If you forget it, you can erase the app's data and start again, but your saved documents will be lost.
            </p>
          </>
        )}
        <input type="password" autoFocus placeholder="Passcode" value={pass} onChange={(e) => setPass(e.target.value)} autoComplete={hasPasscode ? "current-password" : "new-password"} />
        {!hasPasscode && (
          <input type="password" placeholder="Repeat passcode" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" />
        )}
        {error && <div className="error">{error}</div>}
        <button className="btn primary wide" disabled={working || !pass}>
          <Lock size={16} /> {working ? "Working…" : hasPasscode ? "Unlock" : "Create passcode"}
        </button>
        <div className="secure-note center">
          <ShieldCheck size={14} /> Everything stays encrypted on this computer.
        </div>
      </form>
    </div>
  );
}
