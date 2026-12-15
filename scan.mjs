import { createReadStream } from 'node:fs';
import { createZstdDecompress } from 'node:zlib';
import { pipeline } from 'node:stream/promises';

const maxRecord = 8 * 1024 * 1024;
const envelope = /^\s*\{\s*"timestamp"\s*:\s*"[^"]+"\s*,\s*"type"\s*:\s*"([^"]+)"/;
const event = /"payload"\s*:\s*\{\s*"type"\s*:\s*"([^"]+)"/;
const wanted = new Set(['session_meta', 'turn_context', 'token_usage_record', 'compacted', 'event_msg']);
const wantedEvent = new Set(['token_count', 'task_started', 'task_complete', 'turn_aborted']);

function worthReading(head) {
  const text = head.toString('utf8');
  const kind = envelope.exec(text)?.[1];
  const subtype = kind === 'event_msg' ? event.exec(text)?.[1] : undefined;
  return (!kind || wanted.has(kind)) && (!subtype || wantedEvent.has(subtype));
}

export async function scanCompressed(file, consume) {
  await pipeline(createReadStream(file), createZstdDecompress({ chunkSize: 512 * 1024 }), async chunks => {
    let parts = [];
    let bytes = 0;
    let drop = false;
    const add = (part, end) => {
      if (drop || !part.length) return;
      if (!parts.length && (part.length >= 512 || end) && !worthReading(part.subarray(0, 512))) {
        drop = true;
        return;
      }
      bytes += part.length;
      if (bytes > maxRecord) { drop = true; parts = []; return; }
      parts.push(part);
    };
    const finish = () => {
      if (!drop && parts.length) consume((parts.length === 1 ? parts[0] : Buffer.concat(parts, bytes)).toString('utf8'));
      parts = [];
      bytes = 0;
      drop = false;
    };
    for await (const chunk of chunks) {
      let start = 0;
      for (let end = chunk.indexOf(10); end !== -1; end = chunk.indexOf(10, start)) {
        add(chunk.subarray(start, end), true);
        finish();
        start = end + 1;
      }
      if (start < chunk.length) add(chunk.subarray(start), false);
    }
    finish();
  });
}

const counters = ['input_tokens', 'cached_input_tokens', 'cache_write_input_tokens', 'output_tokens', 'reasoning_output_tokens', 'total_tokens'];
const countKey = obj => obj ? JSON.stringify(counters.map(k => Number(obj[k] || 0))) : null;
const pick = (obj, keys) => Object.fromEntries(keys.filter(k => obj[k] !== undefined).map(k => [k, obj[k]]));
const tokenCounts = obj => obj && typeof obj === 'object' ? pick(obj, counters) : null;

export function retainRecord(records, line) {
  if (!worthReading(Buffer.from(line.slice(0, 512)))) return;
  let record;
  try { record = JSON.parse(line); } catch { return; }
  const { timestamp, type, payload: p } = record || {};
  if (!p || !wanted.has(type)) return;
  let payload;
  switch (type) {
    case 'session_meta': {
      payload = pick(p, ['id', 'timestamp', 'cwd', 'model_provider', 'modelProvider', 'forked_from_id', 'forkedFromId', 'parent_thread_id', 'parentThreadId', 'originator']);
      if (typeof p.source === 'string') payload.source = p.source;
      else if (p.source?.subagent) payload.source = { subagent: { thread_spawn: pick(p.source.subagent?.thread_spawn ?? {}, ['parent_thread_id']) } };
      break;
    }
    case 'turn_context':
      payload = pick(p, ['cwd', 'model', 'effort', 'reasoning_effort', 'turn_id', 'turnId', 'model_provider', 'modelProvider']);
      break;
    case 'token_usage_record':
      payload = { ...pick(p, ['response_id', 'model']), usage: tokenCounts(p.usage), thread_token_usage: tokenCounts(p.thread_token_usage) };
      break;
    case 'compacted':
      if (typeof p.compaction_response_id !== 'string') return;
      payload = pick(p, ['compaction_response_id']);
      break;
    case 'event_msg':
      if (!wantedEvent.has(p.type)) return;
      payload = pick(p, ['type', 'turn_id', 'turnId', 'completed_at', 'completedAt', 'duration_ms']);
      if (p.type === 'token_count') payload.info = {
        last_token_usage: tokenCounts(p.info?.last_token_usage), total_token_usage: tokenCounts(p.info?.total_token_usage),
      };
      break;
  }
  records.push({ timestamp, type, payload });
}

export function* monitorLines(records) {
  // ccusage distinguishes remote compaction from local compaction that already
  // advanced token_count. Project the confirmed remote records for the Monitor parser.
  const pending = new Map();
  const confirmed = new Set();
  const emitted = new Set();
  let latest, priorTotal, model, effort;
  function* compact(id) {
    const r = pending.get(id);
    if (!r || emitted.has(id)) return;
    pending.delete(id);
    emitted.add(id);
    yield JSON.stringify({
      type: 'event_msg', timestamp: r.timestamp,
      payload: { type: 'token_count', usage_model: r.model, usage_effort: r.effort, info: { last_token_usage: r.payload.usage } },
    });
  }
  for (const r of records) {
    const p = r.payload;
    if (r.type === 'turn_context') ({ model, effort = p.reasoning_effort } = p);
    if (r.type === 'token_usage_record') {
      if (!p.response_id || !p.usage) continue;
      latest = p.response_id;
      if (!pending.has(latest)) pending.set(latest, { ...r, model: p.model || model, effort });
      if (confirmed.has(latest)) yield* compact(latest);
      continue;
    }
    if (r.type === 'compacted') {
      confirmed.add(p.compaction_response_id);
      yield* compact(p.compaction_response_id);
      continue;
    }
    if (p.type === 'token_count') {
      const total = countKey(p.info.total_token_usage);
      const before = pending.get(latest);
      if (before && total && total !== priorTotal && (
        countKey(p.info.last_token_usage) === countKey(before.payload.usage) ||
        total === countKey(before.payload.thread_token_usage)
      )) pending.delete(latest);
      if (total) priorTotal = total;
    }
    yield JSON.stringify(r);
  }
}
