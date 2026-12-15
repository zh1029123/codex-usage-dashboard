import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync,mkdirSync,readFileSync,writeFileSync,rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { Worker } from 'node:worker_threads';
import { zstdCompressSync } from 'node:zlib';
import { alertKeys,attribution,forecast,forecastEstimate,measured,officialWindows,quotaView,recordQuota,resetBetween,samples } from '../quota.mjs';
import { openStore } from '../store.mjs';
import { buildReport,unionIntervals } from '../analysis.mjs';
import { monitorLines,retainRecord } from '../scan.mjs';

const week = 604800;
const now = Math.floor(Date.now()/1000);
const point = (at,used,cycle=1,reset=now+43200) => ({key:'seven-day',observedAt:at,usedPercent:used,resetsAt:reset,windowDurationMins:10080,cycle});
const official = (used,reset) => ({rateLimits:{limitId:'codex',primary:{usedPercent:used,windowDurationMins:10080,resetsAt:reset},secondary:null}});

test('official accounts without a five-hour window leave it missing and ignore alternate buckets',()=>{
  const payload = official(31,now+week);
  payload.rateLimitsByLimitId = {codex:payload.rateLimits, other:{limitId:'other',primary:{usedPercent:70,windowDurationMins:300,resetsAt:now+200}}};
  assert.deepEqual(officialWindows(payload,now).map(x=>[x.key,x.usedPercent]),[['seven-day',31]]);
});

test('sampling gaps and resets do not generate consumption or speed',()=>{
  const points=[point(now-600,32),point(now-540,35),point(now-300,41),point(now-240,1,2),point(now-180,2,2)];
  assert.deepEqual(measured(points,now-3600,now),{used:4,rate:120,covered:120,full:false});
  assert.equal(measured([points[0]],now-3600,now).used,null);
  assert.equal(resetBetween(point(now,0),point(now+60,0,1,now+43260)),false);
  assert.equal(resetBetween(point(now,80),point(now+60,0,1,now+week)),true);
});

test('forecast requires sustained quota progression and actual activity, retaining idle time in wall-clock rate',()=>{
  const points=Array.from({length:61},(_,i)=>point(now-3600+i*60,50+i/2));
  assert.equal(forecast(points.slice(-4),now,()=>1200000),null);
  assert.equal(forecast(points,now,()=>0),null);
  const f=forecast(points,now,()=>1800000);
  assert.equal(f.rate,30);
  assert.equal(f.activeRate,60);
  assert.equal(f.eta,now+2400);
  assert.equal(forecast(points,now+181,()=>1800000),null);
  assert(alertKeys(point(now,90),null,f.eta).some(([k])=>k==='exhaustion'));
  assert(!alertKeys(point(now,90),null,now+7201).some(([k])=>k==='exhaustion'));
});

test('a collector gap can still support a clearly marked forecast when most of the window was measured',()=>{
  const points=Array.from({length:181},(_,i)=>i>155&&i<170?null:point(now-10800+i*60,35+Math.floor(i/30)+(i>=170?7:0))).filter(Boolean);
  const actual=measured(points,now-10800,now);
  const {value,reason}=forecastEstimate(points,now,()=>1800000);
  assert.equal(reason,null);
  assert.equal(value.method,'covered');
  assert.equal(value.rate,actual.rate);
  assert.equal(actual.used,6);
  assert.equal(value.activeRate,null);
  assert.equal(forecastEstimate(points.slice(-10),now,()=>1800000).reason,'coverage');
  assert.equal(forecastEstimate(points,now,()=>0).reason,'activity');
  const quiet=Array.from({length:181},(_,i)=>point(now-10800+i*60,32+Math.floor(Math.min(i,130)/30)));
  assert.equal(forecastEstimate(quiet,now,()=>1800000).value.method,'covered');
});

