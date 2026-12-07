import path from 'node:path';
import { loadConfig, saveConfig, DEFAULT_CONFIG } from './config.js';
import { importCustomersFile } from './customers.js';
import { dailyList, followupHistory, listCustomers, markFollowup, RESULT_LABELS } from './followup.js';
import { exportDaily } from './export.js';
import { loadCustomers, saveCustomers } from './store.js';
import { resolveDataDir } from './util.js';

export const name = 'dsh-aftersales-followup';
export const inject = ['tools'];

function errorOf(error) {
  return { code: error.code || 'FOLLOWUP_FAILED', message: error.message };
}

function publicRow(row) {
  return {
    customerId: row.customerId,
    name: row.name,
    contact: row.contact,
    phone: row.phone,
    industry: row.industry,
    product: row.product,
    status: row.status,
    statusLabel: row.statusLabel,
    daysSince: row.daysSince,
    cycleDays: row.cycleDays,
    dueDate: row.dueDate,
    overdueDays: row.overdueDays,
    priority: row.priority,
    lastPurchaseDate: row.lastPurchaseDate,
    lastFollowupAt: row.lastFollowupAt,
    lastFollowupLabel: row.lastFollowupLabel,
    nextFollowUpDate: row.nextFollowUpDate,
    reason: row.reason,
    script: row.script,
  };
}

