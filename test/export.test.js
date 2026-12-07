import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_CONFIG } from '../lib/config.js';
import { importCustomersFile } from '../lib/customers.js';
import { dailyList } from '../lib/followup.js';
import { exportDaily } from '../lib/export.js';
import { saveCustomers } from '../lib/store.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = (name) => path.join(here, 'fixtures', name);

async function seed() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-followup-export-'));
  const parsed = await importCustomersFile(fixture('customers.csv'), DEFAULT_CONFIG);
  saveCustomers(dataDir, parsed.customers);
  return dataDir;
}

test('导出每日回访清单 Markdown 与 CSV', async () => {
  const dataDir = await seed();
  const list = dailyList(dataDir, { date: '2026-12-07' }, DEFAULT_CONFIG);
  const exported = exportDaily(dataDir, list, path.join(dataDir, 'out'), DEFAULT_CONFIG);
  assert.ok(fs.existsSync(exported.markdownFile));
  assert.ok(fs.existsSync(exported.csvFile));
  assert.equal(exported.rows, 3);

  const markdown = fs.readFileSync(exported.markdownFile, 'utf8');
  assert.match(markdown, /^# 今日回访清单 · 2026-12-07/m);
  assert.match(markdown, /## 话术建议/);
  assert.match(markdown, /张老板/);
  assert.match(markdown, /仅作提醒，不会自动外呼或发送消息/);

  const csv = fs.readFileSync(exported.csvFile, 'utf8');
  assert.equal(csv.charCodeAt(0), 0xfeff);
  assert.match(csv, /优先级,客户,联系人/);
  assert.match(csv, /刘老板/);
});
