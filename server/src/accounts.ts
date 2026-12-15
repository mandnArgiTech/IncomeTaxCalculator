/**
 * Saved logins and assisted document fetching for the taxpayer's own accounts.
 *
 *  - Logins are kept in the app's encrypted vault (see vault.ts), readable only
 *    after the app passcode is entered. They are never logged, never returned by
 *    the web API, and never sent to the Claude API.
 *  - "Fetch documents" opens a visible Chromium window on this computer, in a
 *    fresh private session that keeps no cookies afterwards, and fills in the
 *    saved user ID and password on the sign-in page only. The person finishes
 *    signing in: the OTP, captcha or app approval these sites ask for is not
 *    automated.
 *  - Every file downloaded in that window is saved to the documents folder, ready
 *    to attach in chat. Password-protected PDFs (AIS, 26AS, Form 16) are unlocked
 *    with the PDF password saved for a site, if any.
 *
 * Charles Schwab has an official API (developer.schwab.com), but it covers
 * trading accounts, needs an approved developer app, and does not provide
 * statements, tax forms or equity-award history as files, so the browser route
 * is used. The income tax e-filing portal has no public API for taxpayers.
 */
import fs from "node:fs";
import path from "node:path";
import type { BrowserContext, Download, Page } from "playwright";
import { saveDoc, type DocRecord } from "./documents.js";
import { secrets } from "./vault.js";

export interface Site {
  id: string;
  name: string;
  loginUrl: string;
  usernameLabel: string;
  /** Autofill only on these hosts. */
  allowedHosts: string[];
  shortcuts: Array<{ label: string; url: string }>;
  guide: string[];
  pdfPasswordHint?: string;
}

export const SITES: Record<string, Site> = Object.fromEntries(
  [
    {
      id: "incometax",
      name: "Income Tax e-filing portal",
      loginUrl: "https://eportal.incometax.gov.in/iec/foservices/#/login",
      usernameLabel: "PAN / User ID",
      allowedHosts: ["eportal.incometax.gov.in"],
      shortcuts: [{ label: "Dashboard", url: "https://eportal.incometax.gov.in/iec/foservices/#/dashboard" }],
      guide: [
        "Filed returns: e-File > Income Tax Returns > View Filed Returns > pick the year > Download Form and Download JSON.",
        "AIS and TIS: AIS (top menu) > Proceed > Annual Information Statement > Download (PDF or JSON) for each year.",
        "Form 26AS: e-File > Income Tax Returns > View Form 26AS > Confirm > View Tax Credit > choose the year > Export as PDF.",
        "Refunds, demands and intimations: Services > Know Your Refund Status; Pending Actions > Response to Outstanding Demand.",
      ],
      pdfPasswordHint:
        "AIS, TIS, 26AS and most Form 16 PDFs use your PAN in lower case followed by your date of birth as DDMMYYYY, e.g. abcde1234f01011990.",
    },
    {
      id: "schwab",
      name: "Charles Schwab",
      loginUrl: "https://client.schwab.com/Login/SignOn/CustomerCenterLogin.aspx",
      usernameLabel: "Login ID",
      allowedHosts: ["client.schwab.com", "sws-gateway.schwab.com", "lms.schwab.com"],
      shortcuts: [
        { label: "Statements and tax forms", url: "https://client.schwab.com/app/accounts/statements/" },
        { label: "Equity awards", url: "https://client.schwab.com/app/accounts/equityawards/" },
      ],
      guide: [
        "Year-end statements: Accounts > Statements & Tax Forms > Statements, filter by year > download each December statement.",
        "Form 1042-S and other tax forms: Accounts > Statements & Tax Forms > Tax Forms.",
        "Vest and sale history: Accounts > Equity Awards > Award Summary or History & Statements > export.",
        "Dividends and sales: Accounts > Transaction History > choose the year > Export.",
      ],
    },
    {
      id: "fidelity",
      name: "Fidelity (NetBenefits / stock plans)",
      loginUrl: "https://nb.fidelity.com/public/nb/default/home",
      usernameLabel: "Username",
      allowedHosts: ["nb.fidelity.com", "login.fidelity.com", "digital.fidelity.com"],
      shortcuts: [],
      guide: [
        "Stock plan statements and tax forms: Stock Plans > Statements/Records or Tax Forms.",
        "Vest, sale and dividend history: Stock Plans > Activity > choose the year > Download.",
      ],
    },
  ].map((s) => [s.id, s as Site]),
);

