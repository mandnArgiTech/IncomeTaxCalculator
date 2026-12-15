/**
 * Read spreadsheets without third-party parsers: CSV/TSV text and .xlsx
 * (a zip of XML parts), using only node:zlib. Broker and RTA statements are
 * untrusted input, so sizes are capped and nothing is evaluated.
 */
import zlib from "node:zlib";

export type Row = string[];
export interface Sheet {
  name: string;
  rows: Row[];
}

const MAX_ENTRY_BYTES = 40 * 1024 * 1024;
const MAX_TOTAL_BYTES = 120 * 1024 * 1024;
const MAX_ROWS = 200_000;

// ---------------------------------------------------------------- CSV

export function parseCsv(text: string): Row[] {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const firstLine = text.slice(0, text.indexOf("\n") >>> 0);
  const delim = (firstLine.match(/\t/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? "\t" : (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ";" : ",";
  const rows: Row[] = [];
  let row: Row = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += ch;
      continue;
    }
    if (ch === '"' && cell === "") quoted = true;
    else if (ch === delim) {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      if (rows.length > MAX_ROWS) throw new Error("File has too many rows");
      row = [];
      cell = "";
    } else cell += ch;
  }
  if (cell !== "" || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.map((r) => r.map((c) => c.trim()));
}

// ---------------------------------------------------------------- ZIP

function unzip(buf: Buffer): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  // End of central directory: signature 0x06054b50 within the last 64 KB.
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("Not a valid .xlsx file");
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  let total = 0;
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error("Corrupt .xlsx file");
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const usize = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString("utf8");
    p += 46 + nameLen + extraLen + commentLen;
    if (!/\.(xml|rels)$/i.test(name)) continue;
    if (usize > MAX_ENTRY_BYTES || (total += usize) > MAX_TOTAL_BYTES) throw new Error("Spreadsheet is too large");
    if (buf.readUInt32LE(local) !== 0x04034b50) throw new Error("Corrupt .xlsx file");
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const data = buf.subarray(start, start + csize);
    if (method === 0) out.set(name, Buffer.from(data));
    else if (method === 8) out.set(name, zlib.inflateRawSync(data, { maxOutputLength: MAX_ENTRY_BYTES }));
    else throw new Error("Unsupported compression in .xlsx file");
  }
  return out;
}

// ---------------------------------------------------------------- XLSX

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const unescapeXml = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, e: string) =>
    e[0] === "#" ? String.fromCodePoint(e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : ENTITIES[e.toLowerCase()],
  );

