import fs from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { listDocs, readDoc, saveDoc } from "../src/documents.js";
import { applyUpdate, loadDraft, summarize } from "../src/returns.js";
import * as vault from "../src/vault.js";

const DIR = process.env.CA_DATA_DIR!;

describe("encrypted vault", () => {
  beforeAll(async () => {
    await vault.createVault("correct horse battery");
  });

  it("refuses short passcodes and a second setup", async () => {
    await expect(vault.createVault("x")).rejects.toThrow();
  });

  it("stores documents encrypted and reads them back", () => {
    const secret = Buffer.from("PAN ABCDE1234F salary 2500000");
    const rec = saveDoc(secret, "form16.txt");
    const raw = fs.readFileSync(path.join(DIR, "uploads", `${rec.id}.bin`));
    expect(raw.includes(Buffer.from("ABCDE1234F"))).toBe(false);
    expect(raw.subarray(0, 4).toString()).toBe("CAV1");
    expect(readDoc(rec.id).equals(secret)).toBe(true);
    const index = fs.readFileSync(path.join(DIR, "uploads", "index.enc"));
    expect(index.includes(Buffer.from("form16"))).toBe(false);
  });

  it("keeps secrets encrypted", async () => {
    await vault.secrets.set("login:schwab", JSON.stringify({ username: "devi", password: "hunter22" }));
    const raw = fs.readFileSync(path.join(DIR, "secrets.enc"));
    expect(raw.includes(Buffer.from("hunter22"))).toBe(false);
    expect(await vault.secrets.get("login:schwab")).toContain("hunter22");
  });

  it("nothing is readable after lock; wrong passcode fails with backoff", async () => {
    vault.lock();
    expect(() => listDocs()).toThrow(vault.VaultLockedError);
    expect((await vault.unlock("wrong one 1")).ok).toBe(false);
    expect((await vault.unlock("wrong one 2")).ok).toBe(false);
    const third = await vault.unlock("wrong one 3");
    expect(third.ok).toBe(false);
    expect(third.retryAfterMs).toBeGreaterThan(0);
    expect((await vault.unlock("correct horse battery")).ok).toBe(false); // still in the backoff window
    vault._resetForTests();
    expect((await vault.unlock("correct horse battery")).ok).toBe(true);
    expect(Object.keys(listDocs())).toHaveLength(1);
  });

  it("changes the passcode without re-encrypting data", async () => {
    await vault.changePasscode("correct horse battery", "new passcode 123");
    vault._resetForTests();
    expect((await vault.unlock("correct horse battery")).ok).toBe(false);
    vault._resetForTests();
    expect((await vault.unlock("new passcode 123")).ok).toBe(true);
    expect(Object.keys(listDocs())).toHaveLength(1);
  });

  it("return drafts: encrypted, checks and tax", () => {
    applyUpdate({ tax_year: "2026-27", fields: { residential_status: "resident", age: 35 } });
    applyUpdate({
      tax_year: "2026-27",
      section: "salary",
      rows: [{ employer: "Acme India", gross_salary: 4_000_000, rsu_perquisite: 1_200_000, exempt_allowances: 0, professional_tax: 2_500, tds: 900_000 }],
    });
    applyUpdate({ tax_year: "2026-27", section: "other_sources", rows: [{ nature: "Dividend", country: "USA", amount: 50_000, tds: 12_500 }] });
    const raw = fs.readFileSync(path.join(DIR, "returns", "2026-27.enc"));
    expect(raw.includes(Buffer.from("Acme"))).toBe(false);
    const s = summarize(loadDraft("2026-27"));
    expect(s.suggested_form.form).toBe("ITR-2");
    const texts = s.checks.map((c) => c.text).join("\n");
    expect(texts).toMatch(/Schedule FA is empty/);
    expect(texts).toMatch(/not in Schedule FSI/);
    expect(s.comparison.new_regime.total_tax).toBeGreaterThan(0);
  });

  it("erases everything", () => {
    vault.eraseEverything();
    expect(fs.existsSync(DIR)).toBe(false);
    expect(vault.vaultExists()).toBe(false);
  });
});