export function getSite(id: string): Site {
  const site = SITES[id];
  if (!site) throw new Error(`Unknown site ${id}. Known: ${Object.keys(SITES).join(", ")}`);
  return site;
}

// ------------------------------------------------------------------ saved logins

export interface SecretStore {
  get(account: string): Promise<string | null>;
  set(account: string, secret: string): Promise<void>;
  delete(account: string): Promise<void>;
}

let store: SecretStore = secrets;
/** For tests. */
export const setSecretStore = (s: SecretStore) => {
  store = s;
};
export const getSecretStore = () => store;
const loginKey = (siteId: string) => `login:${siteId}`;

export interface Login {
  username: string;
  password: string;
  pdf_password?: string;
}

export async function saveLogin(siteId: string, login: Login): Promise<void> {
  getSite(siteId);
  await store.set(loginKey(siteId), JSON.stringify(login));
}

export async function loadLogin(siteId: string): Promise<Login | null> {
  const raw = await store.get(loginKey(siteId));
  return raw ? (JSON.parse(raw) as Login) : null;
}

export const forgetLogin = (siteId: string) => store.delete(loginKey(siteId));

/** Safe to show in the UI: no password, user ID partly masked. */
export async function loginSummary(siteId: string) {
  const rec = await loadLogin(siteId);
  if (!rec) return { saved: false as const };
  const u = rec.username ?? "";
  const masked = u.length > 4 ? u.slice(0, 2) + "•".repeat(u.length - 4) + u.slice(-2) : "•".repeat(u.length);
  return { saved: true as const, username: masked, pdf_password_saved: Boolean(rec.pdf_password) };
}

export async function allPdfPasswords(): Promise<string[]> {
  const out: string[] = [];
  for (const id of Object.keys(SITES)) {
    const rec = await loadLogin(id);
    if (rec?.pdf_password) out.push(rec.pdf_password);
  }
  return out;
}

// ------------------------------------------------------------------ PDFs

/**
 * Remove the password from a PDF held in memory. Returns the unlocked bytes,
 * null if it was not encrypted, or false if no password worked.
 */
export async function unlockPdf(data: Buffer, passwords: string[]): Promise<Buffer | null | false> {
  const mupdf = await import("mupdf");
  let doc;
  try {
    doc = mupdf.PDFDocument.openDocument(data, "application/pdf") as InstanceType<typeof mupdf.PDFDocument>;
  } catch {
    return null;
  }
  try {
    if (!doc.needsPassword()) return null;
    const candidates = [...new Set(passwords.filter(Boolean).flatMap((p) => [p, p.toLowerCase(), p.toUpperCase()]))];
    for (const pw of candidates) {
      if (doc.authenticatePassword(pw)) return Buffer.from(doc.saveToBuffer("encrypt=none").asUint8Array());
    }
    return false;
  } finally {
    doc.destroy();
  }
}

// ------------------------------------------------------------------ browser

/** Fills empty, visible sign-in fields in one frame. Runs in the page. */
function autofillInPage([username, password]: [string, string]): string[] {
  const visible = (el: HTMLInputElement) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none" && !el.disabled && !el.readOnly;
  };
  const setValue = (el: HTMLInputElement, v: string) => {
    const desc = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value");
    if (desc?.set) desc.set.call(el, v);
    else el.value = v;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  };
  const filled: string[] = [];
  const pw = [...document.querySelectorAll<HTMLInputElement>("input[type=password]")].filter(visible);
  if (password && pw.length === 1 && !pw[0].value) {
    setValue(pw[0], password);
    filled.push("password");
  }
  const userRe = /(user|login|pan|logon|email|customer|account).*(id|name)?|^id$/i;
  const texts = [
    ...document.querySelectorAll<HTMLInputElement>("input:not([type]), input[type=text], input[type=email], input[type=tel]"),
  ]
    .filter(visible)
    .filter((el) => !el.value)
    .filter((el) => userRe.test([el.name, el.id, el.autocomplete, el.placeholder, el.getAttribute("aria-label")].join(" ")));
  if (username && texts.length >= 1) {
    setValue(texts[0], username);
    filled.push("username");
  }
  return filled;
}

