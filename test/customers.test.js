import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_CONFIG } from '../lib/config.js';
import { cycleFor, importCustomersFile, statusOf } from '../lib/customers.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = (name) => path.join(here, 'fixtures', name);

test('导入客户 CSV：识别中文列名、日期与复购周期', async () => {
  const parsed = await importCustomersFile(fixture('customers.csv'), DEFAULT_CONFIG);
  assert.equal(parsed.customers.length, 6);
  assert.equal(parsed.errors.length, 0);
  const li = parsed.customers.find((customer) => customer.name === '李哥');
  assert.equal(li.contact, '李强');
  assert.equal(li.industry, '建材');
  assert.equal(li.lastPurchaseDate, '2026-10-20');
  assert.equal(li.product, '瓷砖');
  assert.match(li.id, /^CUS-/);
  assert.equal(li.source.fileName, 'customers.csv');
});

test('按行业复购周期计算沉默分层', async () => {
  const parsed = await importCustomersFile(fixture('customers.csv'), DEFAULT_CONFIG);
  const byName = new Map(parsed.customers.map((customer) => [customer.name, customer]));
  const date = '2026-12-07';
  const li = statusOf(byName.get('李哥'), DEFAULT_CONFIG, date);
  assert.equal(li.cycleDays, 45);
  assert.equal(li.daysSince, 48);
  assert.equal(li.status, 'due_soon');

  const zhang = statusOf(byName.get('张老板'), DEFAULT_CONFIG, date);
  assert.equal(zhang.status, 'churn_risk');
  assert.equal(zhang.overdueDays, 144);

  const liu = statusOf(byName.get('刘老板'), DEFAULT_CONFIG, date);
  assert.equal(liu.cycleDays, 15);
  assert.equal(liu.status, 'silent');

  assert.equal(statusOf(byName.get('王姐'), DEFAULT_CONFIG, date).status, 'active');
});

test('客户自定义复购周期优先于行业默认值', () => {
  const customer = { name: '钱老板', industry: '建材', cycleDays: 10, lastPurchaseDate: '2026-11-25' };
  assert.equal(cycleFor(customer, DEFAULT_CONFIG), 10);
  const status = statusOf(customer, DEFAULT_CONFIG, '2026-12-07');
  assert.equal(status.daysSince, 12);
  assert.equal(status.status, 'silent');
});

test('缺客户名称或交易日期的行给出逐行错误', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-followup-bad-'));
  const file = path.join(dir, 'bad.csv');
  fs.writeFileSync(file, '客户名称,最近交易日期,行业\n,2026-01-01,建材\n王五,,食品\n');
  const parsed = await importCustomersFile(file, DEFAULT_CONFIG);
  assert.equal(parsed.customers.length, 0);
  assert.equal(parsed.errors.length, 2);
  assert.match(parsed.errors[0].error, /缺少客户名称/);
  assert.match(parsed.errors[1].error, /缺少有效的最近交易日期/);
});
