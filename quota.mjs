import { createHash } from 'node:crypto';
import WebSocket from 'ws';
import { normalizeRateLimits } from './vendor/tracker/server/codex/normalize.ts';
import { calculateProjection } from './vendor/tracker/server/analytics.ts';
import { attributeQuotaUsage } from './vendor/tracker/server/threadUsage.ts';
import { codexHome, day, hour } from './config.mjs';

export const kinds = ['five-hour','seven-day'];
const interval = 60;
const gap = 3 * interval;
const drop = 2.5;

export function rpcQuota(path = codexHome + '/app-server-control/app-server-control.sock') {
  return new Promise((resolve, reject) => {
    const sock = new WebSocket(`ws+unix://${path}:/`, { maxPayload: 256 * 1024, handshakeTimeout: 5000 });
    const timer = setTimeout(() => finish(new Error('额度接口超时')), 18000);
    let account, result, done = false;
    const send = (msg) => sock.send(JSON.stringify(msg));
    function finish(error) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (sock.readyState < WebSocket.CLOSING) sock.close();
      if (error) reject(error);
      else resolve({ account, result });
    }
    sock.on('error', e => finish(new Error(e.code === 'ENOENT' || e.code === 'ECONNREFUSED' ? '本机 Codex App Server 套接字不可用' : '本机 Codex App Server 连接失败')));
    sock.on('close', () => finish(new Error('Codex App Server 已断开')));
    sock.on('open', () => send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'local_usage_dashboard', version: '1.0.0' } } }));
    sock.on('message', (buf) => {
      let msg;
      try { msg = JSON.parse(buf); } catch { return; }
      if (![1,2,3,4].includes(msg.id)) return;
      if (msg.error) {
        const limited = /429|rate.limit|too many/i.test(msg.error.message || '');
        return finish(Object.assign(new Error(limited ? '官方额度接口请求受限' : `额度 RPC 请求失败（${msg.error.code ?? '未知'}）`), { limited }));
      }
      if (msg.id === 1) {
        send({ method: 'initialized' });
        send({ id: 2, method: 'account/read', params: { refreshToken: false } });
      }
      if (msg.id === 2) {
        account = msg.result?.account;
        if (account?.type !== 'chatgpt' || !account.email) return finish(new Error('当前登录未公开 ChatGPT 额度身份'));
        send({ id: 3, method: 'account/rateLimits/read' });
      }
      if (msg.id === 3) {
        result = msg.result;
        send({ id: 4, method: 'account/read', params: { refreshToken: false } });
      }
      if (msg.id === 4) {
        const current = msg.result?.account;
        if (current?.email !== account?.email || current?.planType !== account?.planType) return finish(new Error('采集期间 Codex 账号发生变化'));
        finish();
      }
    });
  });
}

export function officialWindows(result, now) {
  const raw = result?.rateLimitsByLimitId?.codex ?? (result?.rateLimits?.limitId === 'codex' ? result.rateLimits : null);
  if (!raw) return [];
  return normalizeRateLimits(raw).filter(w => kinds.includes(w.key) && w.resetsAt > 0)
    .map(w => ({ ...w, observedAt: now }));
}

const isIdle = (p, q) => p.usedPercent === 0 && q.usedPercent === 0 && p.resetsAt > p.observedAt;
export function resetBetween(p, q) {
  return p && (q.usedPercent < p.usedPercent - drop ||
    (p.resetsAt !== q.resetsAt && !isIdle(p, q) &&
      (q.observedAt >= p.resetsAt || Math.abs(q.resetsAt - p.resetsAt) > 120)));
}

function windowFromRow(r) {
  return { key: r.kind, observedAt: r.at, usedPercent: r.used, resetsAt: r.reset, windowDurationMins: r.minutes, cycle: r.cycle };
}

