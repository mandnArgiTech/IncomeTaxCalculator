import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));

/** The project (or packaged app) root: the nearest folder up with package.json. */
function findRoot(dir: string): string {
  for (let d = dir; ; d = path.dirname(d)) {
    if (fs.existsSync(path.join(d, "package.json"))) return d;
    if (path.dirname(d) === d) return path.resolve(here, "..", "..");
  }
}
export const ROOT_DIR = findRoot(here);
export const KNOWLEDGE_DIR = path.join(ROOT_DIR, "knowledge");
export const WEB_DIST_DIR = path.join(ROOT_DIR, "web", "dist");

const expandHome = (p: string) => (p.startsWith("~") ? path.join(os.homedir(), p.slice(1)) : p);

export const DATA_DIR = path.resolve(expandHome(process.env.CA_DATA_DIR || path.join(os.homedir(), ".ca-assistant")));
export const UPLOAD_DIR = path.join(DATA_DIR, "uploads");
export const PROFILE_FILE = path.join(DATA_DIR, "profile.md");
export const BROWSER_PROFILE_DIR = path.join(DATA_DIR, "browser-profile");

export const MODEL = process.env.CA_MODEL || "claude-opus-5-5";
export const EFFORT = (process.env.CA_EFFORT || "high") as "low" | "medium" | "high" | "xhigh" | "max";
export const HOST = process.env.CA_HOST || "127.0.0.1";
export const PORT = Number(process.env.CA_PORT || 8000);
