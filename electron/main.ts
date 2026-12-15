/**
 * Desktop shell. Starts the local server on a random port bound to 127.0.0.1
 * and shows the app in a locked-down window: no Node in the page, sandboxed,
 * context-isolated, no permissions, no navigation away from the app, and
 * external links opened in the system browser.
 */
import { app, BrowserWindow, Menu, session, shell } from "electron";
import path from "node:path";

if (!app.requestSingleInstanceLock()) app.quit();

// Keep all data in the app's own folder (encrypted by the app passcode).
process.env.CA_DATA_DIR ??= path.join(app.getPath("userData"), "data");
process.env.CA_HOST = "127.0.0.1";

let win: BrowserWindow | null = null;
let shutdown: (() => Promise<void>) | null = null;

async function createWindow() {
  const { startServer } = await import("../server/src/main.js");
  const started = await startServer(0);
  shutdown = started.shutdown;
  const origin = `http://127.0.0.1:${started.port}`;

  // Deny every permission request (camera, notifications, geolocation, …).
  session.defaultSession.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  session.defaultSession.setPermissionCheckHandler(() => false);

  // No background downloads: Chromium would otherwise fetch a spell-check
  // dictionary from Google on start-up.
  session.defaultSession.setSpellCheckerEnabled(false);
  session.defaultSession.setSpellCheckerDictionaryDownloadURL("http://127.0.0.1:9/");

  // The window may only talk to the local server. Claude API calls happen in
  // the Node process, not in the window, so nothing else is needed here.
  session.defaultSession.webRequest.onBeforeRequest((details, cb) => {
    const u = details.url;
    const local = u.startsWith(origin + "/") || u === origin;
    cb({ cancel: !(local || u.startsWith("data:") || u.startsWith("blob:") || u.startsWith("devtools:")) });
  });

  win = new BrowserWindow({
    width: 1320,
    height: 880,
    minWidth: 900,
    minHeight: 600,
    title: "CA Assistant",
    backgroundColor: "#f4f3ef",
    show: false,
    webPreferences: {
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      spellcheck: false,
      devTools: !app.isPackaged,
    },
  });
  win.once("ready-to-show", () => win?.show());

  // Links open in the system browser (https only); the app window never navigates away.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://")) void shell.openExternal(url);
    return { action: "deny" };
  });
  const sameOrigin = (url: string) => {
    try {
      return new URL(url).origin === origin;
    } catch {
      return false;
    }
  };
  win.webContents.on("will-navigate", (e, url) => {
    if (!sameOrigin(url)) e.preventDefault();
  });
  win.webContents.on("will-redirect", (e, url) => {
    if (!sameOrigin(url)) e.preventDefault();
  });
  await win.loadURL(origin);
}

app.on("web-contents-created", (_e, contents) => {
  contents.on("will-attach-webview", (e) => e.preventDefault());
});

app.on("second-instance", () => {
  if (win) {
    if (win.isMinimized()) win.restore();
    win.focus();
  }
});

app.whenReady().then(() => {
  if (app.isPackaged) Menu.setApplicationMenu(process.platform === "darwin" ? Menu.buildFromTemplate([{ role: "appMenu" }, { role: "editMenu" }, { role: "windowMenu" }]) : null);
  return createWindow();
});

app.on("window-all-closed", () => app.quit());
app.on("before-quit", async (e) => {
  if (shutdown) {
    e.preventDefault();
    const s = shutdown;
    shutdown = null;
    await s().catch(() => {});
    app.quit();
  }
});