/** Text of all <t> runs inside an element (handles rich text). */
const runsText = (xml: string) => [...xml.matchAll(/<(?:\w+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?t>/g)].map((m) => unescapeXml(m[1])).join("");

const colIndex = (ref: string) => {
  const letters = /^[A-Z]+/.exec(ref)?.[0] ?? "A";
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
};

/** Number formats that display dates (built-in ids and custom codes with d/m/y). */
function dateStyles(stylesXml: string | undefined): Set<number> {
  const dates = new Set<number>();
  if (!stylesXml) return dates;
  const custom = new Map<number, string>();
  for (const m of stylesXml.matchAll(/<numFmt\s[^>]*numFmtId="(\d+)"[^>]*formatCode="([^"]*)"/g)) custom.set(Number(m[1]), unescapeXml(m[2]));
  const xfs = /<cellXfs[^>]*>([\s\S]*?)<\/cellXfs>/.exec(stylesXml)?.[1] ?? "";
  let i = 0;
  for (const m of xfs.matchAll(/<xf\s([^>]*?)\/?>/g)) {
    const id = Number(/numFmtId="(\d+)"/.exec(m[1])?.[1] ?? 0);
    const code = custom.get(id) ?? "";
    if ((id >= 14 && id <= 22) || (id >= 45 && id <= 47) || /(^|[^\\"])[dy]/i.test(code.replace(/"[^"]*"/g, ""))) dates.add(i);
    i++;
  }
  return dates;
}

/** Excel serial date (1900 system) to yyyy-mm-dd. */
export function excelDate(serial: number): string {
  const ms = Math.round((serial - 25569) * 86_400_000);
  return new Date(ms).toISOString().slice(0, 10);
}

export function parseXlsx(buf: Buffer): Sheet[] {
  const files = unzip(buf);
  const get = (n: string) => files.get(n)?.toString("utf8");
  const workbook = get("xl/workbook.xml");
  if (!workbook) throw new Error("Not a valid .xlsx file");
  const rels = new Map<string, string>();
  for (const m of (get("xl/_rels/workbook.xml.rels") ?? "").matchAll(/<Relationship\s[^>]*?Id="([^"]+)"[^>]*?Target="([^"]+)"/g)) rels.set(m[1], m[2]);
  for (const m of (get("xl/_rels/workbook.xml.rels") ?? "").matchAll(/<Relationship\s[^>]*?Target="([^"]+)"[^>]*?Id="([^"]+)"/g)) rels.set(m[2], m[1]);
  const shared = [...(get("xl/sharedStrings.xml") ?? "").matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => runsText(m[1]));
  const dates = dateStyles(get("xl/styles.xml"));

  const sheets: Sheet[] = [];
  for (const m of workbook.matchAll(/<sheet\s([^>]*?)\/?>/g)) {
    const name = unescapeXml(/name="([^"]*)"/.exec(m[1])?.[1] ?? "Sheet");
    const rid = /r:id="([^"]+)"/.exec(m[1])?.[1] ?? "";
    let target = rels.get(rid) ?? "";
    target = target.startsWith("/") ? target.slice(1) : `xl/${target.replace(/^\.\//, "")}`;
    const xml = get(target);
    if (!xml) continue;
    const rows: Row[] = [];
    for (const r of xml.matchAll(/<row\b[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g)) {
      const row: Row = [];
      for (const c of (r[1] ?? "").matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const attrs = c[1];
        const body = c[2] ?? "";
        const ref = /\br="([A-Z]+\d+)"/.exec(attrs)?.[1];
        const idx = ref ? colIndex(ref) : row.length;
        const t = /\bt="(\w+)"/.exec(attrs)?.[1];
        const s = Number(/\bs="(\d+)"/.exec(attrs)?.[1] ?? -1);
        const v = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1];
        let value = "";
        if (t === "s") value = shared[Number(v)] ?? "";
        else if (t === "inlineStr") value = runsText(body);
        else if (t === "str" || t === "e") value = unescapeXml(v ?? "");
        else if (t === "b") value = v === "1" ? "TRUE" : "FALSE";
        else if (v !== undefined) value = dates.has(s) && Number(v) > 0 && Number(v) < 80_000 ? excelDate(Number(v)) : v;
        while (row.length < idx) row.push("");
        row[idx] = value.trim();
      }
      rows.push(row);
      if (rows.length > MAX_ROWS) throw new Error("Spreadsheet has too many rows");
    }
    sheets.push({ name, rows });
  }
  return sheets;
}

/** Any supported table file to sheets. */
export function readTables(data: Buffer, filename: string): Sheet[] {
  const ext = filename.toLowerCase().split(".").pop();
  if (ext === "xlsx") return parseXlsx(data);
  if (ext === "csv" || ext === "tsv" || ext === "txt") return [{ name: filename, rows: parseCsv(data.toString("utf8")) }];
  if (ext === "xls") throw new Error("Old .xls files can't be read. Open it and save as .xlsx or .csv, or upload the PDF version and ask the assistant.");
  throw new Error("Use a .csv or .xlsx file");
}

/** Spreadsheet as plain text for the assistant (one CSV block per sheet), trimmed of empty rows. */
export function tablesAsText(sheets: Sheet[], maxChars = 400_000): string {
  const parts: string[] = [];
  for (const s of sheets) {
    const rows = s.rows.filter((r) => r.some((c) => c !== ""));
    if (!rows.length) continue;
    parts.push(`## Sheet: ${s.name}\n` + rows.map((r) => r.map((c) => (/[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(",")).join("\n"));
  }
  const text = parts.join("\n\n");
  return text.length > maxChars ? text.slice(0, maxChars) + "\n[truncated]" : text;
}
