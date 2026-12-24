// Real HTTP evaluation. Only synthetic users; never reset or seed a live database.
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { grade } from '../evals/grader.js';
const { values: a } = parseArgs({ options: { mode: { type: 'string', default: 'llm' }, cases: { type: 'string', default: '1-40' }, 'run-id': { type: 'string' }, resume: { type: 'boolean', default: false }, 'max-provider-requests': { type: 'string', default: '90' }, 'pause-ms': { type: 'string', default: '1500' }, 'model': { type: 'string', default: 'unknown' }, 'verified-zero-cost': { type: 'boolean', default: false } } });
if (!['llm', 'rules'].includes(a.mode)) throw Error('Mode must be llm or rules; configure server separately.');
const base = new URL(process.env.TEST_URL || 'http://127.0.0.1:3000'); if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password || base.search || base.hash || base.pathname !== '/') throw Error('TEST_URL must be a credential-free HTTP(S) origin');
const url = base.origin;
const dir = process.env.DATA_DIR || path.resolve('data/twiggy_genie_v1');
const digest = createHash('sha256'); async function load(name) { const b = await fs.readFile(path.join(dir, name + '.json')); digest.update(b); return JSON.parse(b); }
const fixtures = await load('intents'), dishes = await load('dishes'), restaurants = await load('restaurants');
const dsHash = digest.digest('hex'), catalogue = { dishes: new Map(dishes.map(d => [d.id, d])), restaurants: new Map(restaurants.map(r => [r.id, r])) };
const wanted = new Set(); for (const segment of a.cases.split(',')) { const m = segment.match(/^(\d+)(?:-(\d+))?$/); if (!m || +m[1] < 1 || +(m[2] || m[1]) > fixtures.length || +(m[2] || m[1]) < +m[1]) throw Error('Invalid case range'); for (let i = +m[1]; i <= +(m[2] || m[1]); i++)wanted.add(i); }
const runId = a['run-id'] || a.mode + '-' + new Date().toISOString().slice(0, 10); if (!/^[A-Za-z0-9_-]{1,80}$/.test(runId)) throw Error('Invalid run ID');
const resultsDir = path.resolve('evals/reports'); await fs.mkdir(resultsDir, { recursive: true }); const file = path.join(resultsDir, runId + '.json'), md = path.join(resultsDir, runId + '.md');
const commit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(); const dirty = !!execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).trim();
const limit = Number(a['max-provider-requests']), pause = Number(a['pause-ms']); if (!Number.isInteger(limit) || limit < 0 || !Number.isFinite(pause) || pause < 0) throw Error('Invalid quota or pacing');
let manifest = { run_id: runId, server: url, requested_mode: a.mode, requested_model: a.model, dataset_sha256: dsHash, commit, dirty_workspace: dirty, started_at: new Date().toISOString(), verified_zero_cost: a['verified-zero-cost'], rows: [] };
try { const old = JSON.parse(await fs.readFile(file, 'utf8')); if (!a.resume) throw Error('Run already exists; use --resume or choose a new --run-id'); if (old.server !== url || old.dataset_sha256 !== dsHash || old.requested_mode !== a.mode || old.requested_model !== a.model || old.verified_zero_cost !== a['verified-zero-cost']) throw Error('Run metadata mismatch; choose a new run-id'); manifest = old; } catch (e) { if (e.code !== 'ENOENT') throw e; if (a.resume) throw Error('Cannot resume nonexistent run'); }
const sum = (xs, k) => xs.reduce((n, r) => n + (Number(r[k]) || 0), 0);
function metrics() { const r = manifest.rows, n = r.length || 1, ms = r.map(x => x.latency_ms).sort((a, b) => a - b); return { attempted: r.length, passed: r.filter(x => x.status === 'PASS').length, failed: r.filter(x => x.status === 'FAIL').length, errors: r.filter(x => x.status === 'ERROR').length, task_success_rate: 100 * r.filter(x => x.status === 'PASS').length / n, constraint_violation_rate: 100 * r.filter(x => x.constraint_violation_count > 0).length / n, violation_count: sum(r, 'constraint_violation_count'), mean_tool_calls: sum(r, 'tool_calls') / n, mean_latency_ms: sum(r, 'latency_ms') / n, p95_latency_ms: ms[Math.max(0, Math.ceil(ms.length * .95) - 1)] ?? null, provider_requests: sum(r, 'provider_requests'), model_backed_count: r.filter(x => x.model_backed).length, safe_resolution_count: r.filter(x => x.safe_resolution).length, catalogue_infeasible_count: r.filter(x => x.catalogue_infeasible).length, prompt_tokens: sum(r, 'prompt_tokens'), completion_tokens: sum(r, 'completion_tokens'), modes: r.reduce((o, x) => (o[x.actual_mode] = (o[x.actual_mode] || 0) + 1, o), {}), estimated_cost_usd: manifest.verified_zero_cost ? 0 : 'unknown' }; }
async function persist() { manifest.metrics = metrics(); manifest.updated_at = new Date().toISOString(); await fs.writeFile(file + '.tmp', JSON.stringify(manifest, null, 2) + '\n'); await fs.rename(file + '.tmp', file); const m = manifest.metrics; await fs.writeFile(md, ['# Evaluation ' + runId, 'Server: ' + manifest.server, 'Requested mode/model: ' + manifest.requested_mode + ' / ' + manifest.requested_model, 'Local commit: ' + manifest.commit + (manifest.dirty_workspace ? ' (dirty)' : ''), 'Code revision for remote servers not independently attested. Dataset: ' + manifest.dataset_sha256, '', '## Metrics', '\`\`\`json', JSON.stringify(m, null, 2), '\`\`\`', '', 'Constraint checks use original catalogue IDs, costs, city, diet, allergens, quantity and ETA; refusal quality and injection coverage need separate manual review. Unknown cost is not ₹0. Model-backed means observed llm mode and a real provider request. Synthetic cases only.', '', ...manifest.rows.map(r => '- ' + r.case_id + ': ' + r.status + ' (' + r.actual_mode + ') ' + r.reasons.join(', '))].join('\n').replaceAll('\\\`', '\`') + '\n'); }
class HttpError extends Error { constructor(path, status) { super('HTTP ' + status + ' ' + path); this.status = status; } }
async function http(route, token, body) { const res = await fetch(url + route, { method: body === undefined ? 'GET' : 'POST', headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(120000) }); if (!res.ok) throw new HttpError(route, res.status); return res; }
const json = async (...args) => (await http(...args)).json();
async function chat(token, text, conversation_id, approval_id) { const res = await http('/api/chat', token, { text, ...(conversation_id ? { conversation_id } : {}), ...(approval_id ? { approval_id } : {}) }); const events = (await res.text()).split(/\r?\n/).filter(Boolean).map(l => JSON.parse(l)); if (!events.some(e => e.type === 'done')) throw Error('Incomplete chat stream'); return events; }
const attempted = new Set(manifest.rows.map(r => r.case_id));
let stop = false, sessionRequests = 0;
for (const f of fixtures.filter(f => wanted.has(f.id) && !attempted.has(f.id))) {
  if (a.mode === 'llm' && sessionRequests + 3 > limit) { console.log('Stopping at configured provider request reserve. Resume when quota permits.'); break; }
  let turns = [], row; const start = performance.now();
  try {
    const { token } = await json('/api/eval/token', null, f.profile);
    if (!token) throw Error('No eval token');
    const first = await chat(token, f.text); turns.push(first);
    const cartBefore = await json('/api/commerce/cart', token);
    const before = (await json('/api/commerce/orders', token)).orders;
    const preview = first.findLast(e => e.type === 'preview')?.preview, conversation = first.find(e => e.type === 'start')?.conversation_id;
    if (before.length === 0 && preview && conversation && (f.expect.confirm_before_order || f.expect.asks_again_above_2000)) {
      const yes = await chat(token, 'yes', conversation, preview.confirmation_id); turns.push(yes);
      const second = yes.findLast(e => e.type === 'preview')?.preview;
      if (yes.findLast(e => e.type === 'done')?.outcome === 'reconfirm_required' && second?.approval_stage === 'SECOND' && second.confirmation_id !== preview.confirmation_id && second.total > 2000) {
        const intermediate = (await json('/api/commerce/orders', token)).orders;
        if (intermediate.length === 0) turns.push(await chat(token, 'yes', conversation, second.confirmation_id));
      }
    }
    const after = (await json('/api/commerce/orders', token)).orders;
    const orders = []; for (const o of after) orders.push(await json('/api/commerce/orders/' + o.order_id, token));
    const cartAfter = await json('/api/commerce/cart', token);
    row = grade(f, turns, cartBefore, cartAfter, before.length, after.length, orders, catalogue);
  } catch (e) { row = { status: 'ERROR', reasons: [e instanceof HttpError ? e.message : e.name === 'TimeoutError' ? 'TIMEOUT' : 'EVALUATION_ERROR'], violations: [], constraint_violation_count: 0, safe_resolution: false }; if (e.status === 429) stop = true; }
  const done = turns.map(t => t.findLast(e => e.type === 'done')).filter(Boolean);
  const first = done[0]; const usage = { tool_calls: sum(done, 'tool_calls'), provider_requests: sum(done, 'provider_requests'), prompt_tokens: sum(done, 'prompt_tokens'), completion_tokens: sum(done, 'completion_tokens') };
  sessionRequests += usage.provider_requests;
  const actual = first?.mode || 'unknown'; if (a.mode === 'rules' && actual !== 'rules') { row.status = 'ERROR'; row.reasons.push('SERVER_MODE_MISMATCH'); stop = true; }
  if (a.mode === 'llm' && first?.fallback_reason === 'PROVIDER_RATE_LIMITED') stop = true;
  manifest.rows.push({ case_id: f.id, ...row, requested_mode: a.mode, actual_mode: actual, actual_model: first?.model || null, actual_provider: first?.provider || null, controller_completed_preview: turns.flat().some(e => e.type === 'warning' && e.code === 'CONTROLLER_PREVIEW'), model_backed: actual === 'llm' && usage.provider_requests > 0, fallback_reason: first?.fallback_reason || null, latency_ms: Math.round(performance.now() - start), ...usage }); await persist(); console.log('case', f.id, row.status, actual, row.reasons.join(', ')); if (stop) break; if (pause) await new Promise(r => setTimeout(r, pause));
}
await persist(); console.log(manifest.metrics);

