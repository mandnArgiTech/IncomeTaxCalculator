import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { PDFDocument } from "mupdf";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as accounts from "../src/accounts.js";
import { listDocs, readDoc } from "../src/documents.js";
import * as vault from "../src/vault.js";

/** A small PDF encrypted with AES-256, made with mupdf. */
function encryptedPdf(password: string): Buffer {
  const doc = new PDFDocument();
  const page = doc.addPage([0, 0, 100, 100], 0, doc.addObject({}), "");
  doc.insertPage(-1, page);
  const out = Buffer.from(doc.saveToBuffer(`encrypt=aes-256,user-password=${password},owner-password=${password}x`).asUint8Array());
  doc.destroy();
  return out;
}

describe("saved logins", () => {
  beforeAll(async () => {
    await vault.createVault("test passcode 1");
  });

  it("saves, masks and forgets a login", async () => {
    await accounts.saveLogin("schwab", { username: "devi12345", password: "s3cret" });
    expect((await accounts.loadLogin("schwab"))?.password).toBe("s3cret");
    const summary = await accounts.loginSummary("schwab");
    expect(summary).toEqual({ saved: true, username: "de•••••45", pdf_password_saved: false });
    expect(JSON.stringify(summary)).not.toContain("s3cret");
    await accounts.forgetLogin("schwab");
    expect(await accounts.loginSummary("schwab")).toEqual({ saved: false });
  });

  it("rejects unknown sites", async () => {
    await expect(accounts.saveLogin("nope", { username: "a", password: "b" })).rejects.toThrow();
  });

  it("unlocks password-protected PDFs in memory", async () => {
    const pdf = encryptedPdf("abcde1234f01011990");
    expect(await accounts.unlockPdf(pdf, ["wrong"])).toBe(false);
    const unlocked = await accounts.unlockPdf(pdf, ["ABCDE1234F01011990"]);
    expect(unlocked).toBeInstanceOf(Buffer);
    expect(await accounts.unlockPdf(unlocked as Buffer, ["x"])).toBeNull();
  });
});

// The browser test needs a Chromium for Playwright: `npx playwright install chromium`, or CA_BROWSER_PATH.
const browserTest = process.env.CA_TEST_BROWSER || process.env.CA_BROWSER_PATH ? describe : describe.skip;

const LOGIN_HTML = `<!doctype html><html><body>
<div id=step1><input id=panAdhaarUserId placeholder="Enter your User ID"><button id=next onclick="
 document.getElementById('step1').hidden=true; document.getElementById('step2').hidden=false;">Continue</button></div>
<div id=step2 hidden><input type=password id=loginPasswordField><button id=login onclick="
 const u=document.getElementById('panAdhaarUserId').value, p=document.getElementById('loginPasswordField').value;
 document.body.innerHTML = (u==='ABCDE1234F' && p==='pw!') ? '<a id=dl href=/ais.pdf download>AIS</a>' : 'bad login';">Login</button></div>
</body></html>`;

browserTest("assisted fetch in a real browser", () => {
  let server: http.Server;
  let port = 0;
  const pdf = encryptedPdf("abcde1234f01011990");

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      if (req.url === "/ais.pdf") {
        res.writeHead(200, { "Content-Type": "application/pdf", "Content-Disposition": 'attachment; filename="ais.pdf"' });
        return res.end(pdf);
      }
      res.writeHead(200, { "Content-Type": "text/html" });
      res.end(LOGIN_HTML);
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    port = (server.address() as { port: number }).port;
  });
  afterAll(() => server.close());

  it("fills a two-step login, saves the download encrypted and unlocked, and leaves no browser profile", async () => {
    accounts.SITES.incometax = { ...accounts.SITES.incometax, loginUrl: `http://127.0.0.1:${port}/login`, allowedHosts: ["127.0.0.1"] };
    process.env.CA_BROWSER_HEADLESS = "1";
    await accounts.saveLogin("incometax", { username: "ABCDE1234F", password: "pw!", pdf_password: "abcde1234f01011990" });

    const tmp = path.join(process.env.CA_DATA_DIR!, "tmp");
    const mgr = new accounts.BrowserManager(tmp);
    const status = await mgr.start("incometax");
    expect(status.state).toBe("open");
    const page = mgr.context!.pages()[0];
    await page.waitForFunction("document.getElementById('panAdhaarUserId').value === 'ABCDE1234F'", undefined, { timeout: 10_000 });
    await page.click("#next");
    await page.waitForFunction("document.getElementById('loginPasswordField').value === 'pw!'", undefined, { timeout: 10_000 });
    await page.click("#login"); // the person would complete the OTP or captcha here
    await page.click("#dl");
    for (let i = 0; i < 50 && !mgr.session!.files.length; i++) await new Promise((r) => setTimeout(r, 200));
    await mgr.settled();
    await mgr.close();

    const file = mgr.session!.files[0];
    expect(file.note).toBe("unlocked");
    const doc = listDocs()[file.id!];
    expect(doc.source).toBe("incometax");
    expect(await accounts.unlockPdf(readDoc(doc.id), ["x"])).toBeNull(); // stored without a password, but encrypted at rest
    expect(fs.readdirSync(tmp)).toEqual([]); // throwaway profile and temp download removed
  });
});
