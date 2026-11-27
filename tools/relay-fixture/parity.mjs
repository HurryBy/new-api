import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { conversation, assertLocalUrl } from '../relay-bench/client.mjs';
import { requestSpec, models, protocols, marker } from '../relay-bench/protocols.mjs';

const fixtureDirectory = fileURLToPath(new URL('.', import.meta.url));
const originalPort = Number(process.env.RELAY_PARITY_ORIGINAL_PORT ?? 18120);
const hostPort = Number(process.env.RELAY_PARITY_HOST_PORT ?? 18121);
const relayPort = Number(process.env.RELAY_PARITY_RELAY_PORT ?? hostPort);
const outputName = process.env.RELAY_PARITY_OUTPUT ?? 'parity.local.json';
assert.ok(/^[-a-zA-Z0-9]+\.local\.json$/.test(outputName), 'Parity output is an ignored fixture-local JSON filename');
const tokenCount = 64;
const expectedText = Array.from({ length: tokenCount }, (_, index) => marker(index + 1)).join('');
const capturePort = 18101;
const report = { original: {}, rustTransport: {}, cases: [], limitations: [
  'These end-to-end cases compare the four requested native protocols; they do not prove every provider or protocol conversion is equivalent.',
  relayPort === hostPort ? 'The existing Go authentication, routing, conversion, token estimation, billing, retries and response handlers remain active.' : 'The native Rust relay uses the Go host for authentication, routing, token estimation and billing; unsupported provider transformations fall back to Go.',
  'The fixture exercises SQLite without changing database code; a MySQL/PostgreSQL compatibility matrix was not required for fixture-only additions.',
  'Pinned test channels deliberately use single-attempt routing; multi-channel retry is covered by the unchanged Go host and existing tests, not this fixture.',
] };
report.validationCommand = `RELAY_PARITY_HOST_PORT=${hostPort} RELAY_PARITY_RELAY_PORT=${relayPort} RELAY_PARITY_OUTPUT=${outputName} node tools/relay-fixture/parity.mjs`;
const captured = [];
let upstreamMode = 'normal';
const captureServer = http.createServer(async (request, response) => {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const body = Buffer.concat(chunks);
  captured.push({ method: request.method, path: request.url, headers: request.headers, body: JSON.parse(body.toString('utf8')) });
  if (upstreamMode === 'error') {
    response.writeHead(429, { 'Content-Type': 'application/json', 'Retry-After': '1', 'x-request-id': 'local-upstream-error' });
    response.end(JSON.stringify({ error: { type: 'rate_limit_error', message: 'Local deterministic upstream rejection' } }));
    return;
  }
  const forward = http.request(new URL(request.url, 'http://127.0.0.1:18100'), { method: request.method, headers: request.headers }, (upstream) => {
    response.writeHead(upstream.statusCode, upstream.headers);
    upstream.pipe(response);
    response.on('close', () => upstream.destroy());
  });
  forward.on('error', (error) => { if (!response.headersSent) response.writeHead(502); response.end(error.message); });
  forward.end(body);
});
await new Promise((resolve) => captureServer.listen({ host: '127.0.0.1', port: capturePort, backlog: 10000 }, resolve));

function jsonRequest(base, path, { method = 'GET', body, headers = {} } = {}) {
  const target = assertLocalUrl(new URL(path, base).href);
  const encoded = body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const request = http.request(target, { method, headers: { ...headers, ...(encoded === undefined ? {} : { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(encoded) }) } }, (response) => {
      let text = '';
      response.setEncoding('utf8');
      response.on('data', (chunk) => { text += chunk; });
      response.on('end', () => {
        let data;
        try { data = JSON.parse(text); } catch { data = text; }
        resolve({ status: response.statusCode, headers: response.headers, data });
      });
      response.on('error', reject);
    });
    request.setTimeout(30000, () => request.destroy(new Error('Local parity request timeout')));
    request.on('error', reject);
    request.end(encoded);
  });
}

async function management(fixture, path, options = {}) {
  const reply = await jsonRequest(fixture.base, path, { ...options, headers: { Authorization: `Bearer ${fixture.dashboardToken}`, ...options.headers } });
  assert.equal(reply.status, 200, `Management ${path} HTTP status`);
  assert.equal(reply.data.success, true, `Management ${path} failed: ${JSON.stringify(reply.data)}`);
  return reply.data.data;
}

