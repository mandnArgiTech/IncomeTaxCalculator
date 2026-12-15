/** HTTP API for the desktop app. Listens on 127.0.0.1 only; every call needs the token issued at unlock. */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import express, { type NextFunction, type Request, type Response } from "express";
import multer from "multer";
import * as accounts from "./accounts.js";
import { Conversation, type ChatEvent } from "./assistant.js";
import { DATA_DIR, MODEL, WEB_DIST_DIR } from "./config.js";
import { deleteDoc, documentBlocks, listDocs, MAX_UPLOAD_BYTES, saveDoc, SUPPORTED } from "./documents.js";
import { breaks, calendarIcs, catalogue, eventId, getBreak, taxCalendar } from "./knowledge.js";
import { ASSET_TYPES, CATEGORIES } from "./equity.js";
import { bookSummary, importFile, removeImport, sendToReturn, updateBook, type BookUpdate } from "./investments.js";
import { applyUpdate, emptyDraft, listDrafts, loadDraft, saveDraft, SECTIONS, summarize, type ReturnDraft } from "./returns.js";
import { apiKeyStatus, clearApiKey, makeClient, setApiKey, testApiKey } from "./settings.js";
import { compareRegimes, type TaxInput } from "./taxCalc.js";
import * as vault from "./vault.js";

const IDLE_LOCK_MS = Number(process.env.CA_IDLE_LOCK_MINUTES || 15) * 60_000;
const PROFILE_FILE = () => path.join(DATA_DIR, "profile.enc");
const CALENDAR_PREFS_FILE = () => path.join(DATA_DIR, "calendar.enc");
const dismissedEvents = () => new Set(vault.readJson<{ dismissed?: string[] }>(CALENDAR_PREFS_FILE(), {}).dismissed ?? []);

interface State {
  token: string | null;
  lastActivity: number;
  conv: Conversation | null;
  sentDocs: Set<string>;
  abort: AbortController | null;
  busy: boolean;
}

