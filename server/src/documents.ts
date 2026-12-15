/** The taxpayer's documents, encrypted at rest in DATA_DIR/uploads. */
import type Anthropic from "@anthropic-ai/sdk";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { UPLOAD_DIR } from "./config.js";
import { readTables, tablesAsText } from "./tables.js";
import { readEncrypted, readJson, writeEncrypted, writeJson } from "./vault.js";

export interface DocRecord {
  id: string;
  name: string;
  ext: string;
  bytes: number;
  source: string; // "upload" or a site id
  added_at: string;
  note?: string;
}

const INDEX_FILE = () => path.join(UPLOAD_DIR, "index.enc");
const blobFile = (id: string) => path.join(UPLOAD_DIR, `${id}.bin`);

export const TEXT_TYPES = new Set([".json", ".csv", ".txt", ".md", ".xml", ".tsv"]);
export const IMAGE_TYPES: Record<string, "image/png" | "image/jpeg" | "image/webp" | "image/gif"> = {
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif",
};
export const SUPPORTED = new Set([...TEXT_TYPES, ...Object.keys(IMAGE_TYPES), ".pdf", ".xlsx"]);
export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024; // one API request is capped at 32 MB in total

export const listDocs = (): Record<string, DocRecord> => readJson(INDEX_FILE(), {});

export function saveDoc(data: Buffer, name: string, source = "upload", note = ""): DocRecord {
  const id = crypto.randomBytes(8).toString("hex");
  const clean = path.basename(name).replace(/[\u0000-\u001f]/g, "").slice(0, 200) || "document";
  const rec: DocRecord = {
    id, name: clean, ext: path.extname(clean).toLowerCase(), bytes: data.length, source, added_at: new Date().toISOString(),
    ...(note ? { note } : {}),
  };
  writeEncrypted(blobFile(id), data);
  const docs = listDocs();
  docs[id] = rec;
  writeJson(INDEX_FILE(), docs);
  return rec;
}

export function readDoc(id: string): Buffer {
  if (!/^[a-f0-9]{16}$/.test(id)) throw new Error("Bad document id");
  return readEncrypted(blobFile(id));
}

export function deleteDoc(id: string): boolean {
  const docs = listDocs();
  if (!docs[id]) return false;
  fs.rmSync(blobFile(id), { force: true });
  delete docs[id];
  writeJson(INDEX_FILE(), docs);
  return true;
}

/** Turn a stored document into Messages API content blocks (decrypted in memory only). */
export function documentBlocks(doc: DocRecord): Anthropic.Beta.BetaContentBlockParam[] {
  const data = readDoc(doc.id);
  const label: Anthropic.Beta.BetaContentBlockParam = { type: "text", text: `Uploaded document: ${doc.name}` };
  if (doc.ext === ".pdf") {
    return [label, { type: "document", title: doc.name, source: { type: "base64", media_type: "application/pdf", data: data.toString("base64") } }];
  }
  if (doc.ext in IMAGE_TYPES) {
    return [label, { type: "image", source: { type: "base64", media_type: IMAGE_TYPES[doc.ext], data: data.toString("base64") } }];
  }
  if (TEXT_TYPES.has(doc.ext)) {
    return [label, { type: "document", title: doc.name, source: { type: "text", media_type: "text/plain", data: data.toString("utf8") } }];
  }
  if (doc.ext === ".xlsx") {
    // Spreadsheets go to Claude as text, one CSV block per sheet.
    return [label, { type: "document", title: doc.name, source: { type: "text", media_type: "text/plain", data: tablesAsText(readTables(data, doc.name)) } }];
  }
  throw new Error(`Unsupported file type ${doc.ext}. Use PDF, XLSX, JSON, CSV, TXT or an image.`);
}
