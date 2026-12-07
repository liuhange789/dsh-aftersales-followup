import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_CONFIG } from '../lib/config.js';
import { importCustomersFile } from '../lib/customers.js';
import { dailyList, followupHistory, listCustomers, markFollowup } from '../lib/followup.js';
import { saveCustomers } from '../lib/store.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = (name) => path.join(here, 'fixtures', name);

async function seed() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-followup-'));
  const parsed = await importCustomersFile(fixture('customers.csv'), DEFAULT_CONFIG);
  saveCustomers(dataDir, parsed.customers);
  return dataDir;
}

test('每日清单按流失层级与超期天数排序，排除正常客户', async () => {
  const dataDir = await seed();
  const list = dailyList(dataDir, { date: '2026-12-07' }, DEFAULT_CONFIG);
  assert.deepEqual(list.rows.map((row) => row.name), ['张老板', '刘老板', '李哥']);
  assert.equal(list.rows[0].status, 'churn_risk');
  assert.equal(list.rows[1].status, 'silent');
  assert.equal(list.rows[2].status, 'due_soon');
  assert.equal(list.excluded.active, 3);
  assert.match(list.rows[2].script, /李哥/);
  assert.match(list.rows[2].script, /瓷砖/);
  assert.ok(list.rows[2].priority > 60);
});

test('话术按上次跟进结果切换：未接听、答应补货、拒绝', async () => {
  const dataDir = await seed();
  const li = listCustomers(dataDir, { keyword: '李哥', date: '2026-12-07' }, DEFAULT_CONFIG).rows[0];
  markFollowup(dataDir, { customerId: li.customerId, result: 'promise', date: '2026-12-07', note: '答应周五补货' }, DEFAULT_CONFIG);
  const zhang = listCustomers(dataDir, { keyword: '张老板', date: '2026-12-07' }, DEFAULT_CONFIG).rows[0];
  markFollowup(dataDir, { customerId: zhang.customerId, result: 'no_answer', date: '2026-12-07' }, DEFAULT_CONFIG);

  const list = dailyList(dataDir, { date: '2026-12-10', includeSnoozed: true }, DEFAULT_CONFIG);
  const liRow = list.rows.find((row) => row.name === '李哥');
  assert.match(liRow.script, /您上次说这两天定/);
  const zhangRow = list.rows.find((row) => row.name === '张老板');
  assert.match(zhangRow.script, /上次没联系上/);
});

test('答应补货后按结果顺延，未到跟进日不出现', async () => {
  const dataDir = await seed();
  const li = listCustomers(dataDir, { keyword: '李哥', date: '2026-12-07' }, DEFAULT_CONFIG).rows[0];
  const marked = markFollowup(
    dataDir,
    { customerId: li.customerId, result: 'promise', date: '2026-12-07', note: '周五给答复' },
    DEFAULT_CONFIG,
  );
  assert.equal(marked.customer.nextFollowUpDate, '2026-12-10');
  assert.equal(marked.customer.priority, 78);

  const sameDay = dailyList(dataDir, { date: '2026-12-07' }, DEFAULT_CONFIG);
  assert.ok(!sameDay.rows.some((row) => row.name === '李哥'));
  assert.equal(sameDay.excluded.snoozed, 1);

  const nextDay = dailyList(dataDir, { date: '2026-12-10' }, DEFAULT_CONFIG);
  const liRow = nextDay.rows.find((row) => row.name === '李哥');
  assert.ok(liRow);
  assert.equal(liRow.lastFollowupLabel, '答应补货/考虑');
});

test('标记已下单会刷新最近交易日期并回到正常客户', async () => {
  const dataDir = await seed();
  const wang = listCustomers(dataDir, { keyword: '王姐', date: '2026-12-07' }, DEFAULT_CONFIG).rows[0];
  assert.equal(wang.status, 'active');
  const marked = markFollowup(
    dataDir,
    { customerId: wang.customerId, result: 'ordered', date: '2026-12-07', note: '补了 20 箱面包' },
    DEFAULT_CONFIG,
  );
  assert.equal(marked.customer.lastPurchaseDate, '2026-12-07');
  assert.equal(marked.customer.status, 'active');
  assert.equal(marked.customer.orderCount, 1);
  assert.equal(marked.record.nextFollowUpDate, null);

  const list = dailyList(dataDir, { date: '2026-12-07', includeActive: true }, DEFAULT_CONFIG);
  assert.equal(list.rows.find((row) => row.name === '王姐').daysSince, 0);
});

test('明确拒绝后进入冷却期，冷却结束后重新进入清单', async () => {
  const dataDir = await seed();
  const liu = listCustomers(dataDir, { keyword: '刘老板', date: '2026-12-07' }, DEFAULT_CONFIG).rows[0];
  markFollowup(dataDir, { customerId: liu.customerId, result: 'refused', date: '2026-12-07', note: '暂时不要货' }, DEFAULT_CONFIG);
  const today = dailyList(dataDir, { date: '2026-12-07' }, DEFAULT_CONFIG);
  assert.ok(!today.rows.some((row) => row.name === '刘老板'));
  assert.equal(today.excluded.refused, 1);

  const later = dailyList(dataDir, { date: '2027-01-07' }, DEFAULT_CONFIG);
  assert.ok(later.rows.some((row) => row.name === '刘老板'));
});

test('回访历史按时间倒序返回', async () => {
  const dataDir = await seed();
  const li = listCustomers(dataDir, { keyword: '李哥', date: '2026-12-07' }, DEFAULT_CONFIG).rows[0];
  markFollowup(dataDir, { customerId: li.customerId, result: 'no_answer', date: '2026-12-07' }, DEFAULT_CONFIG);
  markFollowup(dataDir, { customerId: li.customerId, result: 'promise', date: '2026-12-08' }, DEFAULT_CONFIG);
  const history = followupHistory(dataDir, li.customerId);
  assert.equal(history.followups.length, 2);
  assert.deepEqual(history.followups.map((row) => row.date), ['2026-12-08', '2026-12-07']);
  assert.equal(history.customer.lastFollowupResult, 'promise');
});

test('未知客户与非法结果返回明确错误', async () => {
  const dataDir = await seed();
  assert.throws(() => markFollowup(dataDir, { customerId: 'nope', result: 'promise' }, DEFAULT_CONFIG), /没有找到客户/);
  const li = listCustomers(dataDir, { keyword: '李哥', date: '2026-12-07' }, DEFAULT_CONFIG).rows[0];
  assert.throws(() => markFollowup(dataDir, { customerId: li.customerId, result: 'called' }, DEFAULT_CONFIG), /result 只支持/);
});