export function alertKeys(point, previous, exhaustedAt) {
  const candidates = [];
  if (point.key === 'seven-day') {
    for (const threshold of [20,10,5]) if (100 - point.usedPercent <= threshold) candidates.push([`remaining-${threshold}`, `周额度还剩 ${threshold}% 或更少`]);
  }
  if (previous && resetBetween(previous, point)) candidates.push(['reset', point.key === 'seven-day' ? '周额度已重置' : '5 小时额度已重置']);
  if (exhaustedAt != null && exhaustedAt - point.observedAt <= 2 * hour &&
      exhaustedAt >= point.observedAt && exhaustedAt < point.resetsAt) {
    candidates.push(['exhaustion', point.key === 'seven-day' ? '周额度预计在 2 小时内耗尽' : '5 小时额度预计在 2 小时内耗尽']);
  }
  return candidates;
}

function notice(store, account, w, type, body) {
  const key = `${w.key}:${w.cycle}:${type}`;
  const r = store.db.prepare('INSERT OR IGNORE INTO notice VALUES (?,?,?,?,?)').run(account, key, w.observedAt, type, body);
  if (r.changes) process.emit('codex-dashboard-notice', { key, at: w.observedAt, type, body }); // optional local outbound adapter
}

export function samples(store, account, from, kind = null, cycle = null) {
  if (!account) return [];
  if (cycle !== null && kind) return store.db.prepare('SELECT * FROM sample WHERE account=? AND kind=? AND cycle=? ORDER BY at').all(account, kind, cycle).map(windowFromRow);
  return (kind ? store.db.prepare('SELECT * FROM sample WHERE account=? AND kind=? AND at>=? ORDER BY at').all(account, kind, from)
    : store.db.prepare('SELECT * FROM sample WHERE account=? AND at>=? ORDER BY at,kind').all(account, from)).map(windowFromRow);
}

export function recordQuota(store, who, result, now) {
  const account = createHash('sha256').update(who.email.trim().toLowerCase()).digest('hex');
  const windows = officialWindows(result, now);
  store.transaction(() => {
    for (const w of windows) {
      const row = store.db.prepare('SELECT * FROM sample WHERE account=? AND kind=? ORDER BY at DESC LIMIT 1').get(account, w.key);
      const prev = row ? windowFromRow(row) : null;
      w.cycle = !prev || resetBetween(prev, w) ? now : prev.cycle;
      store.db.prepare('INSERT OR REPLACE INTO sample VALUES (?,?,?,?,?,?,?)')
        .run(account, w.key, now, w.usedPercent, w.resetsAt, w.windowDurationMins, w.cycle);
      for (const [type, body] of alertKeys(w, prev, null)) notice(store, account, w, type, body);
    }
    store.set('quota', { account, plan: who.planType ?? null, at: now, lastGap: (store.get('quota',{}).at ? now-store.get('quota',{}).at : null), present: windows.map(w => w.key), error: windows.length ? null : '官方当前未返回可用的额度窗口', interval, nextAt: now + interval });
  });
}

export function pollQuota(store, activity) {
  const previous=store.get('quota',{});
  let retry = previous.interval??interval;
  async function poll() {
    let now = Math.floor(Date.now()/1000);
    try {
      const { account, result } = await rpcQuota();
      now = Math.floor(Date.now()/1000);
      retry = interval;
      recordQuota(store, account, result, now);
      const state = store.get('quota', {});
      for (const kind of state.present) {
        const points = samples(store,state.account,now-day,kind);
        const current = points.at(-1);
        const prediction = forecast(points,now,activity);
        if (prediction?.eta && current) {
          for (const [type,body] of alertKeys(current,null,prediction.eta).filter(x=>x[0]==='exhaustion')) notice(store,state.account,current,type,body);
        }
      }
    } catch (e) {
      retry = e.limited ? Math.min(Math.max(120,retry*2),900) : interval;
      store.set('quota', { ...store.get('quota', {}), error: e.message, attempted: now, interval: retry, nextAt: now + retry });
      console.error('额度采集', e.message);
    }
    setTimeout(poll, retry * 1000);
  }
  const delay=(previous.nextAt??0)*1000-Date.now();
  if(delay>0&&delay<=900000)return setTimeout(poll,delay);
  return poll();
}