test('quota thresholds are inclusive, deduplicated by cycle and durable across reopen, with stale last-good values',t=>{
  const dir=mkdtempSync(join(tmpdir(),'quota-qc-')); t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const name=join(dir,'quota.sqlite');
  let store=openStore(name);
  const who={email:'test@example.invalid',planType:'test'};
  recordQuota(store,who,official(79,now+180),now);
  assert.equal(quotaView(store,()=>0,now).notices.length,0);
  for(const [offset,used] of [[60,80],[120,91],[180,95]]) recordQuota(store,who,official(used,now+180),now+offset);
  recordQuota(store,who,official(96,now+180),now+240);
  recordQuota(store,who,official(0,now+week+180),now+300);
  assert.deepEqual(quotaView(store,()=>0,now+300).notices.map(x=>x.kind).sort(),['remaining-10','remaining-20','remaining-5','reset']);
  const previous=store.get('quota');
  store.set('quota',{...previous,error:'离线'});
  store.db.close();
  store=openStore(name);
  const q=quotaView(store,()=>0,now+360);
  assert.equal(q.windows['seven-day'].current.usedPercent,0);
  assert.equal(q.windows['seven-day'].stale,true);
  assert.equal(q.windows['five-hour'].available,false);
  assert.equal(samples(store,previous.account,0,'seven-day').length,6);
  store.db.close();
});

test('model attribution conserves quota points, leaves gaps and unrelated usage unassigned',()=>{
  const points=[point(now-500,2),point(now-440,6),point(now-380,8),point(now-80,12),point(now-20,13)];
  const events=[{key:'A',observedAt:now-470,weight:1},{key:'B',observedAt:now-470,weight:3},{key:'C',observedAt:now-200,weight:4}];
  const x=attribution(points,events);
  assert.deepEqual([...x.shares],[['A',1],['B',3]]);
  assert.equal(x.assigned,4);
  assert.equal(x.unassigned,7);
});

test('date, project, model and effort filters align event and time statistics',()=>{
  const from = new Date('2026-11-12T09:00:00+08:00').getTime();
  const end = from + 7*86400000;
  const event=(at,model,effort)=>[at,model,effort,100,20,60,120,.01,5,0];
  const project={id:'proj',name:'Project'};
  const result=buildReport({tasks:[{id:'sample',title:'Demo',project,events:[event(from,'A','high'),event(from+2000,'B','low')],
    turns:[[from,from+61000,'A','high'],[from+1000,from+62000,'A','high'],[from+10000,from+29000,'B','low']]}]},
    new URLSearchParams('project=proj&range=custom&from=2026-11-12&to=2026-11-12&model=A&effort=high'),end,
    {shares:new Map([['sample:0',.5]]),assigned:.5,unassigned:2});
  assert.equal(result.summary.total,120);
  assert.equal(result.summary.cache,60);
  assert.equal(result.summary.active,62000);
  assert.equal(result.models[0].quotaTokens,120);
  assert.equal(result.tasks[0].quota,.5);
  assert.deepEqual(result.tasks[0].breakdown.map(x=>[x.model,x.effort,x.total,x.active]),[['A','high',120,62000]]);
  assert.equal(result.daily[0].date,'2026-11-12');
  assert.equal(result.heat[3][9],62000);
  assert.deepEqual(unionIntervals([[0,4],[3,6],[9,10]],1,9),[[1,6]]);
});

test('the end date excludes the next midnight and page requests are bounded by results',()=>{
  const focus=Date.parse('2026-11-12T23:59:59+08:00');
  const project={id:'proj',name:'Project'};
  const event=(at,total)=>[at,'A','high',total,0,0,total,0,0,0];
  const data={tasks:[{id:'sample',project,events:[event(focus,30),event(focus+1000,20)],turns:[]}]};
  const p=new URLSearchParams('range=custom&from=2026-11-12&to=2026-11-12&page=999');
  const r=buildReport(data,p,focus+3600000,{shares:new Map(),assigned:0,unassigned:0});
  assert.equal(r.summary.total,30);
  assert.equal(r.page,1);
  assert.equal(r.tasks.length,1);
});

