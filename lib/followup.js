import { fail, addDays, dateDiffDays, hashId, localDateStamp, normalizeDate, nowIso } from './util.js';
import { cycleFor, statusOf } from './customers.js';
import { appendFollowup, loadCustomers, loadFollowups, saveCustomers } from './store.js';

export const RESULT_LABELS = {
  ordered: '已下单',
  promise: '答应补货/考虑',
  connected: '已联系上',
  no_answer: '未接听',
  refused: '明确拒绝',
  other: '其他',
};

function latestMap(followups) {
  const map = new Map();
  const sorted = [...followups].sort(
    (a, b) => String(a.date).localeCompare(String(b.date)) || String(a.createdAt).localeCompare(String(b.createdAt)),
  );
  for (const record of sorted) map.set(record.customerId, record);
  return map;
}

function scoreOf(row, config) {
  const base = { churn_risk: 100, silent: 80, due_soon: 60, active: 10, unknown: 0 };
  let score = base[row.status] || 0;
  if (row.daysSince !== null) score += Math.min(30, Math.max(0, row.overdueDays));
  const last = row.lastFollowupResult;
  if (last === 'promise') score += 15;
  else if (last === 'no_answer') score += 8;
  else if (last === 'connected') score += 5;
  else if (last === 'refused') score -= 40;
  return Math.max(0, Math.round(score));
}

function renderScript(template, row) {
  return String(template || '')
    .replace(/\{name\}/g, row.name)
    .replace(/\{contact\}/g, row.contact || row.name)
    .replace(/\{industry\}/g, row.industry || '')
    .replace(/\{product\}/g, row.product || '货')
    .replace(/\{days\}/g, String(row.daysSince ?? ''))
    .replace(/\{cycle\}/g, String(row.cycleDays ?? ''))
    .replace(/\{lastDate\}/g, row.lastPurchaseDate || '')
    .replace(/\{dueDate\}/g, row.dueDate || '');
}

export function scriptFor(row, config) {
  const scripts = config.scripts || {};
  const last = row.lastFollowupResult;
  const key = ['promise', 'no_answer', 'refused'].includes(last) ? last : row.status;
  const template = scripts[key] || scripts[row.status] || scripts.active || '{name}，最近生意怎么样？有需要随时找我。';
  return renderScript(template, row);
}

function decorate(customer, followups, config, date) {
  const status = statusOf(customer, config, date);
  const last = followups.get(customer.id) || null;
  const row = {
    customerId: customer.id,
    name: customer.name,
    contact: customer.contact,
    phone: customer.phone,
    industry: customer.industry,
    product: customer.product,
    amount: customer.amount,
    note: customer.note,
    lastPurchaseDate: customer.lastPurchaseDate,
    cycleDays: status.cycleDays,
    daysSince: status.daysSince,
    dueDate: status.dueDate,
    overdueDays: status.overdueDays,
    status: status.status,
    statusLabel: status.statusLabel,
    lastFollowupAt: customer.lastFollowupAt || '',
    lastFollowupResult: customer.lastFollowupResult || '',
    lastFollowupLabel: RESULT_LABELS[customer.lastFollowupResult] || '',
    lastFollowupNote: customer.lastFollowupNote || '',
    nextFollowUpDate: customer.nextFollowUpDate || null,
    lastFollowup: last
      ? { id: last.id, date: last.date, result: last.result, resultLabel: last.resultLabel, note: last.note, channel: last.channel }
      : null,
    orderCount: customer.orderCount || 0,
  };
  row.reason = row.daysSince === null
    ? '最近交易日期缺失，无法判断复购周期'
    : `距上次交易 ${row.daysSince} 天，复购周期 ${row.cycleDays} 天${row.overdueDays ? `，已超期 ${row.overdueDays} 天` : ''}`;
  if (row.lastFollowupLabel) row.reason += `；上次跟进：${row.lastFollowupLabel}`;
  if (row.nextFollowUpDate) row.reason += `；计划 ${row.nextFollowUpDate} 再跟进`;
  row.priority = scoreOf(row, config);
  row.script = scriptFor(row, config);
  return row;
}

export function listCustomers(dataDir, args = {}, config) {
  const date = args.date || localDateStamp();
  const followups = latestMap(loadFollowups(dataDir));
  let rows = loadCustomers(dataDir).map((customer) => decorate(customer, followups, config, date));
  if (args.status) rows = rows.filter((row) => row.status === args.status);
  if (args.industry) rows = rows.filter((row) => row.industry === args.industry);
  if (args.keyword) {
    const keyword = String(args.keyword).toLowerCase();
    rows = rows.filter((row) => [row.name, row.contact, row.phone, row.note].some((value) => String(value || '').toLowerCase().includes(keyword)));
  }
  rows.sort((a, b) => b.priority - a.priority || (b.daysSince ?? -1) - (a.daysSince ?? -1) || String(a.name).localeCompare(String(b.name), 'zh-CN'));
  return { date, rows };
}

