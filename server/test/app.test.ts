import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startServer } from "../src/main.js";

let base = "";
let stop: () => void;

beforeAll(async () => {
  const s = await startServer(0);
  base = `http://127.0.0.1:${s.port}`;
  stop = () => s.server.close();
});
afterAll(() => stop());

const post = (path: string, body: unknown, token?: string) =>
  fetch(base + path, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });

describe("local API security", () => {
  let token = "";

  it("starts locked with no passcode", async () => {
    expect(await (await fetch(`${base}/api/lock-state`)).json()).toEqual({ has_passcode: false, unlocked: false });
    expect((await fetch(`${base}/api/documents`)).status).toBe(401);
  });

  it("sets a passcode and gets a token", async () => {
    const r = await post("/api/setup", { passcode: "a good passcode" });
    token = (await r.json()).token;
    expect(token).toMatch(/^[a-f0-9]{64}$/);
    const docs = await fetch(`${base}/api/documents`, { headers: { Authorization: `Bearer ${token}` } });
    expect(docs.status).toBe(200);
  });

  it("refuses a wrong token and a foreign Host header", async () => {
    expect((await fetch(`${base}/api/documents`, { headers: { Authorization: "Bearer nope" } })).status).toBe(401);
    const http = await import("node:http");
    const status = await new Promise<number>((resolve) => {
      const u = new URL(base);
      http.get({ host: u.hostname, port: u.port, path: "/api/lock-state", headers: { Host: "evil.example:80" } }, (res) => resolve(res.statusCode ?? 0));
    });
    expect(status).toBe(421);
  });

  it("sends security headers", async () => {
    const r = await fetch(`${base}/api/lock-state`);
    expect(r.headers.get("content-security-policy")).toContain("default-src 'self'");
    expect(r.headers.get("x-frame-options")).toBe("DENY");
  });

  it("never returns saved passwords", async () => {
    const put = await fetch(`${base}/api/accounts/schwab`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ username: "devi12345", password: "TopSecret!" }),
    });
    expect(put.status).toBe(200);
    const list = await (await fetch(`${base}/api/accounts`, { headers: { Authorization: `Bearer ${token}` } })).text();
    expect(list).not.toContain("TopSecret!");
    expect(list).not.toContain("devi12345");
  });

  it("chat without an API key explains what to do", async () => {
    const r = await post("/api/chat", { message: "hi" }, token);
    expect(await r.text()).toContain("Add your Claude API key in Settings");
  });

  it("keeps calendar reminder choices, encrypted", async () => {
    const h = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
    const cal = await (await fetch(`${base}/api/calendar`, { headers: h })).json();
    const id = cal.events[0].id as string;
    expect(cal.events[0].dismissed).toBe(false);
    expect((await fetch(`${base}/api/calendar/${id}/reminder`, { method: "PUT", headers: h, body: JSON.stringify({ on: false }) })).status).toBe(200);
    const again = await (await fetch(`${base}/api/calendar`, { headers: h })).json();
    expect(again.events[0].dismissed).toBe(true);
    const { ics } = await (await fetch(`${base}/api/calendar/ics`, { headers: h })).json();
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(cal.events.length - 1);
    expect((await fetch(`${base}/api/calendar/nope/reminder`, { method: "PUT", headers: h, body: "{}" })).status).toBe(400);
    const fs = await import("node:fs");
    const path = await import("node:path");
    const raw = fs.readFileSync(path.join(process.env.CA_DATA_DIR!, "calendar.enc"));
    expect(raw.subarray(0, 4).toString()).toBe("CAV1");
    expect(raw.includes(Buffer.from(id))).toBe(false);
  });

  it("locking invalidates the token", async () => {
    await post("/api/lock", {}, token);
    expect((await fetch(`${base}/api/documents`, { headers: { Authorization: `Bearer ${token}` } })).status).toBe(401);
    const wrong = await post("/api/unlock", { passcode: "nope nope nope" });
    expect(wrong.status).toBe(403);
    const ok = await post("/api/unlock", { passcode: "a good passcode" });
    expect((await ok.json()).token).not.toBe(token);
  });
});
