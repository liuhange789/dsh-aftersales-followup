import fs from 'node:fs';
import path from 'node:path';
import { ensureDir, resolveDataDir, safeFileStem, toCsv } from './util.js';

function mdCell(value) {
  return String(value ?? '').replace(/\|/g, '\\|').replace(/\n/g, '<br>').trim();
}

export function buildMarkdown(list, config) {
  const rows = list.rows || [];
  const counts = list.counts || {};
  const lines = [];
  lines.push(`# 今日回访清单 · ${list.date}`);
  lines.push('');
  lines.push(
    `共 ${rows.length} 人待回访：高危流失 ${counts.churn_risk || 0} 人 / 已沉默 ${counts.silent || 0} 人 / 即将沉默 ${counts.due_soon || 0} 人。`,
  );
  if (list.excluded && (list.excluded.active || list.excluded.snoozed || list.excluded.refused)) {
    lines.push('');
    lines.push(
      `已跳过：正常客户 ${list.excluded.active || 0} 人、未到跟进日 ${list.excluded.snoozed || 0} 人、拒绝冷却期 ${list.excluded.refused || 0} 人。`,
    );
  }
  lines.push('');
  lines.push('| 优先级 | 客户 | 联系人 | 电话 | 行业 | 状态 | 距上次 | 复购周期 | 到期日 | 上次跟进 |');
  lines.push('| ---: | --- | --- | --- | --- | --- | ---: | ---: | --- | --- |');
  for (const row of rows) {
    lines.push(
      `| ${row.priority} | ${mdCell(row.name)} | ${mdCell(row.contact)} | ${mdCell(row.phone)} | ${mdCell(row.industry)} | ${mdCell(row.statusLabel)} | ${row.daysSince ?? ''} | ${row.cycleDays} | ${row.dueDate} | ${mdCell(row.lastFollowupLabel)} |`,
    );
  }
  if (!rows.length) lines.push('| - | - | - | - | - | - | - | - | - | - |');
  lines.push('');
  lines.push('## 话术建议');
  lines.push('');
  if (!rows.length) {
    lines.push('_今天没有需要回访的客户。_');
  } else {
    for (const row of rows) {
      lines.push(`### ${row.name} · ${row.statusLabel}（优先级 ${row.priority}）`);
      lines.push('');
      lines.push(`> ${row.script}`);
      lines.push('');
      lines.push(`依据：${row.reason}`);
      lines.push('');
    }
  }
  lines.push('---');
  lines.push('');
  lines.push('本清单由 `dsh-aftersales-followup` 在本地生成，仅作提醒，不会自动外呼或发送消息。');
  lines.push('');
  return lines.join('\n');
}

export function exportDaily(dataDir, list, outDir, config) {
  const target = ensureDir(outDir ? path.resolve(outDir) : path.join(resolveDataDir(dataDir), 'reports'));
  const stem = safeFileStem(`回访清单-${list.date}`, 'followup-list');
  const markdownFile = path.join(target, `${stem}.md`);
  const csvFile = path.join(target, `${stem}.csv`);
  const markdown = buildMarkdown(list, config);
  const headers = [
    { key: 'priority', label: '优先级' },
    { key: 'name', label: '客户' },
    { key: 'contact', label: '联系人' },
    { key: 'phone', label: '电话' },
    { key: 'industry', label: '行业' },
    { key: 'statusLabel', label: '状态' },
    { key: 'daysSince', label: '距上次天数' },
    { key: 'cycleDays', label: '复购周期' },
    { key: 'dueDate', label: '到期日' },
    { key: 'overdueDays', label: '逾期天数' },
    { key: 'lastFollowupLabel', label: '上次跟进' },
    { key: 'script', label: '话术建议' },
  ];
  const csv = toCsv(list.rows, headers);
  fs.writeFileSync(markdownFile, markdown, 'utf8');
  fs.writeFileSync(csvFile, csv, 'utf8');
  return {
    date: list.date,
    markdownFile,
    csvFile,
    rows: list.rows.length,
    bytes: { markdown: Buffer.byteLength(markdown), csv: Buffer.byteLength(csv) },
  };
}
