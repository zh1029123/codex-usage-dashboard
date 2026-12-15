import { createServer } from 'node:http';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { data, root, port, hour, zone } from './config.mjs';
import { openStore } from './store.mjs';
import { attribution, kinds, pollQuota, quotaView, samples } from './quota.mjs';
import { buildReport, unionIntervals, localDate, reconcileDaily } from './analysis.mjs';

const store = openStore();
const fixtureMode = process.env.DASHBOARD_FIXTURE_MODE === '1';
let snapshot = null;
let mtime = 0;
let allIntervals = [];
let quotaEvents = [];
let localDaily=null, lastUsage=null, snapshotFailed=false;
function refreshSnapshot() {
  try {
    const filename = join(data, 'tasks.json');
    const nextMtime = statSync(filename).mtimeMs;
    if (mtime === nextMtime) {snapshotFailed=false;return;}
    const next = JSON.parse(readFileSync(filename,'utf8'));
    const intervals = unionIntervals(next.tasks.flatMap(t=>t.turns));
    const daily=new Map(), events=[];
    let latest=0;
    for (const task of next.tasks) {
      for (let i=0;i<task.events.length;i++) {
        const e=task.events[i];
        if (e[0]==null) continue;
        latest=Math.max(latest,e[0]);
        const date=localDate(e[0]);
        if (!daily.has(date)) daily.set(date,{total:0,retained:0});
        const row=daily.get(date);
        row.total+=e[6];
        if(e[10]) row.retained+=e[6];
        events.push({key:task.id+':'+i,observedAt:e[0]/1000,weight:e[7] || e[6],tokens:e[6],unpriced:!e[7]});
      }
    }
    localDaily=daily;
    quotaEvents=events;
    allIntervals=intervals;
    lastUsage=latest||null;
    snapshotFailed=false;
    snapshot = next;
    mtime = nextMtime;
  } catch (e) {
    snapshotFailed=true;
    if (e.code !== 'ENOENT') console.error('无法加载统计快照',e.message);
  }
}
function activity(start,end) {
  return unionIntervals(allIntervals,start,end).reduce((n,[a,b])=>n+b-a,0);
}

if (!fixtureMode) {
  function startHistory() {
    const worker = new Worker(new URL('./history.mjs', import.meta.url));
    worker.on('message', msg=>store.set('monitor',msg));
    worker.on('error', e=>{ console.error('日志采集进程',e.message); store.set('monitor',{failed:true,at:Date.now(),errors:[{reason:e.code || '采集进程异常'}]}); });
    worker.on('exit', ()=>setTimeout(startHistory,30_000));
  }
  startHistory();
  pollQuota(store,(start,end)=>{refreshSnapshot();return activity(start,end);});
}

const status = (q, now) => {
  const recent = store.get('monitor') || snapshot?.status;
  const cc = store.get('ccusage');
  return {
    zone, now, quota:q,
    monitor: recent ? {...recent,stale: now-recent.at>180000, snapshotFailed, lastUsage } : null,
    ccusage: cc ? {at:cc.at,error:cc.error ?? null,progress:cc.progress ?? null,
      stale:!!cc.at && now-cc.at>26*3600000,comparison:reconcileDaily(localDaily,cc.reports?.daily??[],cc.reportAt?.daily??cc.at),
      counts:cc.counts,totals:cc.totals} : null,
    snapshotAt:snapshot?.at ?? null, sourceVersions:versions,
  };
};
const versions = JSON.parse(readFileSync(join(root,'versions.json'),'utf8'));
const files = { '/':'index.html','/style.css':'style.css','/app.js':'app.js' };
const mime = { 'index.html':'text/html; charset=utf-8','style.css':'text/css; charset=utf-8','app.js':'text/javascript; charset=utf-8' };