test('Monitor worker reads compressed and archived logs with exactly-once count and a model switch',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'monitor-qc-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const root=join(dir,'codex');
  const active=join(root,'sessions');
  const archives=join(root,'archived_sessions');
  mkdirSync(active,{recursive:true});
  mkdirSync(archives,{recursive:true});
  const data=join(dir,'data');
  mkdirSync(data);
  const iso = (offset) => new Date((now+offset)*1000).toISOString();
  function transcript(id,cwd,turns) {
    const count=(input_tokens)=>({input_tokens,cached_input_tokens:5,output_tokens:20,reasoning_output_tokens:2,total_tokens:input_tokens+20});
    const lines = [[-180,'session_meta',{id,timestamp:iso(-180),cwd,source:'cli'}]];
    let cumulative=0;
    for(const [i,[model,effort,tokens]] of turns.entries()) {
      const s=-160+i*30, turn_id='turn'+i;
      cumulative+=tokens;
      lines.push([s,'event_msg',{type:'task_started',turn_id}],[s,'turn_context',{turn_id,model,effort}],
        [s+10,'event_msg',{type:'token_count',info:{last_token_usage:count(tokens),total_token_usage:count(cumulative)}}],
        [s+20,'event_msg',{type:'task_complete',turn_id,duration_ms:20000}]);
    }
    return lines.map(([offset,type,payload])=>JSON.stringify({timestamp:iso(offset),type,payload})).join('\n')+'\n';
  }
  const alpha='01000000-0000-0000-0000-000000000001', beta='01000000-0000-0000-0000-000000000002';
  const a='rollout-a-'+alpha+'.jsonl', b='rollout-b-'+beta+'.jsonl';
  const raw=transcript(alpha,'/private/a',[['gpt-6-astra','high',100],['gpt-6.2-sol','low',60]]);
  writeFileSync(join(active,a),raw);
  writeFileSync(join(active,a+'.zst'),zstdCompressSync(raw));
  writeFileSync(join(archives,a),raw);
  writeFileSync(join(archives,b+'.zst'),zstdCompressSync(transcript(beta,'/private/b',[['gpt-6-luna','medium',75]])));
  const w=new Worker(new URL('../history.mjs',import.meta.url),{env:{...process.env,CODEX_HOME:root,DASHBOARD_DATA:data}});
  try {
    const [status]=await once(w,'message');
    assert.equal(status.files,2);
    assert.equal(status.compressed,1);
    assert.equal(status.archives,1);
    assert.equal(status.errors.length,0);
    const snapshot=JSON.parse(readFileSync(join(data,'tasks.json'),'utf8'));
    const x=snapshot.tasks.find(x=>x.id===alpha);
    assert.deepEqual(x.events.map(v=>[v[1],v[2],v[6]]),[['gpt-6-astra','high',120],['gpt-6.2-sol','low',80]]);
    assert.equal(x.turns.length,2);
    assert.equal(snapshot.tasks.find(x=>x.id===beta).events[0][6],95);
    assert(!JSON.stringify(snapshot).includes('/private/'));
  } finally { await w.terminate(); }
});

test('verified remote compaction counts once while local cumulative usage stays unchanged',()=>{
  const rows=[];
  const add=(type,payload)=>retainRecord(rows,JSON.stringify({timestamp:'2026-11-18T00:00:00Z',type,payload}));
  const usage={input_tokens:300,cached_input_tokens:250,output_tokens:20,total_tokens:320};
  add('turn_context',{model:'gpt-6.2-sol',effort:'high'});
  add('token_usage_record',{response_id:'local',usage});
  add('event_msg',{type:'token_count',info:{last_token_usage:usage,total_token_usage:usage}});
  add('compacted',{compaction_response_id:'local'});
  add('token_usage_record',{response_id:'remote',usage});
  add('compacted',{compaction_response_id:'remote'});
  add('compacted',{compaction_response_id:'remote'});
  assert.deepEqual([...monitorLines(rows)].map(s=>JSON.parse(s).payload).filter(p=>p.type==='token_count').map(p=>[p.usage_model,p.info.last_token_usage.total_tokens]),
    [[undefined,320],['gpt-6.2-sol',320]]);
});

import { consumption } from '../quota.mjs';
import { reconcileDaily } from '../analysis.mjs';
import { estimateApiEquivalentCost } from '../vendor/monitor/server/src/history-pricing.ts';

test('weekly totals include known changes across gaps without interpolating speed or resets',()=>{
  const p=[point(now-700,48),point(now-640,52),point(now-300,62),point(now-240,0,2),point(now-180,6,2),point(now-120,5,2),point(now-60,6,2)];
  const m=consumption(p,now-3600,now);
  assert.equal(m.amount,20);
  assert.equal(m.resets,1);
  assert.equal(m.acrossGaps,10);
  assert.equal(m.used,10);
  assert.equal(m.covered,240);
  assert.equal(m.rate,150);
  assert.equal(consumption([p[0]],now-3600,now).amount,null);
  assert.equal(consumption([p[0],p[2]],now-3600,now).rate,null);
});