async function createToken(fixture, name, overrides = {}) {
  await management(fixture, '/api/token/', { method: 'POST', body: { name, expired_time: -1, remain_quota: 1000000, unlimited_quota: false, group: 'default', allow_ips: '127.0.0.1', ...overrides } });
  const list = await management(fixture, '/api/token/?page_size=100');
  const token = list.items.find((item) => item.name === name);
  assert.ok(token, `Created token ${name}`);
  const key = await management(fixture, `/api/token/${token.id}/key`, { method: 'POST', body: {} });
  return { id: token.id, name, key: key.key };
}

async function prepareFixture(port, label, relayTargetPort = port) {
  const manifest = JSON.parse(await fs.readFile(`${fixtureDirectory}run-${port}.local.json`, 'utf8'));
  const fixture = { base: `http://127.0.0.1:${port}`, relayBase: `http://127.0.0.1:${relayTargetPort}`, port, manifest, channels: {} };
  const login = await jsonRequest(fixture.base, '/api/user/login', { method: 'POST', body: { username: 'relaybench', password: 'Local-only-relay-fixture-2026!' } });
  assert.equal(login.data.success, true);
  fixture.dashboardToken = login.data.data.access_token;
  const runName = `parity-${Date.now()}`;
  fixture.token = await createToken(fixture, runName);
  for (const [protocol, type] of [['chat', 1], ['claude', 14], ['gemini', 24]]) {
    const name = `${runName}-${protocol}`;
    await management(fixture, '/api/channel/', { method: 'POST', body: { mode: 'single', channel: { type, name, key: 'local-parity-upstream', status: 1, base_url: `http://127.0.0.1:${capturePort}`, models: models[protocol], group: 'default', weight: 1, priority: -100, auto_ban: 0 } } });
    const list = await management(fixture, '/api/channel/?page_size=100');
    fixture.channels[protocol] = list.items.find((channel) => channel.name === name).id;
  }
  fixture.channels.responses = fixture.channels.chat;
  // Creation persists the channel; this existing management endpoint refreshes
  // the channel cache immediately so pinned relay requests need no timer wait.
  await management(fixture, '/api/channel/fix', { method: 'POST', body: {} });
  report[label] = { port, relayPort: relayTargetPort, gatewayPid: manifest.pid, source: manifest.baseline_source_commit, trustQuotaUsd: manifest.quota_trust_usd, fixtureTokenName: fixture.token.name };
  return fixture;
}

function relayHeaders(key) {
  return { Authorization: `Bearer ${key}`, 'x-api-key': key, 'anthropic-version': '2023-06-01', 'x-goog-api-key': key };
}

function normalizePayload(value) {
  if (Array.isArray(value)) return value.map(normalizePayload);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).filter(([key]) => !['id', 'created', 'created_at', 'request_id'].includes(key)).map(([key, child]) => [key, normalizePayload(child)]));
  if (typeof value === 'string') return value.replace(/\(request id: [^)]+\)/g, '(request id: DYNAMIC)').replace(/\[request_id: [^\]]+\]/g, '[request_id: DYNAMIC]');
  return value;
}

function billingContract(log) {
  const other = JSON.parse(log.other || '{}');
  return { quota: log.quota, promptTokens: log.prompt_tokens, completionTokens: log.completion_tokens, model: log.model_name, stream: log.is_stream, group: log.group, source: other.billing_source, usageBillingPath: other.admin_info?.usage_billing_path, streamStatus: other.stream_status, cacheTokens: other.cache_tokens, cacheCreationTokens: other.cache_creation_tokens };
}

