/**
 * Encrypted storage for everything personal the app keeps on disk.
 *
 * A random 256-bit data key encrypts every file (AES-256-GCM). The data key is
 * itself stored only wrapped by a key derived from the person's app passcode
 * (scrypt), so documents, return drafts, saved logins and the API key cannot be
 * read from disk without the passcode. The data key lives in memory only while
 * the app is unlocked and is wiped when it locks.
 *
 * File format: "CAV1" | 12-byte IV | 16-byte auth tag | ciphertext.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DATA_DIR } from "./config.js";

const MAGIC = Buffer.from("CAV1");
const SCRYPT = { N: 2 ** 17, r: 8, p: 1, maxmem: 256 * 1024 * 1024 };
export const MIN_PASSCODE = 8;

const vaultFile = () => path.join(DATA_DIR, "vault.json");
const secretsFile = () => path.join(DATA_DIR, "secrets.enc");

let dataKey: Buffer | null = null;
let failedAttempts = 0;
let lockedUntil = 0;

export class VaultLockedError extends Error {
  constructor() {
    super("The app is locked");
  }
}

function seal(key: Buffer, plain: Buffer): Buffer {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key, iv);
  const body = Buffer.concat([c.update(plain), c.final()]);
  return Buffer.concat([MAGIC, iv, c.getAuthTag(), body]);
}

function open(key: Buffer, sealed: Buffer): Buffer {
  if (!sealed.subarray(0, 4).equals(MAGIC)) throw new Error("Not an encrypted file");
  const d = crypto.createDecipheriv("aes-256-gcm", key, sealed.subarray(4, 16));
  d.setAuthTag(sealed.subarray(16, 32));
  return Buffer.concat([d.update(sealed.subarray(32)), d.final()]);
}

const derive = (passcode: string, salt: Buffer) =>
  new Promise<Buffer>((resolve, reject) =>
    crypto.scrypt(passcode.normalize("NFKC"), salt, 32, SCRYPT, (err, key) => (err ? reject(err) : resolve(key))),
  );

interface VaultFile {
  version: 1;
  salt: string;
  wrapped_key: string;
}

export const vaultExists = () => fs.existsSync(vaultFile());
export const isUnlocked = () => dataKey !== null;

export async function createVault(passcode: string): Promise<void> {
  if (vaultExists()) throw new Error("A passcode is already set");
  if (passcode.length < MIN_PASSCODE) throw new Error(`Use at least ${MIN_PASSCODE} characters`);
  fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  fs.chmodSync(DATA_DIR, 0o700);
  const salt = crypto.randomBytes(16);
  const key = crypto.randomBytes(32);
  const kek = await derive(passcode, salt);
  const vf: VaultFile = { version: 1, salt: salt.toString("base64"), wrapped_key: seal(kek, key).toString("base64") };
  kek.fill(0);
  fs.writeFileSync(vaultFile(), JSON.stringify(vf), { mode: 0o600 });
  dataKey = key;
}

/** Returns true on success. Repeated failures add an increasing delay. */
export async function unlock(passcode: string): Promise<{ ok: boolean; retryAfterMs?: number }> {
  const now = Date.now();
  if (now < lockedUntil) return { ok: false, retryAfterMs: lockedUntil - now };
  const vf = JSON.parse(fs.readFileSync(vaultFile(), "utf8")) as VaultFile;
  const kek = await derive(passcode, Buffer.from(vf.salt, "base64"));
  try {
    dataKey = open(kek, Buffer.from(vf.wrapped_key, "base64"));
    failedAttempts = 0;
    return { ok: true };
  } catch {
    failedAttempts++;
    if (failedAttempts >= 3) lockedUntil = Date.now() + Math.min(2 ** (failedAttempts - 3) * 5_000, 15 * 60_000);
    return { ok: false, retryAfterMs: Math.max(0, lockedUntil - Date.now()) };
  } finally {
    kek.fill(0);
  }
}

export function lock(): void {
  dataKey?.fill(0);
  dataKey = null;
}

export async function changePasscode(current: string, next: string): Promise<void> {
  if (next.length < MIN_PASSCODE) throw new Error(`Use at least ${MIN_PASSCODE} characters`);
  const vf = JSON.parse(fs.readFileSync(vaultFile(), "utf8")) as VaultFile;
  const oldKek = await derive(current, Buffer.from(vf.salt, "base64"));
  let key: Buffer;
  try {
    key = open(oldKek, Buffer.from(vf.wrapped_key, "base64"));
  } catch {
    throw new Error("The current passcode is wrong");
  } finally {
    oldKek.fill(0);
  }
  const salt = crypto.randomBytes(16);
  const kek = await derive(next, salt);
  const updated: VaultFile = { version: 1, salt: salt.toString("base64"), wrapped_key: seal(kek, key).toString("base64") };
  kek.fill(0);
  const tmp = `${vaultFile()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(updated), { mode: 0o600 });
  fs.renameSync(tmp, vaultFile());
}

/** Delete every file the app keeps, including the passcode. */
export function eraseEverything(): void {
  lock();
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
}

function key(): Buffer {
  if (!dataKey) throw new VaultLockedError();
  return dataKey;
}

export const encrypt = (plain: Buffer) => seal(key(), plain);
export const decrypt = (sealed: Buffer) => open(key(), sealed);

export function writeEncrypted(file: string, plain: Buffer): void {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, encrypt(plain), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

export const readEncrypted = (file: string) => decrypt(fs.readFileSync(file));

export function readJson<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(readEncrypted(file).toString("utf8")) as T;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return fallback;
    throw err;
  }
}

export const writeJson = (file: string, value: unknown) => writeEncrypted(file, Buffer.from(JSON.stringify(value)));

// ------------------------------------------------------------- secrets (logins, API key)

export const secrets = {
  async get(name: string): Promise<string | null> {
    return readJson<Record<string, string>>(secretsFile(), {})[name] ?? null;
  },
  async set(name: string, value: string): Promise<void> {
    const all = readJson<Record<string, string>>(secretsFile(), {});
    all[name] = value;
    writeJson(secretsFile(), all);
  },
  async delete(name: string): Promise<void> {
    const all = readJson<Record<string, string>>(secretsFile(), {});
    delete all[name];
    writeJson(secretsFile(), all);
  },
};

/** For tests only. */
export function _resetForTests(): void {
  lock();
  failedAttempts = 0;
  lockedUntil = 0;
}