export function dailyList(dataDir, args = {}, config) {
  const date = args.date || localDateStamp();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw fail('DATE_INVALID', 'date 必须是 YYYY-MM-DD');
  const followups = latestMap(loadFollowups(dataDir));
  const customers = loadCustomers(dataDir);
  const includeActive = Boolean(args.includeActive);
  const includeSnoozed = Boolean(args.includeSnoozed);
  const cooldown = Number(config.refusedCooldownDays ?? 30);
  const excluded = { active: 0, snoozed: 0, refused: 0 };
  const rows = [];
  for (const customer of customers) {
    const row = decorate(customer, followups, config, date);
    if (args.status && row.status !== args.status) continue;
    if (args.industry && row.industry !== args.industry) continue;
    if (row.status === 'active' || row.status === 'unknown') {
      if (!includeActive) {
        excluded.active += 1;
        continue;
      }
    }
    if (row.lastFollowupResult === 'refused' && row.lastFollowupAt) {
      const since = dateDiffDays(date, row.lastFollowupAt) ?? 0;
      if (since < cooldown && !includeSnoozed) {
        excluded.refused += 1;
        continue;
      }
    }
    if (row.nextFollowUpDate && (dateDiffDays(row.nextFollowUpDate, date) ?? 0) > 0) {
      if (!includeSnoozed) {
        excluded.snoozed += 1;
        continue;
      }
    }
    rows.push(row);
  }
  rows.sort((a, b) => b.priority - a.priority || (b.daysSince ?? -1) - (a.daysSince ?? -1));
  const limit = Number(args.limit || config.list.limit || 20);
  const selected = limit > 0 ? rows.slice(0, limit) : rows;
  return {
    date,
    total: customers.length,
    candidates: rows.length,
    excluded,
    rows: selected,
    counts: rows.reduce((acc, row) => {
      acc[row.status] = (acc[row.status] || 0) + 1;
      return acc;
    }, {}),
  };
}

function nextId(rows) {
  let seq = rows.length + 1;
  let id = `FU-${String(seq).padStart(4, '0')}`;
  while (rows.some((row) => row.id === id)) {
    seq += 1;
    id = `FU-${String(seq).padStart(4, '0')}`;
  }
  return id;
}

export function markFollowup(dataDir, args = {}, config) {
  const customers = loadCustomers(dataDir);
  let customer = null;
  if (args.customerId) customer = customers.find((row) => row.id === args.customerId) || null;
  if (!customer && args.customer) {
    const keyword = String(args.customer).trim();
    customer = customers.find((row) => row.name === keyword || row.contact === keyword) || null;
  }
  if (!customer) throw fail('CUSTOMER_NOT_FOUND', `没有找到客户：${args.customerId || args.customer || '(未提供)'}`);
  const result = String(args.result || '');
  if (!RESULT_LABELS[result]) throw fail('RESULT_INVALID', `result 只支持 ${Object.keys(RESULT_LABELS).join(' / ')}`);
  const date = normalizeDate(args.date) || localDateStamp();
  if (!date) throw fail('DATE_INVALID', 'date 必须是 YYYY-MM-DD');

  const rows = loadFollowups(dataDir);
  const explicitNext = normalizeDate(args.nextDate);
  let nextFollowUpDate = explicitNext || null;
  if (!nextFollowUpDate && result !== 'ordered') {
    const days = Number(config.snoozeDays?.[result] ?? 3);
    nextFollowUpDate = addDays(date, days);
  }
  if (result === 'ordered') {
    customer.lastPurchaseDate = normalizeDate(args.purchaseDate) || date;
    customer.orderCount = (customer.orderCount || 0) + 1;
    nextFollowUpDate = null;
  }
  customer.lastFollowupAt = date;
  customer.lastFollowupResult = result;
  customer.lastFollowupNote = String(args.note || '').trim();
  customer.nextFollowUpDate = nextFollowUpDate;
  customer.updatedAt = nowIso();
  saveCustomers(dataDir, [customer]);

  const record = {
    id: nextId(rows),
    customerId: customer.id,
    customerName: customer.name,
    date,
    channel: String(args.channel || '微信').trim() || '微信',
    result,
    resultLabel: RESULT_LABELS[result],
    note: String(args.note || '').trim(),
    nextFollowUpDate,
    createdAt: nowIso(),
  };
  appendFollowup(dataDir, record);

  const followups = latestMap(loadFollowups(dataDir));
  return { customer: decorate(customer, followups, config, date), record };
}

export function followupHistory(dataDir, customerId) {
  const customers = loadCustomers(dataDir);
  const customer = customers.find((row) => row.id === customerId);
  const rows = loadFollowups(dataDir)
    .filter((row) => row.customerId === customerId)
    .sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.createdAt).localeCompare(String(a.createdAt)));
  return { customer: customer || null, followups: rows };
}

export { decorate, hashId, cycleFor };
