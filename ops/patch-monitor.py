from pathlib import Path

root = Path(__file__).resolve().parents[1] / 'vendor/monitor/server/src'
file = root / 'history-jobs.ts'
text = file.read_text()
edits = [
    ('  duplicate: boolean;\n};','  duplicate: boolean;\n  effort: string | null;\n};'),
    ('  durationMs: number | null;\n};','  durationMs: number | null;\n  model?: string | null;\n  effort?: string | null;\n};'),
    ('    target.usageEvents = [...target.usageEvents ?? [], ...job.usageEvents ?? []];',
     '    target.usageEvents = [...target.usageEvents ?? [], ...job.usageEvents ?? []];\n    target.parsedTurns = [...target.parsedTurns ?? [], ...job.parsedTurns ?? []];'),
    ('function readSessionNames(', 'export function readSessionNames('),
    ('function mergeJobsByTask(', 'export function mergeJobsByTask('),
    ('function consolidateSubagentUsage(', 'export function consolidateSubagentUsage('),
    ("      if (recordType === 'turn_context') activeModel = asString(payload?.model) ?? activeModel;",
     "      if (recordType === 'turn_context') { activeModel = asString(payload?.model) ?? activeModel; activeEffort = asString(payload?.effort ?? payload?.reasoning_effort) ?? activeEffort; }"),
    ('  let activeModel: string | null = null;', '  let activeModel: string | null = null;\n  let activeEffort: string | null = null;'),
    ("""      activeModel = asString(payload?.model)?.trim() || null;
      continue;""", """      activeModel = asString(payload?.model)?.trim() || null;
      activeEffort = asString(payload?.effort ?? payload?.reasoning_effort);
      const turnId = asString(payload?.turn_id ?? payload?.turnId);
      if (turnId) Object.assign(ensureTurn(turns, turnId), { model: activeModel, effort: activeEffort });
      continue;"""),
    ("""      turn.startedAtMs = recordTimestampMs ?? turn.startedAtMs;
      latestTurnId""", """      turn.startedAtMs = recordTimestampMs ?? turn.startedAtMs;
      turn.model ??= activeModel;
      turn.effort ??= activeEffort;
      latestTurnId"""),
    ("""      const incrementCost = increment && incrementComplete ? estimateApiEquivalentCost(increment, activeModel) : null;""", """      const usageModel = asString(payload?.usage_model) ?? activeModel;
      const usageEffort = asString(payload?.usage_effort) ?? activeEffort;
      const incrementCost = increment && incrementComplete ? estimateApiEquivalentCost(increment, usageModel) : null;"""),
    ('          model: activeModel, tokensComplete: incrementComplete });','          model: usageModel, effort: usageEffort, tokensComplete: incrementComplete });'),
    ('        completedAtMs: maximum(old?.completedAtMs', '        model: turn.model ?? old?.model, effort: turn.effort ?? old?.effort,\n        completedAtMs: maximum(old?.completedAtMs'),
]
for old, new in edits:
    if new in text:
        continue
    if text.count(old) != 1:
        raise SystemExit(f'Check upstream Monitor parser before applying {old}')
    text = text.replace(old, new, 1)
file.write_text(text)

file = root / 'history-pricing.ts'
text = file.read_text()
anchor = 'const MODEL_PRICING: Record<string, ModelPricing> = {'
rates = '''
  // https://developers.openai.com/api/docs/models/compare
  "gpt-6.2-astra": { input: 8, cachedInput: 0.4, cacheWriteInput: 10, output: 40 },
  "gpt-6.2-sol": { input: 2, cachedInput: 0.1, cacheWriteInput: 2.5, output: 10 },'''
if rates not in text:
    if text.count(anchor) != 1:
        raise SystemExit('Check upstream Monitor pricing before applying')
    file.write_text(text.replace(anchor, anchor + rates, 1).replace("verifiedAt: '2026-10-30'", "verifiedAt: '2026-11-18'").replace("verifiedAt: model === 'gpt-6.1-terra'", "verifiedAt: model.startsWith('gpt-6.2-') ? '2026-11-18' : model === 'gpt-6.1-terra'"))

# https://developers.openai.com/api/docs/models/gpt-6.3-astra
# Standard short context, including 30-minute writes. Monitor already applies
# the 272k input threshold and the 2x input / 1.5x output long-context rates.
text = file.read_text()
astra = '  "gpt-6.3-astra": { input: 8, cachedInput: 0.4, cacheWriteInput: 10, output: 40 },'
if astra not in text:
    if text.count(anchor) != 1 or '"gpt-6.3-astra":' in text:
        raise SystemExit('Check Monitor Astra pricing before updating')
    file.write_text(text.replace(anchor, anchor + '\n' + astra, 1)
        .replace("unit: 'perMillionTokens', verifiedAt: '2026-11-18'", "unit: 'perMillionTokens', verifiedAt: '2026-12-14'")
        .replace("verifiedAt: model.startsWith('gpt-6.2-')", "verifiedAt: model === 'gpt-6.3-astra' ? '2026-12-14' : model.startsWith('gpt-6.2-')"))
