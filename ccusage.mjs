import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { root, zone, codexHome } from './config.mjs';
import { openStore } from './store.mjs';

const exec = promisify(execFile);
const store = openStore();
const types = { daily:'daily', monthly:'monthly', session:'sessions' };
const summary = ({inputTokens=0, outputTokens=0, cacheReadTokens=0, cacheCreationTokens=0, reasoningOutputTokens=0, totalTokens=0}) => ({
  input:inputTokens+cacheReadTokens, output:outputTokens, cache:cacheReadTokens, write:cacheCreationTokens, reasoning:reasoningOutputTokens, total:totalTokens,
});

try {
  store.set('ccusage', {...store.get('ccusage',{}),progress:'running',error:null});
  const reports = {}, totals = {}, counts = {}, reportAt = {};
  for (const [type,key] of Object.entries(types)) {
    const result = JSON.parse((await exec(root+'node_modules/.bin/ccusage',['codex',type,'--offline','--no-cost','--json','--timezone',zone],
        {env:{...process.env,CODEX_HOME:codexHome,CCUSAGE_OFFLINE:'1'},maxBuffer:64*1024*1024,timeout:900_000})).stdout);
    if (!Array.isArray(result[key]) || !result.totals) throw new Error(`ccusage ${type} 输出结构不兼容`);
    counts[type] = result[key].length;
    totals[type] = summary(result.totals);
    reportAt[type] = Date.now();
    reports[type] = result[key].map(r=>({period:r.date||r.month||r.lastActivity||null,
      session:type==='session' ? r.sessionId : undefined, ...summary(r)}));
  }
  store.set('ccusage',{at:Date.now(),reports,totals,counts,reportAt,progress:'done'});
  console.log('ccusage reports',counts);
} catch (e) {
  const error = e.killed ? 'ccusage 扫描超时' : e.code ? `ccusage 进程状态 ${e.code}` : 'ccusage 报告读取失败';
  store.set('ccusage',{...store.get('ccusage',{}),progress:'failed',error,attempted:Date.now()});
  console.error(error);
  process.exitCode = 1;
}