export function createApp(opts: { port: () => number }) {
  const app = express();
  app.disable("x-powered-by");
  const state: State = { token: null, lastActivity: Date.now(), conv: null, sentDocs: new Set(), abort: null, busy: false };
  const browser = new accounts.BrowserManager(path.join(DATA_DIR, "tmp"));

  const lockNow = async () => {
    state.token = null;
    state.conv = null;
    state.sentDocs = new Set();
    state.abort?.abort();
    await browser.close();
    vault.lock();
  };
  setInterval(() => {
    if (vault.isUnlocked() && !state.busy && Date.now() - state.lastActivity > IDLE_LOCK_MS) void lockNow();
  }, 30_000).unref();

  // ---- hardening: local host only, strict headers, token on every API call
  app.use((req, res, next) => {
    const host = req.headers.host ?? "";
    const allowed = [`127.0.0.1:${opts.port()}`, `localhost:${opts.port()}`];
    if (!allowed.includes(host)) return res.status(421).send("Wrong host"); // blocks DNS-rebinding pages
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; font-src 'self' data:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    );
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
    res.setHeader("Cache-Control", "no-store");
    next();
  });
  app.use(express.json({ limit: "2mb" }));

  const issueToken = () => {
    state.token = crypto.randomBytes(32).toString("hex");
    state.lastActivity = Date.now();
    return state.token;
  };

  const requireToken = (req: Request, res: Response, next: NextFunction) => {
    const header = req.headers.authorization ?? "";
    const given = header.startsWith("Bearer ") ? header.slice(7) : "";
    if (!state.token || !vault.isUnlocked()) return res.status(401).json({ detail: "locked" });
    const a = Buffer.from(given);
    const b = Buffer.from(state.token);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return res.status(401).json({ detail: "locked" });
    state.lastActivity = Date.now();
    next();
  };

  const wrap =
    (fn: (req: Request, res: Response) => Promise<unknown> | unknown) =>
    async (req: Request, res: Response) => {
      try {
        const out = await fn(req, res);
        if (!res.headersSent) res.json(out ?? { ok: true });
      } catch (err) {
        if (err instanceof vault.VaultLockedError) return res.status(401).json({ detail: "locked" });
        const message = err instanceof Error ? err.message : "Error";
        if (!res.headersSent) res.status(400).json({ detail: message });
      }
    };

  // ---- lock screen (no token)
  app.get("/api/lock-state", (_req, res) => res.json({ has_passcode: vault.vaultExists(), unlocked: vault.isUnlocked() && !!state.token }));
  app.post(
    "/api/setup",
    wrap(async (req) => {
      await vault.createVault(String(req.body?.passcode ?? ""));
      return { token: issueToken() };
    }),
  );
  app.post(
    "/api/unlock",
    wrap(async (req, res) => {
      if (!vault.vaultExists()) throw new Error("Set a passcode first");
      const r = await vault.unlock(String(req.body?.passcode ?? ""));
      if (!r.ok) {
        res.status(403).json({ detail: "Wrong passcode", retry_after_ms: r.retryAfterMs ?? 0 });
        return;
      }
      return { token: issueToken() };
    }),
  );

  const api = express.Router();
  api.use(requireToken);
  app.use("/api", api);

  api.post("/lock", wrap(lockNow));

  api.get(
    "/status",
    wrap(async () => ({
      model: MODEL,
      api_key: await apiKeyStatus(),
      profile_set: fs.existsSync(PROFILE_FILE()),
      idle_lock_minutes: IDLE_LOCK_MS / 60_000,
    })),
  );

  // ---- settings
  api.put(
    "/settings/api-key",
    wrap(async (req) => {
      const key = String(req.body?.key ?? "").trim();
      if (!/^sk-ant-[A-Za-z0-9_-]{20,}$/.test(key)) throw new Error("That does not look like a Claude API key (it starts with sk-ant-).");
      const test = await testApiKey(key);
      if (!test.ok) throw new Error(test.message);
      await setApiKey(key);
      state.conv = null;
      return apiKeyStatus();
    }),
  );
  api.delete("/settings/api-key", wrap(async () => (await clearApiKey(), apiKeyStatus())));
  api.post(
    "/settings/passcode",
    wrap(async (req) => {
      await vault.changePasscode(String(req.body?.current ?? ""), String(req.body?.next ?? ""));
    }),
  );
  api.post(
    "/settings/erase",
    wrap(async (req) => {
      const r = await vault.unlock(String(req.body?.passcode ?? ""));
      if (!r.ok) throw new Error("Wrong passcode");
      await lockNow();
      vault.eraseEverything();
    }),
  );
  api.get("/profile", wrap(() => ({ text: fs.existsSync(PROFILE_FILE()) ? vault.readEncrypted(PROFILE_FILE()).toString("utf8") : "" })));
  api.put(
    "/profile",
    wrap((req) => {
      vault.writeEncrypted(PROFILE_FILE(), Buffer.from(String(req.body?.text ?? "").slice(0, 20_000)));
      state.conv = null;
    }),
  );
  // ---- documents
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_UPLOAD_BYTES, files: 20 } });
  api.get(
    "/documents",
    wrap(() => Object.values(listDocs()).map((d) => ({ ...d, in_chat: state.sentDocs.has(d.id) }))),
  );
  api.post(
    "/documents",
    upload.array("files"),
    wrap(async (req) => {
      const files = (req.files as Express.Multer.File[]) ?? [];
      const passwords = await accounts.allPdfPasswords();
      const added = [];
      for (const f of files) {
        const name = Buffer.from(f.originalname, "latin1").toString("utf8");
        const ext = path.extname(name).toLowerCase();
        if (!SUPPORTED.has(ext)) throw new Error(`${name}: unsupported type. Use PDF, XLSX, JSON, CSV, TXT or an image.`);
        let data = f.buffer;
        let note = "";
        if (ext === ".pdf") {
          const unlocked = await accounts.unlockPdf(data, passwords);
          if (unlocked instanceof Buffer) {
            data = unlocked;
            note = "unlocked";
          } else if (unlocked === false) note = "password-protected: add its password under Accounts and upload again";
        }
        added.push(saveDoc(data, name, "upload", note));
      }
      return added;
    }),
  );
  api.delete(
    "/documents/:id",
    wrap((req) => {
      if (!deleteDoc(String(req.params.id))) throw new Error("No such document");
    }),
  );

  // ---- chat (Server-Sent Events)
  const conversation = async () => {
    if (!state.conv) {
      const profile = fs.existsSync(PROFILE_FILE()) ? vault.readEncrypted(PROFILE_FILE()).toString("utf8") : "";
      state.conv = new Conversation(await makeClient(), profile, accountTools(browser));
      state.sentDocs = new Set();
    }
    return state.conv;
  };

  api.post("/chat", async (req, res) => {
    const send = (ev: ChatEvent) => res.write(`data: ${JSON.stringify(ev)}\n\n`);
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders();
    if (state.busy) {
      send({ type: "error", text: "Still answering the previous message." });
      send({ type: "done" });
      return res.end();
    }
    state.busy = true;
    try {
      const message = String(req.body?.message ?? "").slice(0, 50_000);
      const ids: string[] = Array.isArray(req.body?.document_ids) ? req.body.document_ids.map(String) : [];
      const conv = await conversation();
      const docs = listDocs();
      const newIds = ids.filter((id) => docs[id] && !state.sentDocs.has(id));
      const attachments = newIds.map((id) => documentBlocks(docs[id]));
      state.abort = new AbortController();
      const before = conv.messages.length;
      for await (const ev of conv.send(message, attachments, state.abort.signal)) {
        state.lastActivity = Date.now();
        send(ev);
      }
      if (conv.messages.length > before) newIds.forEach((id) => state.sentDocs.add(id));
    } catch (err) {
      send({ type: "error", text: err instanceof Error && err.message === "NO_API_KEY" ? "Add your Claude API key in Settings first." : "Could not start the answer." });
      send({ type: "done" });
    } finally {
      state.busy = false;
      state.abort = null;
      res.end();
    }
  });
  api.post("/chat/stop", wrap(() => state.abort?.abort()));
  api.post(
    "/chat/reset",
    wrap(() => {
      state.conv = null;
      state.sentDocs = new Set();
    }),
  );

  // ---- knowledge (deductions finder)
  api.get(
    "/knowledge/meta",
    wrap(() => {
      const c = catalogue() as unknown as Record<string, unknown>;
      return { edition: c.edition, reviewed: c.reviewed, regimes: c.regimes, categories: c.categories, kinds: c.kinds, situations: c.situations, count: breaks().length };
    }),
  );
  api.get("/knowledge/breaks", wrap(() => breaks()));
  api.get(
    "/knowledge/breaks/:id",
    wrap((req) => {
      const b = getBreak(String(req.params.id));
      if (!b) throw new Error("Not found");
      return b;
    }),
  );

  // ---- tax calendar and reminders
  api.get(
    "/calendar",
    wrap(() => {
      const cal = taxCalendar();
      const dismissed = dismissedEvents();
      return {
        name: cal.name,
        note: cal.note,
        compiled: cal.compiled,
        events: cal.events.map((e, i) => ({ ...e, id: eventId(e, i), dismissed: dismissed.has(eventId(e, i)) })),
      };
    }),
  );
  api.put(
    "/calendar/:id/reminder",
    wrap((req) => {
      const id = String(req.params.id);
      if (!taxCalendar().events.some((e, i) => eventId(e, i) === id)) throw new Error("Not found");
      const dismissed = dismissedEvents();
      if ((req.body as { on?: unknown })?.on === false) dismissed.add(id);
      else dismissed.delete(id);
      vault.writeJson(CALENDAR_PREFS_FILE(), { dismissed: [...dismissed] });
      return { ok: true };
    }),
  );
  api.get("/calendar/ics", wrap(() => ({ ics: calendarIcs(dismissedEvents()) })));

  // ---- calculator
  api.post("/calculate", wrap((req) => compareRegimes(sanitizeTaxInput(req.body ?? {}))));

  // ---- return preparation
  api.get("/returns", wrap(() => ({ years: listDrafts(), sections: SECTIONS })));
  api.get(
    "/returns/:year",
    wrap((req) => {
      const d = loadDraft(String(req.params.year));
      return { draft: d, summary: summarize(d) };
    }),
  );
  api.put(
    "/returns/:year",
    wrap((req) => {
      const year = String(req.params.year);
      const body = req.body as Partial<ReturnDraft>;
      const base = emptyDraft(year);
      const d: ReturnDraft = {
        ...base,
        residential_status: (["resident", "rnor", "non-resident", ""].includes(String(body.residential_status)) ? body.residential_status : "") as ReturnDraft["residential_status"],
        age: typeof body.age === "number" ? body.age : null,
        itr_form: String(body.itr_form ?? "").slice(0, 20),
        regime: (["new", "old", ""].includes(String(body.regime)) ? body.regime : "") as ReturnDraft["regime"],
        notes: String(body.notes ?? "").slice(0, 20_000),
        form_67: { required: typeof body.form_67?.required === "boolean" ? body.form_67.required : null, notes: String(body.form_67?.notes ?? "") },
        sections: Object.fromEntries(Object.keys(SECTIONS).map((k) => [k, sanitizeRows(body.sections?.[k])])),
      };
      saveDraft(d);
      return { draft: d, summary: summarize(d) };
    }),
  );
  api.post(
    "/returns/:year/create",
    wrap((req) => {
      const d = applyUpdate({ tax_year: String(req.params.year) });
      return { draft: d, summary: summarize(d) };
    }),
  );

  // ---- Indian shares, funds and trading
  const investmentsView = () => ({ ...bookSummary(), meta: { asset_types: ASSET_TYPES, categories: CATEGORIES } });
  api.get("/investments", wrap(() => investmentsView()));
  api.put(
    "/investments",
    wrap((req) => {
      const body = (req.body ?? {}) as BookUpdate;
      updateBook({ ...body, source: body.source ? String(body.source).slice(0, 100) : "edited in app" });
      return investmentsView();
    }),
  );
  api.post(
    "/investments/import",
    upload.array("files"),
    wrap(async (req) => {
      const files = (req.files as Express.Multer.File[]) ?? [];
      const results = [];
      for (const f of files) {
        const name = Buffer.from(f.originalname, "latin1").toString("utf8");
        const ext = path.extname(name).toLowerCase();
        if (![".csv", ".tsv", ".txt", ".xlsx"].includes(ext)) {
          throw new Error(`${name}: import takes .csv or .xlsx files. For a PDF statement, add it under Documents and ask the assistant to read it.`);
        }
        const doc = saveDoc(f.buffer, name, "import", "investment statement");
        const { result, importId } = importFile(f.buffer, name, doc.id);
        results.push({ file: name, import_id: importId, format: result.format, counts: { trades: result.trades.length, sales: result.closed_lots.length, dividends: result.dividends.length }, notes: result.notes });
      }
      return { results, ...investmentsView() };
    }),
  );
  api.delete(
    "/investments/imports/:id",
    wrap((req) => {
      removeImport(String(req.params.id));
      return investmentsView();
    }),
  );
  api.post(
    "/investments/to-return",
    wrap(() => {
      const { draft, notes } = sendToReturn();
      return { notes, summary: summarize(draft) };
    }),
  );

  // ---- accounts and assisted fetching
  api.get(
    "/accounts",
    wrap(async () =>
      Promise.all(
        Object.values(accounts.SITES).map(async (s) => ({
          site: s.id,
          name: s.name,
          username_label: s.usernameLabel,
          pdf_password_hint: s.pdfPasswordHint ?? "",
          guide: s.guide,
          ...(await accounts.loginSummary(s.id)),
        })),
      ),
    ),
  );
  api.put(
    "/accounts/:site",
    wrap(async (req) => {
      const site = String(req.params.site);
      const username = String(req.body?.username ?? "").trim();
      const password = String(req.body?.password ?? "");
      if (!username || !password) throw new Error("Enter both the user ID and the password.");
      await accounts.saveLogin(site, { username, password, pdf_password: String(req.body?.pdf_password ?? "").trim() });
      return accounts.loginSummary(site);
    }),
  );
  api.delete("/accounts/:site", wrap(async (req) => (await accounts.forgetLogin(String(req.params.site)), { saved: false })));
  api.post("/accounts/:site/fetch", wrap((req) => browser.start(String(req.params.site))));
  api.get("/fetch", wrap(() => browser.status()));
  api.post("/fetch/shortcut", wrap(async (req) => (await browser.openShortcut(String(req.body?.label ?? "")), browser.status())));
  api.post("/fetch/close", wrap(async () => (await browser.close(), browser.status())));

  api.use((_req, res) => res.status(404).json({ detail: "Not found" }));

  // ---- the web app
  if (fs.existsSync(WEB_DIST_DIR)) {
    app.use(express.static(WEB_DIST_DIR, { index: "index.html" }));
    app.use((_req, res) => res.sendFile(path.join(WEB_DIST_DIR, "index.html")));
  }
  return { app, shutdown: lockNow };
}

