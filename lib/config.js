import path from 'node:path';
import { deepMerge, ensureDir, readJson, resolveDataDir, writeJsonAtomic } from './util.js';

export const DEFAULT_CONFIG = {
  industryCycles: {
    默认: 30,
    建材: 45,
    五金: 45,
    食品: 15,
    生鲜: 7,
    餐饮: 15,
    服装: 60,
    汽配: 30,
    电子: 30,
    包装: 30,
    化工: 30,
  },
  thresholds: {
    dueRatio: 0.8,
    silentRatio: 1.2,
    churnRatio: 2,
  },
  list: {
    limit: 20,
  },
  snoozeDays: {
    promise: 3,
    no_answer: 1,
    connected: 3,
    other: 3,
    refused: 30,
  },
  refusedCooldownDays: 30,
  defaultProduct: '货',
  scripts: {
    due_soon: '{name}，上次那批{product}用得怎么样？快用完了提前说，我给您留货。',
    silent: '{name}，最近没见您下单，之前那批{product}还够用吗？需要补的时候随时说。',
    churn_risk: '{name}，好久没联系了，最近生意怎么样？有需要随时找我，给您留个老客户价。',
    promise: '{name}，您上次说这两天定，我这边先给您留好，需要多少直接说。',
    no_answer: '{name}，上次没联系上您，方便时回个话，我给您留着货。',
    refused: '{name}，理解您暂时不需要，等有需要随时找我。',
    active: '{name}，最近{product}用得还顺吗？有需要随时招呼。',
  },
  aliases: {
    customer: {
      id: ['客户编号', '客户ID', '客户id', '编号', 'ID', 'id'],
      name: ['客户名称', '客户', '姓名', '客户姓名', '店铺名称', '公司名称', '门店名称', 'name'],
      contact: ['联系人', '对接人', '负责人', '采购负责人', 'contact'],
      phone: ['电话', '手机', '手机号', '联系电话', '联系方式', 'phone', 'tel'],
      industry: ['行业', '客户行业', '所属行业', 'industry'],
      lastPurchaseDate: ['最近交易日期', '最近成交日期', '上次交易日期', '最后交易日期', '最近下单日期', '最近采购日期', 'lastPurchaseDate', 'last_purchase_date'],
      cycleDays: ['复购周期', '复购周期天数', '采购周期', 'cycleDays', 'cycle_days'],
      product: ['主要产品', '采购品名', '常购产品', '产品', 'product'],
      amount: ['最近交易额', '成交金额', '交易金额', '金额', 'amount'],
      note: ['备注', '说明', 'note'],
    },
  },
};

export function configPath(dataDir) {
  return path.join(resolveDataDir(dataDir), 'config.json');
}

export function loadConfig(dataDir) {
  const raw = readJson(configPath(dataDir), {});
  return deepMerge(DEFAULT_CONFIG, raw && typeof raw === 'object' ? raw : {});
}

export function saveConfig(dataDir, patch) {
  const dir = resolveDataDir(dataDir);
  ensureDir(dir);
  const merged = deepMerge(loadConfig(dir), patch || {});
  writeJsonAtomic(path.join(dir, 'config.json'), merged);
  return merged;
}
