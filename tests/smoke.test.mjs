import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { once } from 'node:events';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawn, execFileSync } from 'node:child_process';
import { setTimeout as wait } from 'node:timers/promises';
import { createInterface } from 'node:readline';

test('fresh installation serves local logs without an account socket, matches ccusage and leaves messages private',
  {timeout:30000},async t=>{
  const base=mkdtempSync(join(tmpdir(),'dashboard-check-'));
  t.after(()=>rmSync(base,{recursive:true,force:true}));
  const env={...process.env,CODEX_HOME:join(base,'codex'),DASHBOARD_DATA:join(base,'data'),
    PORT:'0',DASHBOARD_FIXTURE_MODE:'0',DASHBOARD_TAILNET_HOST:''};
  const sessions=join(env.CODEX_HOME,'sessions');
  mkdirSync(sessions,{recursive:true});
  const id='00000000-0000-4000-8000-000000000007';
  const when=Date.parse('2025-01-15T01:00:00Z');
  const iso=i=>new Date(when+i*1000).toISOString();
  const count={input_tokens:100,cached_input_tokens:20,output_tokens:25,reasoning_output_tokens:5,total_tokens:125};
  const log=[
    ['session_meta',{id,cwd:'/example/demo',timestamp:iso(0),source:'cli'}],
    ['event_msg',{type:'task_started',turn_id:'turn'}],
    ['turn_context',{turn_id:'turn',model:'gpt-6.2-sol',effort:'high'}],
    ['event_msg',{type:'user_message',message:'DO_NOT_PUBLISH_THIS_MESSAGE'}],
    ['event_msg',{type:'token_count',info:{last_token_usage:count,total_token_usage:count}}],
    ['event_msg',{type:'task_complete',turn_id:'turn',duration_ms:4000}],
  ].map(([type,payload],index)=>JSON.stringify({timestamp:iso(index),type,payload})).join('\n')+'\n';
  writeFileSync(join(sessions,'rollout-2025-01-15T01-00-00-'+id+'.jsonl'),log);
  execFileSync(process.execPath,['ccusage.mjs'],{env,timeout:15000});
  const app=spawn(process.execPath,['--import','tsx','server.mjs'],{env,stdio:['ignore','pipe','inherit']});
  try {
    const lines=createInterface({input:app.stdout});
    const [line]=await once(lines,'line',{signal:AbortSignal.timeout(5000)});
    const url=line.match(/http:\/\/127\.0\.0\.1:\d+$/)?.[0];
    assert(url);
    const get=async path=>{
      const res=await fetch(url+path,{signal:AbortSignal.timeout(2500)});
      assert.equal(res.status,200);
      return res.json();
    };
    let status;
    for(let i=0;i<80;i++){
      status=await get('/api/status');
      if(status.monitor?.at && status.quota.error)break;
      await wait(100);
    }
    assert.equal(status.monitor?.scanned,1);
    assert.deepEqual(status.monitor.errors,[]);
    assert.equal(status.quota.windows['seven-day'].current,null);
    assert(status.quota.error);
    const daily=await get('/api/ccusage?type=daily');
    assert.equal(daily.report[0]?.total,125);
    for(const type of ['monthly','session']){
      const result=await get('/api/ccusage?type='+type);
      assert.equal(result.report[0]?.total,125);
    }
    const report=await get('/api/report?range=all');
    assert.equal(report.summary.total,125);
    assert.equal(report.summary.cache,20);
    assert.equal(report.summary.sessions,1);
    assert.equal(report.tasks[0].project.name,'demo');
    assert.equal(report.tasks[0].title,null);
    assert(!JSON.stringify([report,status,daily]).includes('DO_NOT_PUBLISH_THIS_MESSAGE'));
    assert.match(await (await fetch(url+'/')).text(),/Codex 用量/);
    assert.equal((await fetch(url+'/data/tasks.json')).status,404);
    assert.equal((await fetch(url+'/api/status',{method:'POST'})).status,405);
  } finally {
    if(app.exitCode==null&&app.signalCode==null){const done=once(app,'exit');app.kill();await done;}
  }
});

test('local account connection checks the same login twice and does not request a token refresh',
  {timeout:10000},async t=>{
  const { createServer }=await import('node:http');
  const { WebSocketServer }=await import('ws');
  const { rpcQuota,officialWindows }=await import('../quota.mjs');
  const dir=mkdtempSync(join(tmpdir(),'quota-'));
  const path=join(dir,'control.sock');
  const server=createServer(),ws=new WebSocketServer({server});
  t.after(()=>{ws.close();server.close();rmSync(dir,{recursive:true,force:true});});
  const calls=[];
  const now=Math.floor(Date.now()/1000);
  ws.on('connection',client=>client.on('message',data=>{
    const {id,method,params}=JSON.parse(data);
    if(id==null)return;
    calls.push([method,params?.refreshToken]);
    const result=id===3?{rateLimits:{limitId:'codex',
      primary:{usedPercent:10,windowDurationMins:300,resetsAt:now+2400},
      secondary:{usedPercent:34,windowDurationMins:10080,resetsAt:now+35000}}}:
      {account:{type:'chatgpt',email:'sample@example.invalid',planType:'test'}};
    client.send(JSON.stringify({id,result}));
  }));
  server.listen(path);
  await once(server,'listening');
  const {result}=await rpcQuota(path);
  assert.deepEqual(calls,[['initialize',undefined],['account/read',false],
    ['account/rateLimits/read',undefined],['account/read',false]]);
  assert.deepEqual(Object.fromEntries(officialWindows(result,now).map(w=>[w.key,w.usedPercent])),
    {'five-hour':10,'seven-day':34});
});
