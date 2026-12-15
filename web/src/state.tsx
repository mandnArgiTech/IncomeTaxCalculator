import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { api, type ChatEvent, type DocItem, type Status } from "./api";

export type Page = "home" | "chat" | "return" | "fastds" | "regime" | "deductions" | "calendar" | "stocks" | "documents" | "accounts" | "settings";

export interface ChatMessage {
  role: "user" | "assistant";
  text: string;
  thinking?: string;
  steps?: Array<{ label: string; error?: string }>;
  notices?: string[];
  errors?: string[];
  attachments?: string[];
}

const TOOL_LABELS: Record<string, (i: Record<string, unknown>) => string> = {
  search_tax_breaks: (i) => `Searched the tax knowledge base for “${i.query}”`,
  get_tax_break: (i) => `Read ${i.id}`,
  compute_income_tax: () => "Calculated tax",
  get_return_draft: (i) => `Opened the ${i.tax_year} return draft`,
  update_return_draft: (i) => `Updated ${i.section ? String(i.section).replace(/_/g, " ") : "details"} in the ${i.tax_year} return`,
  list_connected_accounts: () => "Checked your saved accounts",
  open_account_for_documents: (i) => `Opened ${i.site} in a browser window`,
  get_indian_investments: (i) => `Opened your Indian shares and funds for ${i.tax_year}`,
  add_indian_investment_records: (i) => `Added Indian share/fund records for ${i.tax_year}`,
  send_investments_to_return: (i) => `Sent Indian capital gains to the ${i.tax_year} return`,
};

interface Ctx {
  page: Page;
  go: (p: Page) => void;
  status: Status | null;
  refreshStatus: () => Promise<void>;
  docs: DocItem[];
  refreshDocs: () => Promise<void>;
  selected: Set<string>;
  setSelected: (s: Set<string>) => void;
  messages: ChatMessage[];
  busy: boolean;
  ask: (text: string, docIds?: string[]) => Promise<void>;
  stop: () => void;
  newChat: () => Promise<void>;
  draftVersion: number;
  fetchVersion: number;
  invVersion: number;
  bumpFetch: () => void;
}

const AppContext = createContext<Ctx | null>(null);
export const useApp = () => useContext(AppContext)!;

export function AppProvider({ children }: { children: ReactNode }) {
  const [page, setPage] = useState<Page>("home");
  const [status, setStatus] = useState<Status | null>(null);
  const [docs, setDocs] = useState<DocItem[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [busy, setBusy] = useState(false);
  const [draftVersion, setDraftVersion] = useState(0);
  const [fetchVersion, setFetchVersion] = useState(0);
  const [invVersion, setInvVersion] = useState(0);
  const busyRef = useRef(false);

  const refreshStatus = useCallback(async () => setStatus(await api.get<Status>("/status")), []);
  const refreshDocs = useCallback(async () => setDocs(await api.get<DocItem[]>("/documents")), []);
  useEffect(() => {
    void refreshStatus();
    void refreshDocs();
  }, [refreshStatus, refreshDocs]);

  const update = (fn: (m: ChatMessage) => ChatMessage) =>
    setMessages((all) => [...all.slice(0, -1), fn(all[all.length - 1])]);

  const ask = useCallback(
    async (text: string, docIds?: string[]) => {
      if (busyRef.current || !text.trim()) return;
      busyRef.current = true;
      setBusy(true);
      setPage("chat");
      const ids = docIds ?? [...selected];
      const names = docs.filter((d) => ids.includes(d.id) && !d.in_chat).map((d) => d.name);
      setMessages((m) => [...m, { role: "user", text, attachments: names }, { role: "assistant", text: "", steps: [], notices: [], errors: [] }]);
      try {
        const res = await api.raw("/chat", { message: text, document_ids: ids });
        const reader = res.body!.getReader();
        const dec = new TextDecoder();
        let buf = "";
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let i: number;
          while ((i = buf.indexOf("\n\n")) >= 0) {
            const line = buf.slice(0, i);
            buf = buf.slice(i + 2);
            if (!line.startsWith("data: ")) continue;
            const ev = JSON.parse(line.slice(6)) as ChatEvent;
            if (ev.type === "text") update((m) => ({ ...m, text: m.text + ev.text }));
            else if (ev.type === "thinking") update((m) => ({ ...m, thinking: (m.thinking ?? "") + ev.text }));
            else if (ev.type === "tool") {
              const label = (TOOL_LABELS[ev.name] ?? (() => ev.name))(ev.input);
              update((m) => ({ ...m, steps: [...(m.steps ?? []), { label }] }));
              if (ev.name === "open_account_for_documents") setFetchVersion((v) => v + 1);
            } else if (ev.type === "tool_result" && !ev.ok)
              update((m) => {
                const steps = [...(m.steps ?? [])];
                if (steps.length) steps[steps.length - 1] = { ...steps[steps.length - 1], error: ev.error };
                return { ...m, steps };
              });
            else if (ev.type === "draft_updated") setDraftVersion((v) => v + 1);
            else if (ev.type === "investments_updated") setInvVersion((v) => v + 1);
            else if (ev.type === "notice") update((m) => ({ ...m, notices: [...(m.notices ?? []), ev.text] }));
            else if (ev.type === "error") update((m) => ({ ...m, errors: [...(m.errors ?? []), ev.text] }));
          }
        }
      } catch (err) {
        update((m) => ({ ...m, errors: [...(m.errors ?? []), (err as Error).message] }));
      } finally {
        busyRef.current = false;
        setBusy(false);
        setSelected(new Set());
        void refreshDocs();
      }
    },
    [docs, selected, refreshDocs],
  );

  const stop = useCallback(() => void api.post("/chat/stop"), []);
  const newChat = useCallback(async () => {
    await api.post("/chat/reset");
    setMessages([]);
    await refreshDocs();
  }, [refreshDocs]);

  return (
    <AppContext.Provider
      value={{
        page,
        go: setPage,
        status,
        refreshStatus,
        docs,
        refreshDocs,
        selected,
        setSelected,
        messages,
        busy,
        ask,
        stop,
        newChat,
        draftVersion,
        fetchVersion,
        invVersion,
        bumpFetch: () => setFetchVersion((v) => v + 1),
      }}
    >
      {children}
    </AppContext.Provider>
  );
}
