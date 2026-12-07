import fs from 'node:fs';
import path from 'node:path';
import { readJson, resolveDataDir, writeJsonAtomic } from './util.js';

const FILES = {
  customers: 'customers.json',
  followups: 'followups.json',
};

function filePath(dataDir, type) {
  return path.join(resolveDataDir(dataDir), FILES[type]);
}

export function loadCustomers(dataDir) {
  const rows = readJson(filePath(dataDir, 'customers'), []);
  return Array.isArray(rows) ? rows : [];
}

export function saveCustomers(dataDir, customers, mode = 'append') {
  const existing = mode === 'replace' ? [] : loadCustomers(dataDir);
  const map = new Map(existing.map((row) => [row.id, row]));
  for (const customer of customers) map.set(customer.id, customer);
  const rows = [...map.values()];
  writeJsonAtomic(filePath(dataDir, 'customers'), rows);
  return { imported: customers.length, total: rows.length };
}

export function loadFollowups(dataDir) {
  const rows = readJson(filePath(dataDir, 'followups'), []);
  return Array.isArray(rows) ? rows : [];
}

export function saveFollowups(dataDir, followups) {
  writeJsonAtomic(filePath(dataDir, 'followups'), followups);
  return followups.length;
}

export function appendFollowup(dataDir, record) {
  const rows = loadFollowups(dataDir);
  rows.push(record);
  writeJsonAtomic(filePath(dataDir, 'followups'), rows);
  return rows;
}

export function clearAll(dataDir) {
  for (const type of Object.keys(FILES)) {
    const file = filePath(dataDir, type);
    if (fs.existsSync(file)) fs.rmSync(file);
  }
}