export function apply(ctx, config = {}) {
  const baseConfig = { ...config };
  const dataDirOf = (args = {}) => resolveDataDir(args.dataDir || baseConfig.dataDir);
  const configOf = (args = {}) => loadConfig(dataDirOf(args));

  ctx.tools.register({
    name: 'followup_import',
    description:
      '导入客户列表与最近交易日期（CSV/TSV/JSON/XLSX），自动识别常见中文列名。按客户名称+手机号去重，可重复导入。',
    parameters: {
      type: 'object',
      properties: {
        files: { type: 'array', items: { type: 'string' } },
        file: { type: 'string' },
        mode: { type: 'string', enum: ['append', 'replace'], description: 'append 追加去重；replace 清空后导入。默认 append' },
        dataDir: { type: 'string' },
      },
    },
    output: {
      schema: { type: 'object', properties: { ok: { type: 'boolean' }, result: { type: 'object' }, sample: { type: 'array' }, errors: { type: 'array' }, error: { type: 'object' } } },
      render: (_args, value) => [
        {
          type: 'text',
          text: value?.ok
            ? `已导入 ${value.result.imported} 个客户，累计 ${value.result.total} 个${value.errors.length ? `；${value.errors.length} 行被跳过` : ''}`
            : `导入失败：${value?.error?.message || '未知错误'}`,
        },
      ],
    },
    async execute(args = {}) {
      try {
        const dataDir = dataDirOf(args);
        const conf = configOf(args);
        const input = args.files || args.file;
        if (!input) return { ok: false, error: { code: 'FILES_REQUIRED', message: '请提供 files / file' } };
        const files = (Array.isArray(input) ? input.flat() : [input]).filter(Boolean).map((file) => path.resolve(String(file)));
        const customers = [];
        const errors = [];
        for (const file of files) {
          try {
            const parsed = await importCustomersFile(file, conf);
            customers.push(...parsed.customers);
            for (const error of parsed.errors) errors.push({ file: path.basename(file), ...error });
          } catch (error) {
            errors.push({ file: path.basename(file), error: error.message });
          }
        }
        if (!customers.length) {
          return { ok: false, error: { code: 'NO_CUSTOMERS', message: '没有可导入的客户数据' }, errors };
        }
        const result = saveCustomers(dataDir, customers, args.mode === 'replace' ? 'replace' : 'append');
        return { ok: true, result, sample: customers.slice(0, 5), errors };
      } catch (error) {
        return { ok: false, error: errorOf(error) };
      }
    },
  });

  ctx.tools.register({
    name: 'followup_list',
    description: '查看客户回访分层：正常 / 即将沉默 / 已沉默 / 高危流失，含距上次交易天数、复购周期、优先级与话术。',
    parameters: {
      type: 'object',
      properties: {
        status: { type: 'string', enum: ['active', 'due_soon', 'silent', 'churn_risk', 'unknown'] },
        industry: { type: 'string' },
        keyword: { type: 'string', description: '按客户名/联系人/电话/备注模糊筛选' },
        date: { type: 'string', description: '基准日 YYYY-MM-DD，默认今天' },
        dataDir: { type: 'string' },
      },
    },
    output: {
      schema: { type: 'object', properties: { ok: { type: 'boolean' }, date: { type: 'string' }, total: { type: 'number' }, rows: { type: 'array' }, error: { type: 'object' } } },
      render: (_args, value) => [
        { type: 'text', text: value?.ok ? `${value.date} 共 ${value.rows.length} 个客户` : `读取失败：${value?.error?.message || '未知错误'}` },
      ],
    },
    async execute(args = {}) {
      try {
        const { date, rows } = listCustomers(dataDirOf(args), args, configOf(args));
        return { ok: true, date, total: rows.length, rows: rows.map(publicRow) };
      } catch (error) {
        return { ok: false, error: errorOf(error) };
      }
    },
  });

  ctx.tools.register({
    name: 'followup_today',
    description:
      '生成每日「该回访谁」清单：按流失层级和上次跟进结果排序，自动排除正常客户、未到跟进日的客户和拒绝冷却期客户，并给出可直接使用的话术建议。只提醒，不自动外呼或发消息。',
    parameters: {
      type: 'object',
      properties: {
        date: { type: 'string', description: '基准日 YYYY-MM-DD，默认今天' },
        limit: { type: 'number', description: '最多返回多少人，默认 20；0 表示不限' },
        status: { type: 'string', enum: ['due_soon', 'silent', 'churn_risk'] },
        industry: { type: 'string' },
        includeActive: { type: 'boolean', description: '是否包含正常客户，默认 false' },
        includeSnoozed: { type: 'boolean', description: '是否包含未到跟进日/拒绝冷却期的客户，默认 false' },
        dataDir: { type: 'string' },
      },
    },
    output: {
      schema: { type: 'object', properties: { ok: { type: 'boolean' }, date: { type: 'string' }, total: { type: 'number' }, candidates: { type: 'number' }, counts: { type: 'object' }, excluded: { type: 'object' }, rows: { type: 'array' }, error: { type: 'object' } } },
      render: (_args, value) => [
        {
          type: 'text',
          text: value?.ok
            ? `${value.date} 建议回访 ${value.rows.length} 人（候选 ${value.candidates} 人）\n${value.rows.map((row) => `- ${row.name}｜${row.statusLabel}｜距上次 ${row.daysSince} 天｜优先级 ${row.priority}\n  ${row.script}`).join('\n')}`
            : `生成失败：${value?.error?.message || '未知错误'}`,
        },
      ],
    },
    async execute(args = {}) {
      try {
        const list = dailyList(dataDirOf(args), args, configOf(args));
        return { ok: true, ...list, rows: list.rows.map(publicRow) };
      } catch (error) {
        return { ok: false, error: errorOf(error) };
      }
    },
  });

  ctx.tools.register({
    name: 'followup_mark',
    description:
      '记录一次回访结果（已下单 / 答应补货 / 已联系上 / 未接听 / 明确拒绝 / 其他），自动更新客户状态与下次跟进日期；已下单会把最近交易日期更新为回访日期。',
    parameters: {
      type: 'object',
      properties: {
        customerId: { type: 'string' },
        customer: { type: 'string', description: '客户名称，可作为 customerId 的替代' },
        result: { type: 'string', enum: Object.keys(RESULT_LABELS) },
        date: { type: 'string', description: '回访日期 YYYY-MM-DD，默认今天' },
        channel: { type: 'string', description: '回访渠道，如 微信 / 电话 / 上门，默认微信' },
        note: { type: 'string', description: '沟通结果与客户反馈' },
        nextDate: { type: 'string', description: '下次跟进日期，默认按结果自动计算' },
        purchaseDate: { type: 'string', description: 'result=ordered 时的成交日期，默认回访日期' },
        dataDir: { type: 'string' },
      },
      required: ['result'],
    },
    output: {
      schema: { type: 'object', properties: { ok: { type: 'boolean' }, customer: { type: 'object' }, record: { type: 'object' }, error: { type: 'object' } } },
      render: (_args, value) => [
        {
          type: 'text',
          text: value?.ok
            ? `已记录 ${value.customer.name}：${value.record.resultLabel}${value.record.nextFollowUpDate ? `，下次跟进 ${value.record.nextFollowUpDate}` : '，已恢复为正常客户'}`
            : `记录失败：${value?.error?.message || '未知错误'}`,
        },
      ],
    },
    async execute(args = {}) {
      try {
        const result = markFollowup(dataDirOf(args), args, configOf(args));
        return { ok: true, ...result };
      } catch (error) {
        return { ok: false, error: errorOf(error) };
      }
    },
  });

  ctx.tools.register({
    name: 'followup_history',
    description: '查看单个客户的历史回访记录与当前分层。',
    parameters: {
      type: 'object',
      properties: {
        customerId: { type: 'string' },
        dataDir: { type: 'string' },
      },
      required: ['customerId'],
    },
    output: {
      schema: { type: 'object', properties: { ok: { type: 'boolean' }, customer: { type: 'object' }, followups: { type: 'array' }, error: { type: 'object' } } },
      render: (_args, value) => [
        {
          type: 'text',
          text: value?.ok
            ? value.customer
              ? `${value.customer.name}：${value.followups.length} 次回访记录`
              : '没有找到该客户'
            : `读取失败：${value?.error?.message || '未知错误'}`,
        },
      ],
    },
    async execute(args = {}) {
      try {
        if (!args.customerId) return { ok: false, error: { code: 'CUSTOMER_REQUIRED', message: '请提供 customerId' } };
        const result = followupHistory(dataDirOf(args), args.customerId);
        return { ok: true, ...result };
      } catch (error) {
        return { ok: false, error: errorOf(error) };
      }
    },
  });

  ctx.tools.register({
    name: 'followup_export',
    description: '导出每日回访清单：Markdown（含话术建议）+ CSV（可直接分给销售）。',
    parameters: {
      type: 'object',
      properties: {
        date: { type: 'string' },
        limit: { type: 'number' },
        status: { type: 'string', enum: ['due_soon', 'silent', 'churn_risk'] },
        industry: { type: 'string' },
        outDir: { type: 'string', description: '输出目录，默认数据目录下 reports' },
        dataDir: { type: 'string' },
      },
    },
    output: {
      schema: { type: 'object', properties: { ok: { type: 'boolean' }, files: { type: 'object' }, counts: { type: 'object' }, error: { type: 'object' } } },
      render: (_args, value) => [
        {
          type: 'text',
          text: value?.ok
            ? `已导出 ${value.files.rows} 人的回访清单：\n- Markdown: ${value.files.markdownFile}\n- CSV: ${value.files.csvFile}`
            : `导出失败：${value?.error?.message || '未知错误'}`,
        },
      ],
    },
    async execute(args = {}) {
      try {
        const dataDir = dataDirOf(args);
        const conf = configOf(args);
        const list = dailyList(dataDir, args, conf);
        const files = exportDaily(dataDir, list, args.outDir, conf);
        return { ok: true, files, counts: list.counts };
      } catch (error) {
        return { ok: false, error: errorOf(error) };
      }
    },
  });

  ctx.tools.register({
    name: 'followup_config',
    description: '读取或更新回访配置：各行业复购周期、沉默/流失阈值、每日条数、回访结果后的跟进间隔、话术模板与列名别名。',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['get', 'set'] },
        patch: { type: 'object' },
        dataDir: { type: 'string' },
      },
      required: ['action'],
    },
    output: {
      schema: { type: 'object', properties: { ok: { type: 'boolean' }, config: { type: 'object' }, configFile: { type: 'string' }, error: { type: 'object' } } },
      render: (_args, value) => [
        { type: 'text', text: value?.ok ? `配置${value.action === 'set' ? '已更新' : '如下'}：${value.configFile}` : `配置失败：${value?.error?.message || '未知错误'}` },
      ],
    },
    async execute(args = {}) {
      try {
        const dataDir = dataDirOf(args);
        if (args.action === 'get') return { ok: true, action: 'get', config: loadConfig(dataDir), configFile: path.join(dataDir, 'config.json') };
        if (!args.patch || typeof args.patch !== 'object' || Array.isArray(args.patch)) {
          return { ok: false, error: { code: 'INVALID_PATCH', message: 'patch 必须是对象' } };
        }
        const updated = saveConfig(dataDir, args.patch);
        return { ok: true, action: 'set', config: updated, configFile: path.join(dataDir, 'config.json') };
      } catch (error) {
        return { ok: false, error: errorOf(error) };
      }
    },
  });
}

export { DEFAULT_CONFIG, RESULT_LABELS, loadCustomers };