/** Remove a folder, retrying for a few seconds while a closing browser finishes writing to it. */
async function removeDir(dir: string) {
  for (let i = 0; i < 25; i++) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
      if (!fs.existsSync(dir)) return;
    } catch {
      /* still in use */
    }
    await new Promise((r) => setTimeout(r, 200));
  }
}

export interface FetchedFile {
  name: string;
  id?: string;
  note?: string;
  error?: string;
}

interface FetchSession {
  id: string;
  site: Site;
  state: "starting" | "open" | "closed" | "error";
  message: string;
  files: FetchedFile[];
  filled: Set<string>;
}

export class BrowserManager {
  session: FetchSession | null = null;
  context: BrowserContext | null = null;
  private stopAutofill = false;
  private profileDir: string | null = null;
  private pending: Promise<void>[] = [];

  /** tmpRoot: where the throwaway browser profile and in-flight downloads live. */
  constructor(
    private tmpRoot: string,
    private onFile: (doc: DocRecord) => void = () => {},
  ) {}

  status() {
    const s = this.session;
    if (!s) return { state: "idle" as const };
    return {
      id: s.id,
      site: s.site.id,
      site_name: s.site.name,
      state: s.state,
      message: s.message,
      files: s.files,
      guide: s.site.guide,
      shortcuts: s.site.shortcuts.map((x) => x.label),
    };
  }

  async start(siteId: string) {
    const site = getSite(siteId);
    if (this.session && (this.session.state === "starting" || this.session.state === "open")) {
      if (this.session.site.id === siteId) return this.status();
      await this.close();
    }
    this.session = { id: Math.random().toString(16).slice(2, 10), site, state: "starting", message: "", files: [], filled: new Set() };
    this.profileDir = this.freshProfile();

    let chromium;
    try {
      ({ chromium } = await import("playwright"));
    } catch {
      this.fail("The browser automation component is missing from this installation.");
      return this.status();
    }
    // Use the Chromium that Playwright manages if present, else Google Chrome or Microsoft Edge
    // already on this computer. Each runs in a throwaway profile, separate from your own browser.
    const attempts: Array<Record<string, string>> = process.env.CA_BROWSER_PATH
      ? [{ executablePath: process.env.CA_BROWSER_PATH }]
      : process.env.CA_BROWSER_CHANNEL
        ? [{ channel: process.env.CA_BROWSER_CHANNEL }]
        : [{ channel: "chrome" }, { channel: "msedge" }, {}];
    for (const extra of attempts) {
      try {
        this.context = await chromium.launchPersistentContext(this.profileDir, {
          headless: process.env.CA_BROWSER_HEADLESS === "1",
          acceptDownloads: true,
          viewport: null,
          ...extra,
        });
        break;
      } catch {
        /* try the next browser */
      }
    }
    if (!this.context) {
      await this.removeProfile();
      this.fail("Could not open a browser. Install Google Chrome or Microsoft Edge, then try again.");
      return this.status();
    }
    const session = this.session;
    this.context.on("page", (p) => this.watchPage(p));
    this.context.on("close", () => {
      // The person closed the window themselves.
      this.markClosed();
      if (this.context) {
        this.context = null;
        void this.removeProfile();
      }
    });
    const page = this.context.pages()[0] ?? (await this.context.newPage());
    this.watchPage(page);
    await page.goto(site.loginUrl).catch(() => {});
    session.state = "open";
    session.message = "Sign in in the browser window. Your saved login is filled in; complete the OTP or captcha yourself.";
    this.stopAutofill = false;
    void this.autofillLoop(session);
    return this.status();
  }

  async openShortcut(label: string) {
    if (!this.session || !this.context || this.session.state !== "open") throw new Error("No browser open");
    const sc = this.session.site.shortcuts.find((s) => s.label === label);
    if (!sc) throw new Error("Unknown shortcut");
    const pages = this.context.pages();
    const page = pages[pages.length - 1] ?? (await this.context.newPage());
    await page.goto(sc.url);
  }

  async close() {
    this.stopAutofill = true;
    await Promise.all(this.pending);
    const ctx = this.context;
    const dir = this.profileDir;
    this.context = null;
    if (ctx) await ctx.close().catch(() => {});
    this.markClosed();
    if (dir) await removeDir(dir);
    this.profileDir = null;
  }