export function measured(points, start, end) {
  let covered = 0, used = 0, intervals = 0, high = null;
  for (let i = 1; i < points.length; i++) {
    const a = points[i-1], b = points[i];
    const dt = b.observedAt - a.observedAt;
    if (a.observedAt < start || b.observedAt > end || dt <= 0 || dt > gap || a.cycle !== b.cycle) { high=null; continue; }
    covered += dt;
    high=Math.max(high??0,a.usedPercent);
    used += Math.max(0,b.usedPercent-high);
    high=Math.max(high,b.usedPercent);
    intervals++;
  }
  return { used: intervals ? used : null, rate: covered > 0 ? used / covered * hour : null, covered, full: covered >= (end-start)*0.95 };
}

// Amounts can include a confirmed change between two readings in one
// cycle. Rates and projections only use closely spaced observations.
export function consumption(points,start,end) {
  const m=measured(points,start,end);
  let previous, high, first=null, resets=0, acrossGaps=0, amount=null;
  for (const p of points) {
    if (p.observedAt<start || p.observedAt>end) continue;
    first??=p;
    if (previous && p.cycle===previous.cycle) {
      const diff=Math.max(0,p.usedPercent-high);
      amount=(amount??0)+diff;
      if (p.observedAt-previous.observedAt>gap) acrossGaps+=diff;
      high=Math.max(high,p.usedPercent);
    } else {
      if (previous) resets++;
      high=p.usedPercent;
    }
    previous=p;
  }
  return {...m,amount,acrossGaps,resets,first:first?.usedPercent??null,last:previous?.usedPercent??null,
    span:previous?previous.observedAt-first.observedAt:0};
}

export function forecastEstimate(points, now, activity) {
  const current = points.at(-1);
  const unavailable = reason => ({ value:null, reason });
  if (!current || now-current.observedAt>gap) return unavailable('stale');
  if (current.resetsAt<=now) return unavailable('reset');
  if (current.usedPercent>=100) return { value:{rate:null,activeRate:null,eta:now,state:'exhausted'}, reason:null };

  const horizon = current.windowDurationMins<=360 ? hour : 3*hour;
  const recent = points.filter(p=>p.cycle===current.cycle && p.observedAt>=now-horizon);
  const continuous = [current];
  for (let i=recent.length-2;i>=0;i--) {
    const point = recent[i];
    if (continuous[0].observedAt-point.observedAt>gap) break;
    continuous.unshift({...point,resetsAt:current.resetsAt});
  }
  let start = continuous[0].observedAt;
  let observed = current.observedAt-start;
  let rate;
  let method = 'continuous';

  // Prefer the recent measured pace when coverage is sufficient. Brief gaps
  // and a quiet half hour should not erase a longer, well-observed trend.
  const measurement = measured(recent,now-horizon,now);
  if (measurement.covered>=horizon*.75 && measurement.used>=2) {
    start = recent[0].observedAt;
    observed = measurement.covered;
    rate = measurement.rate;
    method = 'covered';
  } else if (observed>=1800 && continuous.length>=15) {
    if (current.usedPercent<=continuous[0].usedPercent) return unavailable('flat');
    rate = calculateProjection(current,continuous).percentPerHour;
  } else {
    return unavailable(measurement.covered<horizon*.75?'coverage':'flat');
  }
  const active = activity(start*1000,current.observedAt*1000)/1000;
  if (active<300) return unavailable('activity');
  if (!(rate>0)) return unavailable('flat');
  const eta = now+Math.round((100-current.usedPercent)/rate*hour);
  return {value:{rate,activeRate:method==='continuous'?rate*observed/active:null,
    eta:eta<current.resetsAt?eta:null,state:eta<current.resetsAt?'projected':'after-reset',
    minutes:Math.floor(observed/60),activeMinutes:Math.round(active/60),method},reason:null};
}

