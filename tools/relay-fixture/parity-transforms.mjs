import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { assertLocalUrl } from '../relay-bench/client.mjs';
import { models, requestSpec } from '../relay-bench/protocols.mjs';

const directory = fileURLToPath(new URL('.', import.meta.url));
const capturePort = 18102;
const captured = [];
const report = { passed: false, command: 'node tools/relay-fixture/parity-transforms.mjs', cases: [], scope: 'Model mapping, system prompt, Gemini JSON aliases and explicit fallback through the real original Go/native Rust ingress.', limitations: ['The billing/authentication policy host remains Go.', 'These deterministic local mock cases do not validate every provider, multimodal input or advanced protocol conversion.'] };
const server = http.createServer(async (request, response) => {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const body = Buffer.concat(chunks);
  captured.push({ path: request.url, headers: request.headers, body: JSON.parse(body) });
  const forward = http.request(new URL(request.url, 'http://127.0.0.1:18100'), { method: request.method, headers: request.headers }, (upstream) => { response.writeHead(upstream.statusCode, upstream.headers); upstream.pipe(response); });
  forward.on('error', (error) => { if (!response.headersSent) response.writeHead(502); response.end(error.message); });
  response.on('close', () => forward.destroy());
  forward.end(body);
});
await new Promise((resolve) => server.listen({ host: '127.0.0.1', port: capturePort, backlog: 10000 }, resolve));

