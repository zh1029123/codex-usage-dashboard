import { basename, dirname, join } from 'node:path';
import { existsSync, readdirSync, statSync, writeFileSync, renameSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { parentPort } from 'node:worker_threads';
import { DatabaseSync } from 'node:sqlite';
import { IncrementalSessionLog } from './vendor/monitor/server/src/session-log-reader.ts';
import { parseHistorySessionFile, mergeJobsByTask, consolidateSubagentUsage, readSessionNames } from './vendor/monitor/server/src/history-jobs.ts';
import { readProjectResolver } from './vendor/monitor/server/src/project-metadata.ts';
import { estimateApiEquivalentCost } from './vendor/monitor/server/src/history-pricing.ts';
import { retainRecord, monitorLines, scanCompressed } from './scan.mjs';
import { codexHome, data, day } from './config.mjs';

const cache = new DatabaseSync(join(data, 'sessions.sqlite'));
cache.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=10000;
  CREATE TABLE IF NOT EXISTS rollouts (
    name TEXT PRIMARY KEY, fingerprint TEXT, archived INTEGER, compressed INTEGER, body TEXT NOT NULL
  )`);
const all = new Map(cache.prepare('SELECT * FROM rollouts').all().map(r => [r.name, { ...r, job: JSON.parse(r.body), body: undefined }]));
const put = cache.prepare('INSERT OR REPLACE INTO rollouts VALUES (?,?,?,?,?)');
const readers = new Map();
const index = join(codexHome, 'session_index.jsonl');
const version = '4';
let lastSnapshot = existsSync(join(data,'tasks.json')) ? Date.now() : 0;
let lastMetadata = '';
let taskCount = null;
let missingNames = new Set();
let retainedTokens = 0;

function discover() {
  function* walk(dir) {
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      const file = join(dir, ent.name);
      if (ent.isDirectory()) yield* walk(file);
      else if (ent.isFile() && /\.jsonl(?:\.zst)?$/.test(ent.name)) yield file;
    }
  }
  const chosen = new Map();
  const sessions = join(codexHome, 'sessions');
  if (!existsSync(sessions)) throw new Error('会话日志目录不可访问');
  for (const [dir, archived] of [[sessions, false], [join(codexHome, 'archived_sessions'), true]]) {
    if (archived && !existsSync(dir)) continue;
    for (const file of walk(dir)) {
      const compressed = file.endsWith('.zst');
      const name = basename(file).replace(/\.zst$/, '');
      const current = chosen.get(name);
      if (!current || (current.compressed && !compressed)) chosen.set(name, { file, archived, compressed, name });
    }
  }
  return [...chosen.values()].sort((a,b) => b.name.localeCompare(a.name));
}

async function indexRollout(entry, now) {
  const { file, name, archived, compressed } = entry;
  const stat = statSync(file);
  const fingerprint = [version, stat.dev, stat.ino, stat.size, stat.mtimeMs].join(':');
  const prior = all.get(name);
  if (prior?.fingerprint === fingerprint && Boolean(prior.archived) === archived) return false;
  let records;
  if (compressed) {
    records = [];
    await scanCompressed(file, (line) => retainRecord(records, line));
    readers.delete(name);
  } else {
    let cursor = readers.get(name);
    if (!cursor) {
      cursor = { log: new IncrementalSessionLog(), records: [] };
      readers.set(name, cursor);
    }
    cursor.log.read(file, line => retainRecord(cursor.records, line), () => { cursor.records = []; });
    records = cursor.records;
    if (now-stat.mtimeMs>day*1000) readers.delete(name);
  }
  const sessionId = /([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\.jsonl$/i.exec(name)?.[1] ?? name;
  const job = parseHistorySessionFile({ sessionId, fileContent: monitorLines(records), updatedAt: stat.mtime.toISOString(), nowMs: now });
  if (job) {
    job.archived = archived;
    // Only store the selected statistics, including the Monitor event and turn
    // timelines used for post-parse deduplication and attribution.
    delete job.quotaCalibrationEvents;
    delete job.quotaDailyUsage;
    delete job.preview;
  }
  put.run(name, fingerprint, Number(archived), Number(compressed), JSON.stringify(job));
  all.set(name, { name, fingerprint, archived, compressed, job });
  return true;
}

function publish(status, now) {
  const names = readSessionNames(index);
  const resolveProject = readProjectResolver(codexHome);
  // Keep evidence of historical files separately, even when their subagents
  // are folded into an active parent. Do not change the cached log records.
  const merged = mergeJobsByTask([...all.values()].flatMap(row => row.job ? [{...row.job}] : []), now, null);
  const liveIds = new Set([...all.values()].filter(row=>!missingNames.has(row.name)).map(row=>row.job?.id));
  const retained = new Set();
  for (const job of merged) {
    if (!liveIds.has(job.id)) for (const e of job.usageEvents ?? []) retained.add(e);
    // On an unfinished turn count only the time up to the last confirmed
    // response from this session, never the idle time up to the present.
    const last = job.parsedTurns?.at(-1);
    if (last?.startedAtMs && last.completedAtMs == null && last.durationMs == null) {
      const until = (job.usageEvents ?? []).reduce((at,e)=>e.duplicate?at:Math.max(at,e.at||0),0);
      if (until>last.startedAtMs) {
        job.parsedTurns = [...job.parsedTurns.slice(0,-1),{...last,completedAtMs:until,partial:true}];
      }
    }
  }
  const jobs = consolidateSubagentUsage(merged);
  const namesByProject = new Map(), parents = new Map();
  retainedTokens = 0;
  const tasks = jobs.map(job => {
    const cwd = job.cwd;
    const resolved = resolveProject(job);
    const project = resolved ?? (cwd ? { id: createHash('sha256').update(cwd).digest('hex').slice(0, 14), name: basename(cwd) || cwd } : { id: 'none', name: '未归属项目' });
    if (!namesByProject.has(project.name)) namesByProject.set(project.name,new Set());
    namesByProject.get(project.name).add(project.id);
    if (cwd && !resolved) parents.set(project.id,basename(dirname(cwd)));
    const events = (job.usageEvents ?? []).filter(e => !e.duplicate && e.usage.totalTokens > 0).map(e => [
      e.at, e.model, e.effort ?? null, e.usage.inputTokens, e.usage.outputTokens, e.usage.cachedInputTokens,
      e.usage.totalTokens, e.cost ?? (e.tokensComplete ? estimateApiEquivalentCost(e.usage,e.model) : null),
      e.usage.reasoningOutputTokens, e.usage.cacheWriteInputTokens ?? 0, ...(retained.has(e)?[true]:[]),
    ]);
    for (const e of events) if (e[10]) retainedTokens+=e[6];
    const turns = (job.parsedTurns ?? []).flatMap(t => {
      const start = t.startedAtMs ?? (t.completedAtMs != null && t.durationMs != null ? t.completedAtMs - t.durationMs : null);
      if (!Number.isFinite(start)) return [];
      const end = t.durationMs != null ? start + t.durationMs : t.completedAtMs;
      return end > start ? [[start, end, t.model ?? null, t.effort ?? null, ...(t.partial?[true]:[])]] : [];
    });
    return { id: job.id, title: names.get(job.id)?.slice(0, 160) ?? null, project, archived: job.archived,
      started: job.createdAt, updated: job.updatedAt, events, turns, incomplete: Boolean(job.hasIncompleteUsage) };
  });
  for (const task of tasks) {
    const {name,id}=task.project;
    const ids=namesByProject.get(name);
    if (ids?.size>1) {
      const parent=parents.get(id);
      const unique=parent && [...ids].filter(key=>parents.get(key)===parent).length===1;
      task.project={...task.project,name:unique?parent+'/'+name:name+' · '+id.slice(0,5)};
    }
  }
  status.retainedTokens=retainedTokens;
  const file = join(data, 'tasks.json');
  writeFileSync(file + '.tmp', JSON.stringify({ at: Date.now(), status, tasks }), { mode: 0o600 });
  renameSync(file + '.tmp', file);
  lastSnapshot = Date.now();
  taskCount = tasks.length;
  parentPort?.postMessage({ ...status, tasks: taskCount });
}

async function run() {
  const start = Date.now();
  const entries = discover();
  const seen = new Set(entries.map(e => e.name));
  const missing = new Set([...all.keys()].filter(name=>!seen.has(name)));
  const filesChanged = missing.size!==missingNames.size || [...missing].some(k=>!missingNames.has(k));
  missingNames = missing;
  const errors = [];
  const metadata = [index, join(codexHome,'.codex-global-state.json')].map(file=>statSync(file,{throwIfNoEntry:false})?.mtimeMs ?? 0).join(':');
  let changed = filesChanged || metadata!==lastMetadata || !existsSync(join(data, 'tasks.json'));
  lastMetadata = metadata;
  let scanned = 0;
  for (const entry of entries) {
    try { changed = await indexRollout(entry, start) || changed; }
    catch (e) { errors.push({ session: entry.name.slice(-42), reason: e.name }); }
    scanned++;
    if (changed && Date.now() - lastSnapshot > 15000 && scanned % 10 === 0) {
      publish({ scanning: true, at: Date.now(), files: entries.length, scanned, errors, missing: missing.size }, start);
      changed = false;
    }
  }
  for (const name of readers.keys()) if (!seen.has(name)) readers.delete(name);
  const status = { scanning: false, at: Date.now(), files: entries.length, scanned, errors,
    missing: missing.size, retainedTokens,
    compressed: entries.filter(e => e.compressed).length, archives: entries.filter(e => e.archived).length };
  if (changed) publish(status,start);
  else parentPort?.postMessage({ ...status, tasks: taskCount });
}

async function loop() {
  try { await run(); }
  catch (e) { parentPort?.postMessage({ scanning: false, failed: true, at: Date.now(), errors: [{ reason: e.code || e.message }] }); }
  setTimeout(loop, 60_000);
}
process.on('SIGINT', () => cache.close());
if (parentPort) loop();