async function accounting(fixture, before, expectedNewLogs) {
  for (let attempt = 0; attempt < 100; attempt++) {
    const logs = await management(fixture, `/api/log/?type=2&token_name=${encodeURIComponent(fixture.token.name)}&page_size=100`);
    const token = await management(fixture, `/api/token/${fixture.token.id}`);
    if (logs.total === expectedNewLogs && token.used_quota > before.used_quota) {
      const last = logs.items[0];
      assert.equal(before.remain_quota - token.remain_quota, last.quota, 'Token reservation settled to exactly consume-log charge');
      assert.equal(token.used_quota - before.used_quota, last.quota, 'Used-quota increment matches consume-log charge');
      assert.equal(last.prompt_tokens, 16);
      assert.equal(last.completion_tokens, tokenCount);
      return { contract: billingContract(last), tokenQuotaDelta: before.remain_quota - token.remain_quota };
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error('Consume log or token accounting did not settle');
}

let original;
let bridged;
try {
  original = await prepareFixture(originalPort, 'original');
  bridged = await prepareFixture(hostPort, 'rustTransport', relayPort);
  const expectedLogs = new Map([[original, 0], [bridged, 0]]);
  for (const protocol of protocols) {
    for (const stream of [true, false]) {
      const results = [];
      const charges = [];
      for (const fixture of [original, bridged]) {
        const key = `${fixture.token.key}-${fixture.channels[protocol]}`;
        const before = await management(fixture, `/api/token/${fixture.token.id}`);
        if (stream) {
          const result = await conversation({ baseUrl: fixture.relayBase, apiKey: key, protocol, tokenCount });
          assert.equal(result.complete, true, result.error);
          if (fixture.relayBase !== fixture.base) assert.equal(result.nativeRoute, 'rust', 'Requested basic protocol executed by native Rust rather than fallback');
          results.push({ status: result.status, complete: result.complete, observedTokens: result.observedTokens, usage: result.usageOutputTokens, terminal: result.terminal, orderValid: result.orderValid });
        } else {
          const spec = requestSpec(protocol, models[protocol], tokenCount, false);
          const result = await jsonRequest(fixture.relayBase, spec.path, { method: 'POST', body: spec.body, headers: relayHeaders(key) });
          assert.equal(result.status, 200, JSON.stringify(result.data));
          if (fixture.relayBase !== fixture.base) assert.equal(result.headers['x-newapi-native-route'], 'rust', 'Requested basic protocol executed by native Rust rather than fallback');
          const text = protocol === 'chat' ? result.data.choices[0].message.content : protocol === 'responses' ? result.data.output[0].content[0].text : protocol === 'claude' ? result.data.content[0].text : result.data.candidates[0].content.parts[0].text;
          assert.equal(text, expectedText);
          results.push({ status: result.status, payload: normalizePayload(result.data) });
        }
        expectedLogs.set(fixture, expectedLogs.get(fixture) + 1);
        charges.push(await accounting(fixture, before, expectedLogs.get(fixture)));
      }
      assert.deepEqual(results[0], results[1], `${protocol} ${stream ? 'SSE' : 'JSON'} response parity`);
      assert.deepEqual(charges[0], charges[1], `${protocol} charge/usage/log parity`);
      report.cases.push({ name: `${protocol}-${stream ? 'streaming' : 'nonstreaming'}`, passed: true, accounting: charges[0] });
    }
  }

  for (const protocol of protocols) {
    for (const variant of ['explicit-zero', 'absent-optional', 'oversized-max-tokens', 'malformed-json', 'invalid-auth']) {
      const results = [];
      const forwarded = [];
      for (const fixture of [original, bridged]) {
        const spec = requestSpec(protocol, models[protocol], tokenCount, false);
        if (variant === 'explicit-zero') {
          if (protocol === 'gemini') { spec.body.generationConfig.temperature = 0; spec.body.generationConfig.topP = 0; }
          else { spec.body.temperature = 0; spec.body.top_p = 0; if (protocol === 'responses') spec.body.store = false; }
        }
        if (variant === 'oversized-max-tokens') {
          if (protocol === 'gemini') spec.body.generationConfig.maxOutputTokens = 2147483648;
          else if (protocol === 'responses') spec.body.max_output_tokens = 2147483648;
          else spec.body.max_tokens = 2147483648;
        }
        const captureBefore = captured.length;
        const key = variant === 'invalid-auth' ? 'sk-local-invalid' : `${fixture.token.key}-${fixture.channels[protocol]}`;
        const result = await jsonRequest(fixture.relayBase, spec.path, { method: 'POST', body: variant === 'malformed-json' ? '{invalid' : spec.body, headers: relayHeaders(key) });
        results.push({ status: result.status, payload: normalizePayload(result.data) });
        if (variant === 'explicit-zero' || variant === 'absent-optional') {
          assert.equal(result.status, 200);
          const upstream = captured.at(-1).body;
          assert.equal(captured.length, captureBefore + 1);
          const options = protocol === 'gemini' ? upstream.generationConfig : upstream;
          if (variant === 'explicit-zero') {
            assert.equal(options.temperature, 0, 'Explicit temperature zero forwarded');
            assert.equal(options[protocol === 'gemini' ? 'topP' : 'top_p'], 0, 'Explicit top-p zero forwarded');
            if (protocol === 'responses') assert.equal(options.store, false, 'Explicit store=false forwarded');
          } else {
            assert.equal(Object.hasOwn(options, 'temperature'), false, 'Absent temperature stays absent');
          }
          forwarded.push(upstream);
        } else {
          assert.equal(captured.length, captureBefore, 'Rejected request never reaches upstream');
          assert.equal(result.status, variant === 'invalid-auth' ? 401 : 400);
        }
      }
      assert.deepEqual(results[0], results[1], `${protocol} ${variant} response parity`);
      if (forwarded.length) assert.deepEqual(forwarded[0], forwarded[1], `${protocol} ${variant} upstream request parity`);
      report.cases.push({ name: `${protocol}-${variant}`, passed: true });
    }
  }

  for (const variant of ['expired-token', 'exhausted-token', 'ip-denied-token', 'model-denied-token']) {
    const results = [];
    for (const fixture of [original, bridged]) {
      const overrides = variant === 'expired-token' ? { expired_time: 1 } : variant === 'exhausted-token' ? { remain_quota: 0 } : variant === 'ip-denied-token' ? { allow_ips: '192.0.2.1' } : { model_limits_enabled: true, model_limits: 'gemini-2.0-flash' };
      const token = await createToken(fixture, `${fixture.token.name}-${variant}`, overrides);
      const spec = requestSpec('chat', models.chat, tokenCount, false);
      const captureBefore = captured.length;
      // The existing administrator channel-pin shortcut intentionally bypasses
      // model limits. Exercise the ordinary token route for policy rejection.
      const result = await jsonRequest(fixture.relayBase, spec.path, { method: 'POST', body: spec.body, headers: relayHeaders(token.key) });
      assert.equal(captured.length, captureBefore, 'Disallowed token never reaches upstream');
      assert.ok([401, 403, 429].includes(result.status), `${variant} rejected`);
      results.push({ status: result.status, payload: normalizePayload(result.data) });
    }
    assert.deepEqual(results[0], results[1], `${variant} parity`);
    report.cases.push({ name: variant, passed: true });
  }

  upstreamMode = 'error';
  for (const protocol of protocols) {
    const results = [];
    for (const fixture of [original, bridged]) {
      const before = await management(fixture, `/api/token/${fixture.token.id}`);
      const spec = requestSpec(protocol, models[protocol], tokenCount, false);
      const result = await jsonRequest(fixture.relayBase, spec.path, { method: 'POST', body: spec.body, headers: relayHeaders(`${fixture.token.key}-${fixture.channels[protocol]}`) });
      assert.equal(result.status, 429);
      for (let attempt = 0; attempt < 100; attempt++) {
        const after = await management(fixture, `/api/token/${fixture.token.id}`);
        if (after.remain_quota === before.remain_quota && after.used_quota === before.used_quota) break;
        if (attempt === 99) assert.fail('Upstream failure did not refund token reservation');
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      results.push({ status: result.status, payload: normalizePayload(result.data) });
    }
    assert.deepEqual(results[0], results[1], `${protocol} upstream rejection parity`);
    report.cases.push({ name: `${protocol}-upstream-rejection-refund`, passed: true });
  }
  report.passed = true;
} catch (error) {
  report.passed = false;
  report.failure = error.stack;
  process.exitCode = 1;
} finally {
  captureServer.closeAllConnections();
  await new Promise((resolve) => captureServer.close(resolve));
  if (original && bridged) {
    for (const fixture of [original, bridged]) {
      const stderrFiles = (await fs.readdir(fixture.manifest.run_root)).filter((name) => /^stderr(?:-.*)?\.log$/.test(name));
      const stderr = (await Promise.all(stderrFiles.map((name) => fs.readFile(`${fixture.manifest.run_root}/${name}`, 'utf8')))).join('\n');
      const failures = stderr.split(/\r?\n/).filter((line) => /SQLITE_BUSY|error settling billing|failed to record log/.test(line));
      report[fixture === original ? 'original' : 'rustTransport'].databaseAccountingFailures = failures.length;
      if (failures.length) { report.passed = false; report.failure ??= 'Observed database accounting failure in fixture stderr'; process.exitCode = 1; }
    }
  }
  await fs.writeFile(`${fixtureDirectory}${outputName}`, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify({ parityPassed: report.passed, cases: report.cases.length, output: `${fixtureDirectory}${outputName}`, failure: report.failure }));
}
