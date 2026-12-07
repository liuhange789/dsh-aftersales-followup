import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';

export const PACKAGE_NAME = 'dsh-aftersales-followup';

export function resolveDataDir(explicit) {
  if (explicit && String(explicit).trim()) return path.resolve(String(explicit));
  if (process.env.DSH_WORKSHOP_DATA_DIR) return path.resolve(process.env.DSH_WORKSHOP_DATA_DIR);
  const home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh');
  return path.join(home, 'storages', 'dsh-aftersales-followup');
}

export function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function readJson(file, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

export function writeJsonAtomic(file, value) {
  ensureDir(path.dirname(file));
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  fs.renameSync(tmp, file);
  return file;
}

export function nowIso() {
  return new Date().toISOString();
}

export function localDateStamp(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export function hashId(text) {
  return crypto.createHash('sha1').update(String(text)).digest('hex').slice(0, 10);
}

export function normalizeDate(value) {
  if (value === null || value === undefined || value === '') return '';
  if (value instanceof Date && !Number.isNaN(value.getTime())) return localDateStamp(value);
  if (typeof value === 'number' && Number.isFinite(value) && value > 20000 && value < 80000) {
    const date = new Date(Date.UTC(1899, 11, 30) + Math.round(value) * 86400000);
    return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
  }
  const text = String(value).trim();
  if (!text) return '';
  let match = text.match(/(20\d{2})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})\s*日?/);
  if (match) return `${match[1]}-${String(Number(match[2])).padStart(2, '0')}-${String(Number(match[3])).padStart(2, '0')}`;
  match = text.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (match) return `${match[1]}-${match[2]}-${match[3]}`;
  match = text.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (match) return `${match[3]}-${String(Number(match[1])).padStart(2, '0')}-${String(Number(match[2])).padStart(2, '0')}`;
  return '';
}

export function addDays(date, days) {
  const parsed = Date.parse(`${date}T00:00:00Z`);
  if (Number.isNaN(parsed)) return '';
  const next = new Date(parsed + Number(days || 0) * 86400000);
  return `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, '0')}-${String(next.getUTCDate()).padStart(2, '0')}`;
}

export function dateDiffDays(a, b) {
  if (!a || !b) return null;
  const left = Date.parse(`${a}T00:00:00Z`);
  const right = Date.parse(`${b}T00:00:00Z`);
  if (Number.isNaN(left) || Number.isNaN(right)) return null;
  return Math.round((left - right) / 86400000);
}

export function parseAmount(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') return Number.isFinite(value) ? Math.round(value * 100) / 100 : null;
  const text = String(value).replace(/[¥￥$€,\s元]/g, '').replace(/[^\d.-]/g, '');
  if (!text) return null;
  const num = Number(text);
  return Number.isFinite(num) ? Math.round(num * 100) / 100 : null;
}

export function parseDelimited(text, delimiter) {
  const source = String(text ?? '').replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (inQuotes) {
      if (ch === '"') {
        if (source[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') inQuotes = true;
    else if (ch === delimiter) {
      row.push(field);
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch !== '\r') field += ch;
  }
  if (field.length || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((cells) => cells.some((cell) => String(cell).trim() !== ''));
}

export function detectDelimiter(text) {
  const sample = String(text ?? '').split(/\r?\n/).slice(0, 8).join('\n');
  const counts = [
    [',', (sample.match(/,/g) || []).length],
    ['\t', (sample.match(/\t/g) || []).length],
    [';', (sample.match(/;/g) || []).length],
  ].sort((a, b) => b[1] - a[1]);
  return counts[0][1] > 0 ? counts[0][0] : ',';
}

function readJsonRows(text) {
  const parsed = JSON.parse(text);
  if (Array.isArray(parsed)) {
    if (parsed.length && Array.isArray(parsed[0])) return parsed;
    if (parsed.length && typeof parsed[0] === 'object') {
      const headers = [...new Set(parsed.flatMap((row) => Object.keys(row)))];
      return [headers, ...parsed.map((row) => headers.map((header) => row[header] ?? ''))];
    }
  }
  if (parsed && Array.isArray(parsed.rows)) return readJsonRows(JSON.stringify(parsed.rows));
  throw new Error('JSON 必须是对象数组、二维数组，或 {"rows": [...]}');
}

async function readXlsxRows(file) {
  let XLSX;
  try {
    const lib = await import('xlsx');
    XLSX = lib.default || lib;
  } catch {
    const err = new Error('未安装 xlsx 依赖，无法读取 Excel；请另存为 CSV');
    err.code = 'E_XLSX_MISSING';
    throw err;
  }
  const workbook = XLSX.read(fs.readFileSync(file), { type: 'buffer', cellDates: true });
  const sheetName = workbook.SheetNames[0];
  if (!sheetName) throw new Error('Excel 没有工作表');
  const rows = XLSX.utils.sheet_to_json(workbook.Sheets[sheetName], { header: 1, raw: true, defval: '', blankrows: false });
  return { rows, sheetName };
}

export async function readTabularFile(file) {
  const resolved = path.resolve(String(file));
  if (!fs.existsSync(resolved)) {
    const err = new Error(`文件不存在: ${resolved}`);
    err.code = 'E_INPUT_MISSING';
    throw err;
  }
  const ext = path.extname(resolved).toLowerCase();
  if (ext === '.xlsx' || ext === '.xls') {
    const parsed = await readXlsxRows(resolved);
    return { rows: parsed.rows, sheetName: parsed.sheetName, file: resolved };
  }
  if (ext === '.json') return { rows: readJsonRows(fs.readFileSync(resolved, 'utf8')), sheetName: '', file: resolved };
  if (['.csv', '.tsv', '.txt'].includes(ext)) {
    const text = fs.readFileSync(resolved, 'utf8');
    return { rows: parseDelimited(text, ext === '.tsv' ? '\t' : detectDelimiter(text)), sheetName: '', file: resolved };
  }
  const err = new Error(`不支持的表格格式: ${ext}`);
  err.code = 'E_UNSUPPORTED_FORMAT';
  throw err;
}

export function toCsv(rows, headers) {
  const escape = (value) => {
    const text = String(value ?? '');
    return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const lines = [];
  if (headers) lines.push(headers.map((header) => escape(header.label ?? header)).join(','));
  for (const row of rows) {
    const values = headers ? headers.map((header) => row[header.key ?? header]) : Object.values(row);
    lines.push(values.map(escape).join(','));
  }
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

export function safeFileStem(text, fallback = 'followup') {
  return String(text || fallback).replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 80) || fallback;
}

export function deepMerge(base, extra) {
  if (!extra || typeof extra !== 'object' || Array.isArray(extra)) return base;
  const out = { ...base };
  for (const [key, value] of Object.entries(extra)) {
    if (value && typeof value === 'object' && !Array.isArray(value) && base[key] && typeof base[key] === 'object') {
      out[key] = deepMerge(base[key], value);
    } else if (value !== undefined) {
      out[key] = value;
    }
  }
  return out;
}

export function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}