  /** Wait until pending downloads have been saved. */
  async settled() {
    await Promise.all(this.pending);
  }

  private fail(message: string) {
    if (this.session) {
      this.session.state = "error";
      this.session.message = message;
    }
  }

  private markClosed() {
    const s = this.session;
    if (s && s.state !== "error" && s.state !== "closed") {
      s.state = "closed";
      s.message = `Browser closed. ${s.files.length} file(s) saved.`;
    }
  }

  /**
   * A throwaway profile per session: no cookies or sign-ins survive it. Its
   * preferences make Chromium download PDFs instead of showing them.
   */
  private freshProfile(): string {
    fs.mkdirSync(this.tmpRoot, { recursive: true, mode: 0o700 });
    // Clear anything left over from a session that ended abnormally.
    for (const old of fs.readdirSync(this.tmpRoot)) fs.rmSync(path.join(this.tmpRoot, old), { recursive: true, force: true });
    const dir = fs.mkdtempSync(path.join(this.tmpRoot, "browser-"));
    fs.mkdirSync(path.join(dir, "Default"), { mode: 0o700 });
    fs.writeFileSync(
      path.join(dir, "Default", "Preferences"),
      JSON.stringify({ plugins: { always_open_pdf_externally: true }, download: { prompt_for_download: false } }),
    );
    return dir;
  }

  private async removeProfile() {
    const dir = this.profileDir;
    this.profileDir = null;
    if (dir) await removeDir(dir);
  }

  private watchPage(page: Page) {
    page.on("download", (d) => {
      this.pending.push(this.saveDownload(d));
    });
  }

  /** Read the download into memory, unlock it if needed, store it encrypted, delete the plain copy. */
  private async saveDownload(download: Download) {
    const session = this.session;
    if (!session) return;
    const name = path.basename(download.suggestedFilename() || "download");
    let data: Buffer;
    const tmp = path.join(this.tmpRoot, `dl-${Math.random().toString(16).slice(2)}`);
    try {
      await download.saveAs(tmp);
      data = fs.readFileSync(tmp);
    } catch (err) {
      session.files.push({ name, error: `Download failed: ${(err as Error).name}` });
      return;
    } finally {
      fs.rmSync(tmp, { force: true });
      await download.delete().catch(() => {});
    }
    let note = "";
    if (path.extname(name).toLowerCase() === ".pdf") {
      const rec = await loadLogin(session.site.id);
      const unlocked = await unlockPdf(data, [rec?.pdf_password ?? "", ...(await allPdfPasswords())]);
      if (unlocked instanceof Buffer) {
        data = unlocked;
        note = "unlocked";
      } else if (unlocked === false) {
        note = "password-protected: save the PDF password for this site, then fetch it again";
      }
    }
    const doc = saveDoc(data, `${session.site.name} - ${name}`, session.site.id, note);
    session.files.push({ name, id: doc.id, note });
    this.onFile(doc);
  }

  /** Fill sign-in fields as they appear (multi-step logins show them one at a time). */
  private async autofillLoop(session: FetchSession) {
    const rec = await loadLogin(session.site.id);
    if (!rec) {
      session.message = "No saved login for this site. Sign in in the browser window.";
      return;
    }
    const values: [string, string] = [rec.username ?? "", rec.password ?? ""];
    for (let i = 0; i < 300; i++) {
      await new Promise((r) => setTimeout(r, 1000));
      if (this.stopAutofill || !this.context || session.state !== "open" || this.session !== session) return;
      if (session.filled.has("username") && session.filled.has("password")) return;
      for (const page of this.context.pages()) {
        for (const frame of page.frames()) {
          let url: URL;
          try {
            url = new URL(frame.url());
          } catch {
            continue;
          }
          // Never type a password into another site, or over plain HTTP (except the local test site).
          if (!session.site.allowedHosts.includes(url.hostname)) continue;
          if (url.protocol !== "https:" && url.hostname !== "127.0.0.1") continue;
          try {
            const filled = await frame.evaluate(autofillInPage, values);
            filled.forEach((f) => session.filled.add(f));
          } catch {
            /* frame navigated away */
          }
        }
      }
    }
  }
}