function sanitizeTaxInput(body: Record<string, unknown>): Partial<TaxInput> {
  const n = (v: unknown) => Math.max(0, Math.min(Number(v) || 0, 1e12));
  return {
    salary: n(body.salary),
    other_income: n(body.other_income),
    dividends: n(body.dividends),
    stcg_equity: n(body.stcg_equity),
    ltcg_equity: n(body.ltcg_equity),
    ltcg_other: n(body.ltcg_other),
    deductions_old: n(body.deductions_old),
    deductions_new: n(body.deductions_new),
    age: Math.min(120, Math.round(n(body.age) || 30)),
    resident: body.resident !== false,
  };
}

function sanitizeRows(rows: unknown): ReturnDraft["sections"][string] {
  if (!Array.isArray(rows)) return [];
  return rows.slice(0, 500).map((r) =>
    Object.fromEntries(
      Object.entries((r ?? {}) as Record<string, unknown>)
        .slice(0, 40)
        .map(([k, v]) => [k.slice(0, 60), typeof v === "number" || typeof v === "boolean" || v === null ? v : String(v ?? "").slice(0, 2000)]),
    ),
  );
}

/** Tools that let Claude see which accounts are set up and open one for the person. No credentials pass through them. */
function accountTools(browser: accounts.BrowserManager) {
  return {
    tools: [
      {
        name: "list_connected_accounts",
        description:
          "List the taxpayer's accounts this app can open to fetch documents (income tax portal, Schwab, Fidelity), whether a login is saved, and any browser window already open with the files downloaded so far.",
        input_schema: { type: "object" as const, properties: {}, additionalProperties: false },
        eager_input_streaming: true,
      },
      {
        name: "open_account_for_documents",
        description:
          "Open a visible browser window on the taxpayer's computer at the sign-in page of one of their accounts, with their saved login filled in. They complete the OTP or captcha and download the documents themselves; every download is saved to their documents list and attached to their next message. Use when they want you to pull ITRs, AIS/26AS, broker statements, 1042-S or award history. Tell them which documents to download and where.",
        input_schema: {
          type: "object" as const,
          properties: { site: { type: "string", enum: Object.keys(accounts.SITES) } },
          required: ["site"],
          additionalProperties: false,
        },
        eager_input_streaming: true,
      },
    ],
    run: async (name: string, input: Record<string, unknown>) => {
      if (name === "list_connected_accounts") {
        const list = await Promise.all(Object.values(accounts.SITES).map(async (s) => ({ site: s.id, name: s.name, ...(await accounts.loginSummary(s.id)) })));
        return JSON.stringify({ accounts: list, browser: browser.status() });
      }
      const site = accounts.getSite(String(input.site));
      const st = await browser.start(site.id);
      if (st.state === "error") throw new Error(st.message);
      return JSON.stringify({
        opened: site.name,
        login_filled_in: (await accounts.loginSummary(site.id)).saved,
        what_the_person_does: "Finish signing in (OTP, captcha), then download the documents. Press Done in the app when finished.",
        where_to_find_documents: site.guide,
        note: "Downloaded files are attached to the person's next message. Ask them to send a message when the downloads are done.",
      });
    },
  };
}