test('daily cross-check explains only exact differences and omits the report date',()=>{
  const daily=new Map([['2026-12-01',{total:360,retained:60}],['2026-12-02',{total:25}],['2026-12-03',{total:44,retained:2}],['2026-12-04',{total:130}]]);
  const comparison=reconcileDaily(daily,[{period:'2026-12-01',total:300},{period:'2026-12-02',total:25},{period:'2026-12-03',total:40}], Date.parse('2026-12-04T04:40:00+08:00'));
  assert.equal(comparison.days,3);
  assert.equal(comparison.through,'2026-12-03');
  assert.deepEqual(comparison.differences.map(x=>[x.date,x.explained]),[['2026-12-01',true],['2026-12-03',false]]);
  assert.equal(reconcileDaily(null,[],Date.now()),null);
});

test('unpriced models in a shared interval switch all weights in that interval to tokens',()=>{
  const p=[point(now-240,0),point(now-180,2),point(now-120,6),point(now-60,8)];
  const events=[
    {key:'A',observedAt:now-230,weight:2,tokens:120},
    {key:'B',observedAt:now-200,weight:40,tokens:40,unpriced:true},
    {key:'A',observedAt:now-140,weight:3,tokens:10},
    {key:'B',observedAt:now-160,weight:1,tokens:90}];
  const result=attribution(p,events);
  assert.equal(result.shares.get('A'),4.5);
  assert.equal(result.shares.get('B'),1.5);
  assert.deepEqual(result.unassignedEvents,[[(now-60)*1000,2]]);
  assert.equal(result.assigned+result.unassigned,8);
});

test('filtered dates apply to estimated quota, latest activity, mobile pages and retained tokens',()=>{
  const current=Date.parse('2026-12-05T15:30:00+08:00'),old=current-2*86400000;
  const event=(when,model)=>[when,model,'high',100,0,30,100,.01,0,0,true];
  const tasks=Array.from({length:12},(_,i)=>({id:String(i),project:{id:'p'+i,name:'Project '+i},events:[event(old,'A'),event(current+i,'A'),event(current+2000,'B')],turns:[]}));
  const shares=new Map(tasks.flatMap(t=>[[t.id+':0',10],[t.id+':1',.25],[t.id+':2',.75]]));
  const a={shares,assigned:132,unassigned:10,unassignedEvents:[[old,7],[current,3]]};
  const p=new URLSearchParams('range=custom&from=2026-12-05&to=2026-12-05&model=A&sort=latest&size=10');
  const r=buildReport({tasks},p,current+3000,a);
  assert.equal(r.tasks.length,10);
  assert.equal(r.projects[0].id,'p11');
  assert.equal(Date.parse(r.tasks[0].updated),current+11);
  assert.equal(r.quota.allocated,3);
  assert.equal(r.quota.unassigned,3);
  assert.equal(r.quota.outside,9);
  assert.equal(r.summary.retainedTokens,1200);
  p.set('page','2');
  assert.equal(buildReport({tasks},p,current+3000,a).tasks.length,2);
  p.set('to','2026-12-06');
  assert.throws(()=>buildReport({tasks},p,current+3000,a),/日期/);
});

test('Astra 6.3 estimates include standard input, cache hits, 30m writes, output and long context',()=>{
  const cost=(inputTokens,model='gpt-6.3-astra')=>estimateApiEquivalentCost({inputTokens,cachedInputTokens:20000,cacheWriteInputTokens:1000,outputTokens:2000},model);
  assert.equal(cost(120000),.898);
  assert.equal(cost(272000),(252000*8+20000*.4+1000*10+2000*40)/1e6);
  assert.equal(cost(290000),(270000*16+20000*.8+1000*20+2000*60)/1e6);
  assert.equal(cost(20,'not-in-catalog'),null);
});

test('when a quota category disappears its last reading retains the original time',()=>{
  const db=openStore(':memory:');
  const user={email:'unit-test@example.invalid'};
  recordQuota(db,user,official(12,now+week),now);
  recordQuota(db,user,{rateLimits:{limitId:'codex'}},now+60);
  const q=quotaView(db,()=>0,now+61);
  assert.equal(q.at,now);
  assert.equal(q.windows['seven-day'].current.usedPercent,12);
  assert(q.windows['seven-day'].stale);
  assert.equal(q.windows['seven-day'].forecast,null);
  db.db.close();
});
