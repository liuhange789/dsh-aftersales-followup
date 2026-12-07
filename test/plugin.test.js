import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { apply } from '../lib/index.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = (name) => path.join(here, 'fixtures', name);

function createContext() {
  const tools = [];
  return { tools, ctx: { tools: { register(tool) { tools.push(tool); } } } };
}

test('插件注册 7 个工具', () => {
  const { ctx, tools } = createContext();
  apply(ctx, {});
  assert.deepEqual(tools.map((tool) => tool.name), [
    'followup_import',
    'followup_list',
    'followup_today',
    'followup_mark',
    'followup_history',
    'followup_export',
    'followup_config',
  ]);
});

test('导入 → 分层 → 每日清单 → 记录跟进 → 历史 → 导出 全链路', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-followup-e2e-'));
  const { ctx, tools } = createContext();
  apply(ctx, { dataDir });
  const call = (name, args) => tools.find((tool) => tool.name === name).execute(args);

  const imported = await call('followup_import', { file: fixture('customers.csv') });
  assert.equal(imported.ok, true, JSON.stringify(imported.error));
  assert.equal(imported.result.imported, 6);
  assert.equal(imported.errors.length, 0);

  const list = await call('followup_list', { date: '2026-12-07' });
  assert.equal(list.ok, true);
  assert.equal(list.total, 6);
  const li = list.rows.find((row) => row.name === '李哥');
  assert.equal(li.status, 'due_soon');

  const today = await call('followup_today', { date: '2026-12-07' });
  assert.equal(today.ok, true, JSON.stringify(today.error));
  assert.deepEqual(today.rows.map((row) => row.name), ['张老板', '刘老板', '李哥']);
  assert.match(today.rows[2].script, /李哥/);

  const marked = await call('followup_mark', {
    customerId: li.customerId,
    result: 'promise',
    date: '2026-12-07',
    channel: '微信',
    note: '答应周五补货',
  });
  assert.equal(marked.ok, true, JSON.stringify(marked.error));
  assert.equal(marked.customer.nextFollowUpDate, '2026-12-10');

  const sameDay = await call('followup_today', { date: '2026-12-07' });
  assert.ok(!sameDay.rows.some((row) => row.name === '李哥'));

  const history = await call('followup_history', { customerId: li.customerId });
  assert.equal(history.ok, true);
  assert.equal(history.followups.length, 1);
  assert.equal(history.followups[0].result, 'promise');

  const outDir = path.join(dataDir, 'out');
  const exported = await call('followup_export', { date: '2026-12-07', outDir });
  assert.equal(exported.ok, true, JSON.stringify(exported.error));
  assert.ok(fs.existsSync(exported.files.markdownFile));
  assert.ok(fs.existsSync(exported.files.csvFile));

  const config = await call('followup_config', { action: 'set', patch: { industryCycles: { 建材: 30 } } });
  assert.equal(config.ok, true);
  assert.equal(config.config.industryCycles.建材, 30);

  const replaced = await call('followup_import', { file: fixture('customers.csv'), mode: 'replace' });
  assert.equal(replaced.ok, true);
  assert.equal(replaced.result.total, 6);
});

test('缺少文件、未知客户、非法结果返回结构化错误', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-followup-errors-'));
  const { ctx, tools } = createContext();
  apply(ctx, { dataDir });
  const call = (name, args) => tools.find((tool) => tool.name === name).execute(args);

  const noFile = await call('followup_import', {});
  assert.equal(noFile.ok, false);
  assert.equal(noFile.error.code, 'FILES_REQUIRED');

  await call('followup_import', { file: fixture('customers.csv') });
  const missing = await call('followup_mark', { customerId: 'CUS-NOPE', result: 'promise' });
  assert.equal(missing.ok, false);
  assert.equal(missing.error.code, 'CUSTOMER_NOT_FOUND');

  const bad = await call('followup_mark', { customer: '李哥', result: 'called' });
  assert.equal(bad.ok, false);
  assert.equal(bad.error.code, 'RESULT_INVALID');

  const noHistory = await call('followup_history', {});
  assert.equal(noHistory.ok, false);
  assert.equal(noHistory.error.code, 'CUSTOMER_REQUIRED');
});