export function forecast(points, now, activity) {
  return forecastEstimate(points,now,activity).value;
}

export function attribution(points, events) {
  const shares = new Map(), unassignedEvents=[];
  const from=points[0]?.observedAt??null, to=points.at(-1)?.observedAt??null;
  const ordered=events.filter(e=>e.weight>0 && e.observedAt>from && e.observedAt<=to)
    .sort((a,b)=>a.observedAt-b.observedAt);
  let assigned=0, unassigned=0, cursor=0, high=0;
  let segment=[], pending=[];
  function skip(p,delta) {
    if (delta<=0) return;
    unassigned+=delta;
    unassignedEvents.push([p.observedAt*1000,delta]);
  }
  function flush() {
    if (segment.length>1 && pending.length) {
      const result=attributeQuotaUsage(segment,pending);
      assigned+=result.attributedPercent;
      for (const [key,row] of result.byKey) if (row.percent>0) shares.set(key,(shares.get(key)||0)+row.percent);
    }
    segment=[]; pending=[];
  }
  for (const p of points) {
    const prev=segment.at(-1);
    if (prev && (p.cycle!==prev.cycle || p.observedAt-prev.observedAt>gap)) {
      if (p.cycle===prev.cycle) skip(p,p.usedPercent-high);
      flush();
    }
    if (!segment.length) {
      high=p.usedPercent;
      while (cursor<ordered.length && ordered[cursor].observedAt<=p.observedAt) cursor++;
    } else if (p.usedPercent>high) {
      const first=cursor;
      let byTokens=false;
      while (cursor<ordered.length && ordered[cursor].observedAt<=p.observedAt) {
        if (ordered[cursor].unpriced) byTokens=true;
        cursor++;
      }
      // Within one measured increase never mix USD and Token weights.
      if (cursor===first) skip(p,p.usedPercent-high);
      for (let i=first;i<cursor;i++) {
        const e=ordered[i];
        pending.push(byTokens ? {...e,weight:e.tokens??e.weight} : e);
      }
      high=p.usedPercent;
    }
    segment.push({...p,resetsAt:segment[0]?.resetsAt??p.resetsAt});
  }
  flush();
  return {shares,assigned,unassigned,unassignedEvents,from,to};
}

export function quotaView(store, activity, now) {
  const q = store.get('quota', {});
  const windows = {};
  const all = samples(store,q.account,now-day-gap);
  for (const kind of kinds) {
    const rows = all.filter(x=>x.key===kind);
    const current = rows.at(-1) ?? samples(store,q.account,0,kind).at(-1) ?? null;
    const stale = !!current && (!!q.error || !q.present?.includes(kind) || now-current.observedAt>gap || current.resetsAt<=now);
    const estimate = stale ? {value:null,reason:'stale'} : forecastEstimate(rows,now,activity);
    windows[kind] = { current, stale, available:q.present?.includes(kind)??false,
      forecast:estimate.value, forecastReason:!current&&!q.error&&q.at?'unavailable':estimate.reason,
      metrics: Object.fromEntries([1,3,24,168].map(h=>[h,consumption(h===168 ? samples(store,q.account,now-7*day-gap,kind) : rows,now-h*hour,now)])) };
  }
  const lastGood = Math.max(...Object.values(windows).map(w=>w.current?.observedAt??0));
  return { plan: q.plan ?? null, at: lastGood || null, error: q.error ?? null, interval: q.interval ?? interval, lastGap: q.lastGap ?? null, nextAt:q.nextAt??null,
    windows, notices: q.account ? store.db.prepare('SELECT key, at, kind, body FROM notice WHERE account=? ORDER BY at DESC LIMIT 40').all(q.account) : [] };
}