function trend(p, account, now) {
  const range = p.get('range') || '24';
  const kind = p.get('kind') || 'seven-day';
  if (!kinds.includes(kind) || !['5','24','168','cycle'].includes(range)) throw new Error('无效的趋势范围');
  // SQLite returns reset from the row that supplied the single MAX(at).
  const cycles = account ? store.db.prepare('SELECT cycle,reset,COUNT(*) AS points,MAX(at) AS latest FROM sample WHERE account=? AND kind=? GROUP BY cycle ORDER BY cycle DESC').all(account,kind) : [];
  const selected = Number(p.get('cycle')) || cycles[0]?.cycle || null;
  const from = range === 'cycle' ? selected : now-Number(range)*hour;
  const rows = selected && range === 'cycle' ? samples(store,account,0,kind,selected) : samples(store,account,from || now,kind);
  const boundaries = rows.map((r,i)=>i===0 || r.cycle!==rows[i-1].cycle ||
    r.observedAt-rows[i-1].observedAt>180);
  const deltas = rows.flatMap((r,i)=>boundaries[i] || boundaries[i+1] || i===rows.length-1 ||
    r.usedPercent!==rows[i-1]?.usedPercent || r.usedPercent!==rows[i+1]?.usedPercent
      ? [{...r,broken:boundaries[i]}] : []);
  const first = rows[0] ?? null;
  const last = rows.at(-1) ?? null;
  const interruptions = rows.slice(1).filter((r,i)=>r.cycle===rows[i].cycle&&r.observedAt-rows[i].observedAt>180).length;
  return {points:deltas,rawCount:rows.length,kind,cycles,selected,first,last,interruptions,
    from:from||now,to:range==='cycle'?(last?.observedAt||now):now};
}
function send(res, code, type, body) {
  res.writeHead(code, {
    'Content-Type':type, 'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff', 'Referrer-Policy':'no-referrer',
    'Content-Security-Policy':"default-src 'self'; connect-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  });
  res.end(body);
}
const reply = (res, code, body) => send(res,code,'application/json; charset=utf-8',JSON.stringify(body));
let cachedAttribution = { key:'', value:null };
const tailnetHost = process.env.DASHBOARD_TAILNET_HOST?.toLowerCase();
const server = createServer((req,res) => {
  const host = req.headers.host?.toLowerCase();
  const localHost = /^(?:localhost|127\.0\.0\.1)(?::[0-9]{1,5})?$/.test(host || '');
  if ((!localHost && !(tailnetHost && host === tailnetHost)) ||
      req.headers['sec-fetch-site'] === 'cross-site') return reply(res,403,{error:'请求来源无效'});
  if (req.method !== 'GET') return reply(res,405,{error:'仅支持读取'});
  const url = new URL(req.url,`http://127.0.0.1:${port}`);
  if (Object.hasOwn(files,url.pathname)) {
    const file = files[url.pathname];
    return send(res,200,mime[file],readFileSync(join(root,'web',file)));
  }
  if (!url.pathname.startsWith('/api/')) return reply(res,404,{error:'页面不存在'});
  const nowMs = Date.now();
  const now = Math.floor(nowMs/1000);
  refreshSnapshot();
  try {
    const account = store.get('quota',{})?.account;
    if (url.pathname === '/api/trend') return reply(res,200,trend(url.searchParams,account,now));
    if (url.pathname === '/api/report') {
      const key = `${account}:${mtime}:${store.get('quota',{})?.at}`;
      if (cachedAttribution.key !== key) cachedAttribution = {key,value:attribution(samples(store,account,0,'seven-day'),quotaEvents)};
      return reply(res,200,buildReport(snapshot,url.searchParams,nowMs,cachedAttribution.value));
    }
    if (url.pathname === '/api/status') return reply(res,200,status(quotaView(store,activity,now),nowMs));
    if (url.pathname === '/api/ccusage') {
      const type = url.searchParams.get('type') || 'daily';
      if (!['daily','monthly','session'].includes(type)) return reply(res,400,{error:'无效的报告类型'});
      const cc = store.get('ccusage');
      return reply(res,200,{at:cc?.reportAt?.[type]??cc?.at??null,report:cc?.reports?.[type]??[]});
    }
    return reply(res,404,{error:'接口不存在'});
  } catch (e) {
    if (/无效|日期/.test(e.message)) return reply(res,400,{error:e.message});
    console.error(e);
    return reply(res,500,{error:'读取统计失败，请稍后重试'});
  }
});
server.listen(port,'127.0.0.1',()=>console.log(`Codex 使用分析 http://127.0.0.1:${server.address().port}`));
