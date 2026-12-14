// 把 EvoQA 自己的 mock 夹具导出成插件后端的种子数据。
//
//   node --experimental-strip-types plugin/tools/export-seed.mts
//
// 之所以要生成而不是手抄：资产正文（含 1280 字符的加固 flow 片段）和血缘账本的
// SQL 预览是断言与截图的素材，手抄一旦和 `frontend/services/impl/mock/mockData.ts`
// 分叉，插件里跑的就是一份假数据，验证结论也跟着假。
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  INITIAL_ASSETS,
  INITIAL_REMOTE_CATALOG,
  INITIAL_RUN_REPORTS,
} from '../../frontend/services/impl/mock/mockData.ts';

const here = dirname(fileURLToPath(import.meta.url));
const out = resolve(here, '../seed/state.seed.json');

// 后端只需要账本视图用到的那几个字段，run report 其余部分（steps/dbChecks/logs）
// 属于 Step 2.4 未迁移的执行能力，不带进插件。
const runs = Object.values(INITIAL_RUN_REPORTS).map((report) => ({
  runId: report.runId,
  scenarioId: report.scenarioId,
  scenarioTitle: report.scenarioTitle,
  envName: report.envName,
  status: report.status,
  startedAt: report.startedAt,
  entries: report.ledgerEntries,
}));

const seed = {
  generatedFrom: 'frontend/services/impl/mock/mockData.ts',
  assets: INITIAL_ASSETS,
  remoteCatalog: INITIAL_REMOTE_CATALOG,
  runs,
};

mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, `${JSON.stringify(seed, null, 2)}\n`, 'utf8');
console.log(
  `seed: ${seed.assets.length} assets, ${seed.remoteCatalog.length} remote, ` +
    `${runs.length} runs (${runs.reduce((n, r) => n + r.entries.filter((e) => !e.cleaned).length, 0)} uncleaned) -> ${out}`,
);
