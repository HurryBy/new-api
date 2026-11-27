// Brings up both deployments from one bootstrapped database and prints the
// responses and consume-log rows of one request per protocol and mode.
import fs from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { startMock, startGo, startRust, stop, bootstrap, copyDatabase, newSecret } from './fixture.mjs';
import { requestSpec } from '../relay-bench/protocols.mjs';

const directory = path.resolve(process.argv[2] ?? `native-relay-smoke-${Date.now()}`);
await fs.mkdir(directory, { recursive: true });
const mock = await startMock({ directory, port: 19100, tps: 1000, ttftMs: 5, tokens: 8 });
const golden = path.join(directory, 'golden.db');
const seed = await startGo({ directory, name: 'golden', port: 19130, database: golden });
const fixture = await bootstrap(seed.baseUrl, { mockBaseUrl: mock.baseUrl });
await stop(seed);
await copyDatabase(golden, path.join(directory, 'go.db'));
await copyDatabase(golden, path.join(directory, 'rust.db'));
const secret = newSecret();
const reference = await startGo({ directory, name: 'go-reference', port: 19120, database: path.join(directory, 'go.db') });
const host = await startGo({ directory, name: 'go-host', port: 19121, database: path.join(directory, 'rust.db'), secret });
const rust = await startRust({ directory, port: 19122, goPort: 19121, database: path.join(directory, 'rust.db'), secret });
await fs.writeFile(path.join(directory, 'fixture.json'), JSON.stringify({ ...fixture, adminToken: undefined, apiKey: undefined }, null, 2));

const models = { chat: fixture.models.openai, responses: fixture.models.openai, claude: fixture.models.claude, gemini: fixture.models.gemini };
async function call(base, protocol, stream) {
  const spec = requestSpec(protocol, models[protocol], 8, stream);
  const response = await fetch(new URL(spec.path, base), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fixture.apiKey}`, 'x-api-key': fixture.apiKey, 'anthropic-version': '2023-06-01', 'x-goog-api-key': fixture.apiKey },
    body: JSON.stringify(spec.body),
  });
  return { status: response.status, headers: Object.fromEntries(response.headers), body: await response.text() };
}
const results = [];
for (const protocol of ['chat', 'responses', 'claude', 'gemini']) {
  for (const stream of [false, true]) {
    const go = await call(reference.baseUrl, protocol, stream);
    const native = await call(rust.baseUrl, protocol, stream);
    results.push({ protocol, stream, go, native });
    console.log(`${protocol} stream=${stream} go=${go.status} rust=${native.status} sameBodyLength=${go.body.length === native.body.length}`);
  }
}
await new Promise((resolve) => setTimeout(resolve, 1500));
const status = await fetch(`${rust.baseUrl}/__native/status`).then((response) => response.json());
console.log('rust status', JSON.stringify(status));
const rows = (file) => {
  const database = new DatabaseSync(file, { readOnly: true });
  try {
    return database.prepare('SELECT * FROM logs WHERE type = 2 ORDER BY id').all();
  } finally {
    database.close();
  }
};
await fs.writeFile(path.join(directory, 'smoke.json'), JSON.stringify({ results, status, goLogs: rows(path.join(directory, 'go.db')), rustLogs: rows(path.join(directory, 'rust.db')) }, null, 2));
console.log(`wrote ${path.join(directory, 'smoke.json')}`);
for (const processInfo of [rust, host, reference, mock]) await stop(processInfo);
