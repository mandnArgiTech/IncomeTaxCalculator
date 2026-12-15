import {
  BookOpenCheck, CalendarDays, Calculator, FileStack, Globe2, Home, KeyRound, Lock, MessageSquare, ReceiptText, Settings as Cog, ShieldCheck, TrendingUp,
} from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { api, setOnLocked, setToken } from "./api";
import LockScreen from "./pages/LockScreen";
import HomePage from "./pages/Home";
import ChatPage from "./pages/Chat";
import ReturnPage from "./pages/Return";
import FastDsPage from "./pages/FastDs";
import RegimePage from "./pages/Regime";
import DeductionsPage from "./pages/Deductions";
import CalendarPage from "./pages/Calendar";
import StocksPage from "./pages/Stocks";
import { dueSoon, useCalendar } from "./calendar";
import DocumentsPage from "./pages/Documents";
import AccountsPage from "./pages/Accounts";
import SettingsPage from "./pages/Settings";
import { AppProvider, useApp, type Page } from "./state";

const NAV: Array<{ id: Page; label: string; icon: ReactNode; group?: string }> = [
  { id: "home", label: "Home", icon: <Home size={18} /> },
  { id: "chat", label: "Ask your CA", icon: <MessageSquare size={18} /> },
  { id: "return", label: "Prepare my return", icon: <ReceiptText size={18} />, group: "Guided" },
  { id: "stocks", label: "Indian shares & funds", icon: <TrendingUp size={18} />, group: "Guided" },
  { id: "fastds", label: "FAST-DS check", icon: <Globe2 size={18} />, group: "Guided" },
  { id: "regime", label: "Regime planner", icon: <Calculator size={18} />, group: "Guided" },
  { id: "deductions", label: "Deductions finder", icon: <BookOpenCheck size={18} />, group: "Guided" },
  { id: "calendar", label: "Tax calendar", icon: <CalendarDays size={18} />, group: "Guided" },
  { id: "documents", label: "Documents", icon: <FileStack size={18} />, group: "Your data" },
  { id: "accounts", label: "Accounts", icon: <KeyRound size={18} />, group: "Your data" },
  { id: "settings", label: "Settings", icon: <Cog size={18} />, group: "Your data" },
];

function Shell({ onLock }: { onLock: () => void }) {
  const { page, go, status } = useApp();
  const soon = dueSoon(useCalendar(), 7).length;
  let lastGroup: string | undefined;
  const pages: Record<Page, ReactNode> = {
    home: <HomePage />,
    chat: <ChatPage />,
    return: <ReturnPage />,
    fastds: <FastDsPage />,
    regime: <RegimePage />,
    deductions: <DeductionsPage />,
    calendar: <CalendarPage />,
    stocks: <StocksPage />,
    documents: <DocumentsPage />,
    accounts: <AccountsPage />,
    settings: <SettingsPage />,
  };
  return (
    <div className="shell">
      <nav className="sidebar">
        <div className="brand">
          <div className="logo">₹</div>
          <div>
            <div className="brand-name">CA Assistant</div>
            <div className="brand-sub">Tax year 2026-27</div>
          </div>
        </div>
        {NAV.map((n) => {
          const header = n.group && n.group !== lastGroup ? <div className="nav-group">{n.group}</div> : null;
          lastGroup = n.group;
          return (
            <div key={n.id}>
              {header}
              <button className={`nav-item ${page === n.id ? "active" : ""}`} onClick={() => go(n.id)}>
                {n.icon}
                <span>{n.label}</span>
                {n.id === "calendar" && soon > 0 && (
                  <span className="nav-count" title={`${soon} date${soon === 1 ? "" : "s"} in the next 7 days`}>
                    {soon}
                  </span>
                )}
              </button>
            </div>
          );
        })}
        <div className="sidebar-foot">
          <div className="secure-note">
            <ShieldCheck size={14} /> Encrypted on this computer
          </div>
          <button className="btn ghost small" onClick={onLock}>
            <Lock size={14} /> Lock
          </button>
        </div>
      </nav>
      <main className="content">
        {status && !status.api_key.set && page !== "settings" && (
          <div className="banner warn">
            Add your Claude API key to start. <button className="link" onClick={() => go("settings")}>Open Settings</button>
          </div>
        )}
        {pages[page]}
      </main>
    </div>
  );
}

export default function App() {
  const [unlocked, setUnlocked] = useState(false);
  useEffect(() => {
    setOnLocked(() => setUnlocked(false));
  }, []);
  if (!unlocked)
    return (
      <LockScreen
        onUnlocked={(t) => {
          setToken(t);
          setUnlocked(true);
        }}
      />
    );
  return (
    <AppProvider>
      <Shell
        onLock={async () => {
          await api.post("/lock").catch(() => {});
          setToken(null);
          setUnlocked(false);
        }}
      />
    </AppProvider>
  );
}
