import path from 'node:path';
import { addDays, dateDiffDays, fail, hashId, normalizeDate, nowIso, parseAmount, readTabularFile } from './util.js';

export const STATUS_LABELS = {
  active: '正常',
  due_soon: '即将沉默',
  silent: '已沉默',
  churn_risk: '高危流失',
  unknown: '日期缺失',
};

function norm(value) {
  return String(value ?? '')
    .replace(/\s+/g, '')
    .replace(/[：:]/g, '')
    .toLowerCase();
}

function buildHeaderMap(row, aliases) {
  const map = {};
  row.forEach((cell, index) => {
    const value = norm(cell);
    if (!value) return;
    for (const [field, words] of Object.entries(aliases)) {
      if (words.some((word) => norm(word) === value || value.includes(norm(word)))) {
        if (map[index] === undefined) map[index] = field;
        break;
      }
    }
  });
  return map;
}

function findHeader(rows, aliases) {
  let best = { index: -1, map: {}, score: 0 };
  for (let i = 0; i < Math.min(rows.length, 6); i += 1) {
    const map = buildHeaderMap(rows[i], aliases);
    const fields = new Set(Object.values(map));
    const score = fields.size + (fields.has('name') ? 5 : 0) + (fields.has('lastPurchaseDate') ? 3 : 0);
    if (score > best.score) best = { index: i, map, score };
  }
  return best;
}

export function customerKey(name, phone = '') {
  return `CUS-${hashId(`${norm(name)}|${String(phone || '').replace(/\D/g, '').slice(-11)}`)}`;
}

export function cycleFor(customer, config) {
  const custom = Number(customer?.cycleDays);
  if (Number.isFinite(custom) && custom > 0) return Math.round(custom);
  const industry = String(customer?.industry || '').trim();
  const cycles = config.industryCycles || {};
  if (industry && Number(cycles[industry]) > 0) return Math.round(Number(cycles[industry]));
  return Math.round(Number(cycles['默认'] || cycles.default || 30));
}

export function statusOf(customer, config, date) {
  const cycleDays = cycleFor(customer, config);
  const daysSince = dateDiffDays(date, customer.lastPurchaseDate);
  if (daysSince === null) {
    return { status: 'unknown', statusLabel: STATUS_LABELS.unknown, cycleDays, daysSince: null, dueDate: '', overdueDays: 0 };
  }
  const thresholds = config.thresholds || {};
  const dueRatio = Number(thresholds.dueRatio ?? 0.8);
  const silentRatio = Number(thresholds.silentRatio ?? 1.2);
  const churnRatio = Number(thresholds.churnRatio ?? 2);
  let status = 'active';
  if (daysSince >= cycleDays * churnRatio) status = 'churn_risk';
  else if (daysSince >= cycleDays * silentRatio) status = 'silent';
  else if (daysSince >= cycleDays * dueRatio) status = 'due_soon';
  return {
    status,
    statusLabel: STATUS_LABELS[status],
    cycleDays,
    daysSince,
    dueDate: addDays(customer.lastPurchaseDate, cycleDays),
    overdueDays: Math.max(0, daysSince - cycleDays),
  };
}

export async function importCustomersFile(file, config) {
  const parsed = await readTabularFile(file);
  const rows = parsed.rows;
  if (!rows.length) throw fail('EMPTY_FILE', `文件为空：${path.basename(file)}`);
  const header = findHeader(rows, config.aliases.customer);
  if (header.index < 0 || !Object.values(header.map).includes('name')) {
    throw fail('HEADER_NOT_FOUND', `没有找到客户名称列：${path.basename(file)}`);
  }
  const customers = [];
  const errors = [];
  for (let i = header.index + 1; i < rows.length; i += 1) {
    const row = rows[i];
    const raw = {};
    for (const [index, field] of Object.entries(header.map)) {
      raw[field] = row[index] === undefined ? '' : row[index];
    }
    const name = String(raw.name || '').trim();
    if (!name) {
      errors.push({ row: i + 1, error: '缺少客户名称' });
      continue;
    }
    const lastPurchaseDate = normalizeDate(raw.lastPurchaseDate);
    if (!lastPurchaseDate) {
      errors.push({ row: i + 1, error: `客户「${name}」缺少有效的最近交易日期` });
      continue;
    }
    const cycleDays = Number(raw.cycleDays);
    const customer = {
      id: String(raw.id || '').trim() || customerKey(name, raw.phone),
      name,
      contact: String(raw.contact || '').trim(),
      phone: String(raw.phone || '').trim(),
      industry: String(raw.industry || '').trim(),
      lastPurchaseDate,
      cycleDays: Number.isFinite(cycleDays) && cycleDays > 0 ? Math.round(cycleDays) : null,
      product: String(raw.product || '').trim(),
      amount: parseAmount(raw.amount),
      note: String(raw.note || '').trim(),
      source: {
        file: parsed.file,
        fileName: path.basename(parsed.file),
        sheetName: parsed.sheetName || '',
        row: i + 1,
      },
      orderCount: 0,
      lastFollowupAt: '',
      lastFollowupResult: '',
      lastFollowupNote: '',
      nextFollowUpDate: null,
      createdAt: nowIso(),
      updatedAt: nowIso(),
    };
    customers.push(customer);
  }
  return { customers, errors, file: parsed.file };
}

export { buildHeaderMap };