function request(base, path, { method = 'GET', body, key } = {}) {
  const target = assertLocalUrl(new URL(path, base).href);
  const data = body === undefined ? undefined : JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const req = http.request(target, { method, headers: { ...(data ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) } : {}), ...(key ? { authorization: `Bearer ${key}`, 'x-api-key': key, 'x-goog-api-key': key, 'anthropic-version': '2023-06-01' } : {}) } }, (res) => {
      let text = '';
      res.setEncoding('utf8'); res.on('data', (chunk) => { text += chunk; });
      res.on('end', () => { let json; try { json = JSON.parse(text); } catch { json = text; } resolve({ status: res.statusCode, headers: res.headers, json }); });
      res.on('error', reject);
    });
    req.on('error', reject); req.setTimeout(30000, () => req.destroy(new Error('Local parity timeout'))); req.end(data);
  });
}
async function api(fixture, path, method = 'GET', body) {
  const res = await request(fixture.base, path, { method, body, key: fixture.dashboard });
  assert.equal(res.status, 200); assert.equal(res.json.success, true, JSON.stringify(res.json)); return res.json.data;
}
function normalize(value) {
  if (Array.isArray(value)) return value.map(normalize);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).filter(([key]) => !['id', 'created', 'created_at', 'request_id'].includes(key)).map(([key, child]) => [key, normalize(child)]));
  return typeof value === 'string' ? value.replace(/\(request id: [^)]+\)/g, '(request id: DYNAMIC)') : value;
}
async function fixture(port, relayPort) {
  const manifest = JSON.parse(await fs.readFile(`${directory}run-${port}.local.json`, 'utf8'));
  const item = { base: `http://127.0.0.1:${port}`, relay: `http://127.0.0.1:${relayPort}`, manifest, channel: {} };
  const login = await request(item.base, '/api/user/login', { method: 'POST', body: { username: 'relaybench', password: 'Local-only-relay-fixture-2026!' } });
  assert.equal(login.json.success, true); item.dashboard = login.json.data.access_token;
  item.tokenName = `transforms-${Date.now()}`;
  await api(item, '/api/token/', 'POST', { name: item.tokenName, expired_time: -1, remain_quota: 1000000, unlimited_quota: false, group: 'default', allow_ips: '127.0.0.1' });
  const tokens = await api(item, '/api/token/?page_size=100'); item.tokenId = tokens.items.find((token) => token.name === item.tokenName).id;
  item.key = (await api(item, `/api/token/${item.tokenId}/key`, 'POST', {})).key;
  for (const [protocol, type] of [['chat', 1], ['claude', 14], ['gemini', 24]]) {
    const name = `${item.tokenName}-${protocol}`;
    await api(item, '/api/channel/', 'POST', { mode: 'single', channel: { name, type, key: 'local-transform-upstream', models: models[protocol], group: 'default', base_url: `http://127.0.0.1:${capturePort}`, status: 1, weight: 1, priority: -100, auto_ban: 0 } });
    item.channel[protocol] = (await api(item, '/api/channel/?page_size=100')).items.find((channel) => channel.name === name).id;
  }
  item.channel.responses = item.channel.chat;
  await api(item, '/api/channel/fix', 'POST', {});
  return item;
}
async function configure(item, protocol, overrides) {
  const type = protocol === 'claude' ? 14 : protocol === 'gemini' ? 24 : 1;
  await api(item, '/api/channel/', 'PUT', { id: item.channel[protocol], name: `${item.tokenName}-${protocol === 'responses' ? 'chat' : protocol}`, type, models: models[protocol], group: 'default', base_url: `http://127.0.0.1:${capturePort}`, weight: 1, priority: -100, auto_ban: 0, setting: '{}', model_mapping: '{}', param_override: '{}', header_override: '{}', ...overrides });
}
function billing(log) {
  const other = JSON.parse(log.other || '{}');
  return { charge: log.quota, input: log.prompt_tokens, output: log.completion_tokens, model: log.model_name, source: other.billing_source, usagePath: other.admin_info?.usage_billing_path, systemOverwritten: other.is_system_prompt_overwritten ?? false };
}
async function settled(item, before, expectedStatus) {
  for (let attempt = 0; attempt < 100; attempt++) {
    const token = await api(item, `/api/token/${item.tokenId}`);
    if (expectedStatus !== 200) {
      if (token.used_quota === before.used_quota && token.remain_quota === before.remain_quota) return { delta: 0 };
    } else if (token.used_quota > before.used_quota) {
      const logs = await api(item, `/api/log/?type=2&token_name=${encodeURIComponent(item.tokenName)}&page_size=100`);
      const log = logs.items[0];
      if (!log || log.quota !== token.used_quota - before.used_quota) {
        await new Promise((resolve) => setTimeout(resolve, 20));
        continue;
      }
      assert.equal(before.remain_quota - token.remain_quota, log.quota); return { delta: log.quota, log: billing(log) };
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.fail('Transform accounting failed to settle');
}
const cases = [];
for (const protocol of ['chat', 'responses', 'claude', 'gemini']) {
  const model = models[protocol];
  for (const mapping of ['chain', 'self', 'terminal-self', 'cycle']) {
    const modelMap = mapping === 'chain' ? { [model]: 'local-mapped-intermediate', 'local-mapped-intermediate': `${model}-local-final` } : mapping === 'self' ? { [model]: model } : mapping === 'terminal-self' ? { [model]: `${model}-local-final`, [`${model}-local-final`]: `${model}-local-final` } : { [model]: 'local-mapped-intermediate', 'local-mapped-intermediate': model };
    cases.push({ name: `${protocol}-mapping-${mapping}`, protocol, route: 'rust', status: mapping === 'cycle' ? 500 : 200, overrides: { model_mapping: JSON.stringify(modelMap) } });
  }
}
for (const protocol of ['chat', 'claude', 'gemini']) {
  for (const style of ['absent', 'preserve-string', 'overwrite-string', 'overwrite-blocks']) {
    cases.push({ name: `${protocol}-system-${style}`, protocol, route: 'rust', status: 200, overrides: { setting: JSON.stringify({ system_prompt: 'Channel system instruction', system_prompt_override: style.startsWith('overwrite') }) }, mutate(body) {
      if (style === 'absent') return;
      const content = style === 'overwrite-blocks' ? [{ type: 'text', text: 'Existing system instruction' }] : 'Existing system instruction';
      if (protocol === 'chat') body.messages.unshift({ role: 'system', content });
      else if (protocol === 'claude') body.system = content;
      else body.systemInstruction = { parts: [{ text: 'Existing system instruction' }] };
    } });
  }
}
cases.push({ name: 'chat-mapped-o3-developer-system-role', protocol: 'chat', route: 'rust', status: 200, overrides: { model_mapping: JSON.stringify({ [models.chat]: 'o3' }), setting: JSON.stringify({ system_prompt: 'Developer role instruction', system_prompt_override: true }) }, mutate(body) { body.messages.unshift({ role: 'developer', content: 'Existing developer instruction' }); } });
cases.push({ name: 'gemini-snake-aliases-explicit-zero', protocol: 'gemini', route: 'rust', status: 200, overrides: {}, mutate(body) { body.generationConfig = { max_output_tokens: 64, top_p: 0, top_k: 0, temperature: 0 }; body.system_instruction = { parts: [{ text: 'Alias instruction' }] }; } });
cases.push({ name: 'chat-header-parameter-overrides-fallback', protocol: 'chat', route: 'go-fallback', status: 200, overrides: { header_override: JSON.stringify({ 'X-Local-Override': 'captured' }), param_override: JSON.stringify({ temperature: 0, top_p: 0 }) } });
cases.push({ name: 'chat-tools-conversion-fallback', protocol: 'chat', route: 'go-fallback', status: 200, overrides: {}, mutate(body) { body.tools = [{ type: 'function', function: { name: 'local_tool', parameters: { type: 'object', properties: {} } } }]; } });
cases.push({ name: 'chat-cross-provider-conversion-fallback', protocol: 'chat', route: 'go-fallback', status: 200, overrides: { type: 14 } });
let original;
let native;
try {
  original = await fixture(18120, 18120); native = await fixture(18123, 18130);
  report.processes = { original: original.manifest.pid, nativeHost: native.manifest.pid };
  for (const entry of cases) {
    const results = [];
    for (const item of [original, native]) {
      await configure(item, entry.protocol, entry.overrides);
      const spec = requestSpec(entry.protocol, models[entry.protocol], 64, false); entry.mutate?.(spec.body);
      const before = await api(item, `/api/token/${item.tokenId}`);
      const count = captured.length;
      const response = await request(item.relay, spec.path, { method: 'POST', body: spec.body, key: `${item.key}-${item.channel[entry.protocol]}` });
      assert.equal(response.status, entry.status, `${entry.name}: ${JSON.stringify(response.json)}`);
      if (entry.status === 200 && item === native) assert.equal(response.headers['x-newapi-native-route'], entry.route, `${entry.name} actual execution route`);
      assert.equal(captured.length, count + (entry.status === 200 ? 1 : 0), `${entry.name} upstream request count`);
      const upstream = entry.status === 200 ? captured.at(-1) : undefined;
      const accounting = await settled(item, before, entry.status);
      results.push({ status: response.status, response: normalize(response.json), upstream: upstream && { path: upstream.path, body: upstream.body, overrideHeader: upstream.headers['x-local-override'] ?? null }, accounting });
    }
    assert.deepEqual(results[0], results[1], `${entry.name} request/response/accounting parity`);
    report.cases.push({ name: entry.name, passed: true, route: entry.route, status: entry.status, accounting: results[0].accounting });
  }
  report.passed = true;
} catch (error) { report.failure = error.stack; process.exitCode = 1; }
finally {
  server.closeAllConnections(); await new Promise((resolve) => server.close(resolve));
  await fs.writeFile(`${directory}parity-transforms.local.json`, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify({ passed: report.passed, cases: report.cases.length, failure: report.failure, output: `${directory}parity-transforms.local.json` }));
}
