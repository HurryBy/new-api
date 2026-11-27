import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { assertLocalUrl } from '../relay-bench/client.mjs';
import { requestSpec, protocols, streamText, streamUsage, terminalEvent } from '../relay-bench/protocols.mjs';

const directory = fileURLToPath(new URL('.', import.meta.url));
const hostPort = Number(process.env.RELAY_CROSS_HOST_PORT ?? 18125);
const relayPort = Number(process.env.RELAY_CROSS_RELAY_PORT ?? 18131);
const port = 18103;
const capture = [];
const model = 'gpt-4o-mini';
const collectFailures = process.env.RELAY_CROSS_COLLECT_FAILURES === '1';
const features = process.env.RELAY_CROSS_FEATURES === '1';
const pairFilter = process.env.RELAY_CROSS_PAIR_FILTER?.split(',');
const featureFilter = process.env.RELAY_CROSS_FEATURE_FILTER?.split(',');
const report = { passed: false, command: 'node tools/relay-fixture/parity-cross.mjs', cases: [], limitations: ['The original Go host remains the authorization, routing and billing authority.', 'Cross protocol requests are tested against local mock completions and cannot validate real provider execution semantics.'] };
const server = http.createServer(async (req, res) => {
  const chunks = []; for await (const chunk of req) chunks.push(chunk);
  const body = Buffer.concat(chunks); capture.push({ path: req.url, body: JSON.parse(body) });
  const upstream = http.request(new URL(req.url, 'http://127.0.0.1:18100'), { method: req.method, headers: req.headers }, (reply) => { res.writeHead(reply.statusCode, reply.headers); reply.pipe(res); });
  upstream.on('error', (error) => { if (!res.headersSent) res.writeHead(502); res.end(error.message); });
  res.on('close', () => upstream.destroy()); upstream.end(body);
});
await new Promise((resolve) => server.listen({ host: '127.0.0.1', port, backlog: 10000 }, resolve));
function fetchLocal(base, path, { method = 'GET', body, key } = {}) {
  const target = assertLocalUrl(new URL(path, base).href); const data = body === undefined ? undefined : JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const req = http.request(target, { method, headers: { ...(data ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) } : {}), ...(key ? { authorization: `Bearer ${key}`, 'x-api-key': key, 'x-goog-api-key': key, 'anthropic-version': '2023-06-01' } : {}) } }, (res) => {
      let text = ''; res.setEncoding('utf8'); res.on('data', (chunk) => { text += chunk; }); res.on('end', () => { let json; try { json = JSON.parse(text); } catch { json = text; } resolve({ status: res.statusCode, headers: res.headers, json, text }); }); res.on('error', reject);
    }); req.setTimeout(30000, () => req.destroy(new Error('Local cross protocol timeout'))); req.on('error', reject); req.end(data);
  });
}
async function api(f, path, method = 'GET', body) { const r = await fetchLocal(f.base, path, { method, body, key: f.dashboard }); assert.equal(r.status, 200); assert.equal(r.json.success, true, JSON.stringify(r.json)); return r.json.data; }
const inputPaths = { chat: '/v1/chat/completions', responses: '/v1/responses', claude: '/v1/messages', gemini: '/v1beta/models/{model}:generateContent' };
const upstreamPaths = { chat: '/v1/chat/completions', responses: '/v1/responses', claude: '/v1/messages', gemini: '/v1beta/models/{model}:generateContent' };
const converterIDs = { chat: { responses: 'openai_chat_completions_to_openai_responses', claude: 'openai_chat_completions_to_anthropic_messages', gemini: 'openai_chat_completions_to_gemini_generate_content' }, responses: { chat: 'openai_responses_to_openai_chat_completions', claude: 'openai_responses_to_claude_messages', gemini: 'openai_responses_to_gemini_generate_content' }, claude: { chat: 'anthropic_messages_to_openai_chat_completions', responses: 'claude_messages_to_openai_responses' }, gemini: { chat: 'gemini_generate_content_to_openai_chat_completions', responses: 'gemini_generate_content_to_openai_responses' } };
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a2WQAAAAASUVORK5CYII=';
function addFeature(spec, protocol, feature) {
  const body = spec.body;
  if (feature === 'tools') {
    const schema = { type: 'object', properties: { city: { type: 'string' } }, required: ['city'] };
    if (protocol === 'chat') { body.tools = [{ type: 'function', function: { name: 'weather', description: 'Read weather', parameters: schema } }]; body.tool_choice = 'auto'; body.parallel_tool_calls = false; }
    else if (protocol === 'responses') { body.tools = [{ type: 'function', name: 'weather', description: 'Read weather', parameters: schema }]; body.tool_choice = 'auto'; body.parallel_tool_calls = false; }
    else if (protocol === 'claude') { body.tools = [{ name: 'weather', description: 'Read weather', input_schema: schema }]; body.tool_choice = { type: 'auto', disable_parallel_tool_use: true }; }
    else { body.tools = [{ functionDeclarations: [{ name: 'weather', description: 'Read weather', parameters: { type: 'OBJECT', properties: { city: { type: 'STRING' } }, required: ['city'] } }] }]; body.toolConfig = { functionCallingConfig: { mode: 'AUTO' } }; }
  } else {
    const content = feature === 'image' ? protocol === 'chat' ? { type: 'image_url', image_url: { url: `data:image/png;base64,${png}`, detail: 'high' } } : protocol === 'responses' ? { type: 'input_image', image_url: `data:image/png;base64,${png}`, detail: 'high' } : protocol === 'claude' ? { type: 'image', source: { type: 'base64', media_type: 'image/png', data: png } } : { inlineData: { mimeType: 'image/png', data: png } }
      : feature === 'pdf' ? protocol === 'chat' ? { type: 'file', file: { filename: 'local.pdf', file_data: 'data:application/pdf;base64,JVBERi0xLjQ=' } } : protocol === 'responses' ? { type: 'input_file', file_data: 'data:application/pdf;base64,JVBERi0xLjQ=', filename: 'local.pdf' } : protocol === 'claude' ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: 'JVBERi0xLjQ=' } } : { inlineData: { mimeType: 'application/pdf', data: 'JVBERi0xLjQ=' } }
      : protocol === 'chat' ? { type: 'input_audio', input_audio: { data: 'UklGRgAAAAA=', format: 'wav' } } : protocol === 'gemini' ? { inlineData: { mimeType: 'audio/wav', data: 'UklGRgAAAAA=' } } : undefined;
    if (!content) return false;
    if (protocol === 'chat') body.messages[0].content = [{ type: 'text', text: 'Describe local media' }, content];
    else if (protocol === 'responses') body.input = [{ role: 'user', content: [{ type: 'input_text', text: 'Describe local media' }, content] }];
    else if (protocol === 'claude') body.messages[0].content = [{ type: 'text', text: 'Describe local media' }, content];
    else body.contents[0].parts = [{ text: 'Describe local media' }, content];
  }
  return true;
}
async function fixture(port, relayPort) {
  const manifest = JSON.parse(await fs.readFile(`${directory}run-${port}.local.json`, 'utf8')); const f = { manifest, base: `http://127.0.0.1:${port}`, relay: `http://127.0.0.1:${relayPort}`, channels: {} };
  const login = await fetchLocal(f.base, '/api/user/login', { method: 'POST', body: { username: 'relaybench', password: 'Local-only-relay-fixture-2026!' } }); assert.equal(login.json.success, true); f.dashboard = login.json.data.access_token;
  f.name = `cross-${Date.now()}`; await api(f, '/api/token/', 'POST', { name: f.name, expired_time: -1, remain_quota: 1000000, unlimited_quota: false, group: 'default', allow_ips: '127.0.0.1' }); f.token = (await api(f, '/api/token/?page_size=100')).items.find((token) => token.name === f.name); f.key = (await api(f, `/api/token/${f.token.id}/key`, 'POST', {})).key;
  const responsesIDs = []; const chatIDs = [];
  for (const from of protocols) for (const to of protocols) {
    if (from === to && !features) continue;
    const type = to === 'claude' ? 14 : to === 'gemini' ? 24 : from === 'gemini' && to === 'responses' ? 58 : 1;
    const channel = { name: `${f.name}-${from}-${to}`, type, key: 'local-cross-upstream', status: 1, models: model, group: 'default', weight: 1, priority: -100, auto_ban: 0, base_url: 'http://127.0.0.1:18103' };
    if (type === 58) channel.settings = JSON.stringify({ advanced_custom: { advanced_routes: [{ incoming_path: inputPaths[from], upstream_path: upstreamPaths[to], converter: converterIDs[from][to] }, { incoming_path: inputPaths[from].replace(':generateContent', ':streamGenerateContent'), upstream_path: upstreamPaths[to], converter: converterIDs[from][to] }] } });
    await api(f, '/api/channel/', 'POST', { mode: 'single', channel });
    const list = await api(f, '/api/channel/?page_size=100'); const id = list.items.find((item) => item.name === channel.name).id; f.channels[`${from}-${to}`] = { id, channel };
    if (to === 'responses' && from !== 'gemini') responsesIDs.push(id);
    if (from === 'responses' && to === 'chat') chatIDs.push(id);
  }
  await api(f, '/api/option/', 'PUT', { key: 'global.chat_completions_to_responses_policy', value: JSON.stringify({ enabled: true, all_channels: false, channel_types: [], channel_ids: responsesIDs, model_patterns: ['.*'] }) });
  await api(f, '/api/option/', 'PUT', { key: 'global.responses_to_chat_completions_policy', value: JSON.stringify({ enabled: true, all_channels: false, channel_types: [], channel_ids: chatIDs, model_patterns: [] }) });
  await api(f, '/api/channel/fix', 'POST', {}); return f;
}
function normalize(value) {
  if (Array.isArray(value)) return value.map(normalize);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).filter(([key]) => !['created', 'created_at', 'request_id'].includes(key)).map(([key, child]) => [key, normalize(child)]));
  return typeof value === 'string' ? value.replace(/chatcmpl-[A-Za-z0-9]+/g, 'chatcmpl-GENERATED').replace(/[0-9a-f]{32}/g, '<uuid>').replace(/bench_\d+/g, 'bench_FIXED').replace(/\(request id: [^)]+\)/g, '(request id: DYNAMIC)') : value;
}
function outputContract(protocol, result) {
  if (typeof result.json === 'object') {
    const b = result.json;
    const text = protocol === 'chat' ? b.choices?.map((choice) => choice.message?.content ?? '').join('') : protocol === 'responses' ? b.output?.flatMap((item) => item.content ?? []).map((part) => part.text ?? '').join('') : protocol === 'claude' ? b.content?.map((part) => part.text ?? '').join('') : b.candidates?.flatMap((item) => item.content?.parts ?? []).map((part) => part.text ?? '').join('');
    return { text, payload: normalize(b) };
  }
  const frames = []; let text = ''; let usage; let terminal = false;
  for (const frame of result.text.split(/\r?\n\r?\n/)) {
    const data = frame.split(/\r?\n/).filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trimStart()).join('\n'); if (!data) continue;
    if (data === '[DONE]') { terminal ||= terminalEvent(protocol, null, data); frames.push('[DONE]'); continue; }
    const json = JSON.parse(data); frames.push(normalize(json)); text += streamText(protocol, json); usage = streamUsage(protocol, json) ?? usage; terminal ||= terminalEvent(protocol, json, data);
  }
  return { text, usage, terminal, frames };
}
async function charge(f, before, status) {
  for (let index = 0; index < 100; index++) {
    const token = await api(f, `/api/token/${f.token.id}`);
    if (status !== 200 && token.used_quota === before.used_quota && token.remain_quota === before.remain_quota) return { quota: 0 };
    const logs = await api(f, `/api/log/?type=2&token_name=${encodeURIComponent(f.name)}&page_size=100`); const latest = logs.items[0];
    if (latest && token.used_quota > before.used_quota && latest.quota === token.used_quota - before.used_quota) {
      assert.equal(before.remain_quota - token.remain_quota, latest.quota); const other = JSON.parse(latest.other || '{}'); return { quota: latest.quota, prompt: latest.prompt_tokens, completion: latest.completion_tokens, usagePath: other.admin_info?.usage_billing_path, billingSource: other.billing_source, model: latest.model_name };
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.fail('Cross protocol quota/log did not settle');
}
let go; let native;
try {
  go = await fixture(18120, 18120); native = await fixture(hostPort, relayPort);
  for (const from of protocols) for (const to of protocols) {
    if (from === to && !features) continue;
    if (pairFilter && !pairFilter.includes(`${from}-${to}`)) continue;
    for (const feature of features ? ['tools', 'image', 'pdf', 'audio'] : ['text']) {
    if (featureFilter && !featureFilter.includes(feature)) continue;
    if (feature === 'audio' && !['chat', 'gemini'].includes(from)) continue;
    for (const stream of [false, true]) {
      try {
      const results = [];
      for (const f of [go, native]) {
        const before = await api(f, `/api/token/${f.token.id}`); const spec = requestSpec(from, model, 64, stream); const n = capture.length;
        if (feature !== 'text') assert.equal(addFeature(spec, from, feature), true);
        const r = await fetchLocal(f.relay, spec.path, { method: 'POST', body: spec.body, key: `${f.key}-${f.channels[`${from}-${to}`].id}` });
        assert.equal(r.status, 200, `${from}->${to} ${JSON.stringify(r.json)}`); assert.equal(capture.length, n + 1);
        if (f === native) assert.equal(r.headers['x-newapi-native-route'], 'rust', `${from}->${to} native route`);
        const upstream = capture.at(-1); assert.ok(upstream.path.startsWith(to === 'gemini' ? '/v1beta/models/' : upstreamPaths[to]), `Requested ${to} upstream path observed ${upstream.path}`);
        results.push({ output: outputContract(from, r), upstream: normalize(upstream), charge: await charge(f, before, r.status) });
      }
      assert.deepEqual(results[0], results[1], `${from}->${to} ${feature} ${stream ? 'stream' : 'JSON'} parity`);
      report.cases.push({ from, to, feature, stream, passed: true, charge: results[0].charge });
      } catch (error) {
        if (!collectFailures) throw error;
        report.cases.push({ from, to, feature, stream, passed: false, failure: error.stack });
      }
    }
    }
  }
  report.passed = report.cases.every((entry) => entry.passed);
  if (!report.passed) process.exitCode = 1;
} catch (error) { report.failure = error.stack; process.exitCode = 1; }
finally { server.closeAllConnections(); await new Promise((resolve) => server.close(resolve)); const output = features ? 'parity-cross-features.local.json' : 'parity-cross.local.json'; await fs.writeFile(`${directory}${output}`, `${JSON.stringify(report, null, 2)}\n`); console.log(JSON.stringify({ passed: report.passed, cases: report.cases.length, failure: report.failure, output: `${directory}${output}` })); }
