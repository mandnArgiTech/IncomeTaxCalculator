/** Calls to the local server. The token from unlock goes on every call and is kept in memory only. */
let token: string | null = null;
let onLocked: () => void = () => {};

export const setToken = (t: string | null) => {
  token = t;
};
export const setOnLocked = (fn: () => void) => {
  onLocked = fn;
};

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public body: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

async function request<T>(method: string, path: string, body?: unknown, raw = false): Promise<T> {
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  let payload: BodyInit | undefined;
  if (body instanceof FormData) payload = body;
  else if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(body);
  }
  const res = await fetch(`/api${path}`, { method, headers, body: payload });
  if (res.status === 401) {
    token = null;
    onLocked();
    throw new ApiError("locked", 401);
  }
  if (raw) return res as unknown as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError((data as { detail?: string }).detail || res.statusText, res.status, data as Record<string, unknown>);
  return data as T;
}

export const api = {
  get: <T,>(p: string) => request<T>("GET", p),
  post: <T,>(p: string, b: unknown = {}) => request<T>("POST", p, b),
  put: <T,>(p: string, b: unknown) => request<T>("PUT", p, b),
  del: <T,>(p: string) => request<T>("DELETE", p),
  raw: (p: string, b: unknown) => request<Response>("POST", p, b, true),
};

// ---------------- shared types

export interface DocItem {
  id: string;
  name: string;
  ext: string;
  bytes: number;
  source: string;
  added_at: string;
  note?: string;
  in_chat: boolean;
}

export interface Status {
  model: string;
  api_key: { set: boolean; source: string | null; hint: string | null };
  profile_set: boolean;
  idle_lock_minutes: number;
}

export interface Account {
  site: string;
  name: string;
  username_label: string;
  pdf_password_hint: string;
  guide: string[];
  saved: boolean;
  username?: string;
  pdf_password_saved?: boolean;
}

export interface FetchStatus {
  state: "idle" | "starting" | "open" | "closed" | "error";
  site?: string;
  site_name?: string;
  message?: string;
  files?: Array<{ name: string; id?: string; note?: string; error?: string }>;
  guide?: string[];
  shortcuts?: string[];
}

export type ChatEvent =
  | { type: "text"; text: string }
  | { type: "thinking"; text: string }
  | { type: "tool"; name: string; input: Record<string, unknown> }
  | { type: "tool_result"; name: string; ok: boolean; error?: string }
  | { type: "draft_updated"; tax_year: string }
  | { type: "investments_updated"; tax_year?: string }
  | { type: "notice"; text: string }
  | { type: "error"; text: string }
  | { type: "done" };

export const inr = (n: number) => (Math.round(n) < 0 ? "−₹" : "₹") + Math.abs(Math.round(n)).toLocaleString("en-IN");
