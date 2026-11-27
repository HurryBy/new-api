// Local fixture for the native relay: starts the mock upstream, a reference Go
// gateway, and a Go backend fronted by the Rust relay, all on loopback with
// copies of one bootstrapped SQLite database so both deployments start from
// identical state. Nothing here contacts a real model provider.
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const repositoryRoot = path.resolve(here, '../..');
export const goBinary = process.env.NATIVE_RELAY_GO_BIN ?? path.join(repositoryRoot, 'tools/relay-fixture/new-api-native.exe');
export const rustBinary = process.env.NATIVE_RELAY_RUST_BIN ?? path.join(repositoryRoot, 'rust-gateway/target/release/new-api-relay.exe');
export const adminUser = 'relaybench';
export const adminPassword = 'Local-only-relay-fixture-2026!';

const children = new Set();
process.on('exit', () => { for (const child of children) child.kill(); });

export function sqliteDsn(file) {
  return `${file}?_pragma=busy_timeout(30000)&_pragma=journal_mode(WAL)&_txlock=immediate`;
}

function spawnLogged(name, command, args, env, directory) {
  const out = fsSync.openSync(path.join(directory, `${name}.log`), 'a');
  // SQLite and Go write temporary files; keep them inside the run directory.
  const temporary = path.join(directory, 'tmp');
  fsSync.mkdirSync(temporary, { recursive: true });
  const child = spawn(command, args, { cwd: directory, env: { ...process.env, TMP: temporary, TEMP: temporary, SQLITE_TMPDIR: temporary, ...env }, stdio: ['ignore', out, out], windowsHide: true });
  children.add(child);
  child.on('exit', () => children.delete(child));
  return child;
}

export async function waitFor(url, timeoutMs = 60000, accept = (response) => response.ok) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (accept(response)) return response;
      lastError = `status ${response.status}`;
    } catch (error) {
      lastError = error.message;
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`Timed out waiting for ${url}: ${lastError}`);
}

export async function startMock({ directory, port = 18100, tps = 50, ttftMs = 100, tokens = 64 }) {
  const child = spawnLogged(`mock-${port}`, process.execPath, [path.join(repositoryRoot, 'tools/relay-bench/mock-upstream.mjs'), '--port', String(port), '--tps', String(tps), '--ttft-ms', String(ttftMs), '--tokens', String(tokens)], {}, directory);
  await waitFor(`http://127.0.0.1:${port}/__bench/health`);
  return { child, port, baseUrl: `http://127.0.0.1:${port}` };
}

export function goEnvironment({ port, database, secret, extra = {} }) {
  const sessionSecret = crypto.randomBytes(24).toString('hex');
  return {
    PORT: String(port),
    SQL_DSN: '',
    LOG_SQL_DSN: '',
    SQLITE_PATH: sqliteDsn(database),
    REDIS_CONN_STRING: '',
    SESSION_SECRET: sessionSecret,
    CRYPTO_SECRET: sessionSecret,
    GIN_MODE: 'release',
    NODE_NAME: 'native-relay-fixture',
    GLOBAL_API_RATE_LIMIT_ENABLE: 'false',
    GLOBAL_WEB_RATE_LIMIT_ENABLE: 'false',
    CRITICAL_RATE_LIMIT_ENABLE: 'false',
    SEARCH_RATE_LIMIT_ENABLE: 'false',
    UPDATE_TASK: 'false',
    TASK_PLUGIN_ENABLED: 'false',
    ...(secret ? { NEW_API_NATIVE_SECRET: secret } : {}),
    ...extra,
  };
}

export async function startGo({ directory, name, port, database, secret, extra }) {
  const env = goEnvironment({ port, database, secret, extra });
  const logDirectory = path.join(directory, `${name}-logs`);
  await fs.mkdir(logDirectory, { recursive: true });
  const child = spawnLogged(name, goBinary, ['--port', String(port), '--log-dir', logDirectory], env, directory);
  await waitFor(`http://127.0.0.1:${port}/api/status`);
  return { child, port, baseUrl: `http://127.0.0.1:${port}`, env };
}

export async function startRust({ directory, name = 'rust', port, goPort, database, secret, extra = {} }) {
  const env = {
    NEW_API_RELAY_LISTEN: `127.0.0.1:${port}`,
    NEW_API_GO_ORIGIN: `http://127.0.0.1:${goPort}`,
    NEW_API_NATIVE_SECRET: secret,
    SQL_DSN: '',
    LOG_SQL_DSN: '',
    SQLITE_PATH: sqliteDsn(database),
    ...extra,
  };
  const child = spawnLogged(name, rustBinary, [], env, directory);
  await waitFor(`http://127.0.0.1:${port}/__native/status`, 60000, (response) => response.ok);
  // Wait for the first configuration snapshot so the native path is live.
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    const status = await fetch(`http://127.0.0.1:${port}/__native/status`).then((response) => response.json());
    if (status.snapshot) return { child, port, baseUrl: `http://127.0.0.1:${port}`, env };
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error('Rust relay never received a configuration snapshot');
}

export async function stop(processInfo) {
  if (!processInfo?.child || processInfo.child.exitCode !== null) return;
  await new Promise((resolve) => {
    processInfo.child.once('exit', resolve);
    processInfo.child.kill();
  });
}

export async function api(base, pathName, { method = 'GET', body, token } = {}) {
  const response = await fetch(new URL(pathName, base), {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json();
  if (!data.success) throw new Error(`${method} ${pathName} failed: ${JSON.stringify(data)}`);
  return data.data;
}

/// Creates the administrator, the three native-capable channels pointing at
/// the mock, and the benchmark token; returns their identifiers.
export async function bootstrap(base, { mockBaseUrl, userQuota = 1_000_000_000, tokenQuota = 1_000_000_000, models = { openai: 'gpt-4o-mini', claude: 'claude-sonnet-4-20250514', gemini: 'gemini-2.0-flash' } }) {
  const setup = await fetch(new URL('/api/setup', base)).then((response) => response.json());
  if (!setup.data?.status) {
    await api(base, '/api/setup', { method: 'POST', body: { username: adminUser, password: adminPassword, confirmPassword: adminPassword, SelfUseModeEnabled: false, DemoSiteEnabled: false } });
  }
  const login = await api(base, '/api/user/login', { method: 'POST', body: { username: adminUser, password: adminPassword } });
  const token = login.access_token;
  const self = await api(base, '/api/user/self', { token });
  await api(base, '/api/user/', { method: 'PUT', token, body: { id: self.id, username: self.username, display_name: self.display_name ?? self.username, quota: userQuota, group: self.group ?? 'default' } });
  const channels = {};
  for (const [kind, type] of [['openai', 1], ['claude', 14], ['gemini', 24]]) {
    const name = `fixture-${kind}`;
    await api(base, '/api/channel/', { method: 'POST', token, body: { mode: 'single', channel: { type, name, key: `mock-${kind}-key`, status: 1, base_url: mockBaseUrl, models: models[kind], group: 'default', priority: 0, weight: 1, auto_ban: 1 } } });
    const list = await api(base, '/api/channel/?page=1&page_size=100', { token });
    channels[kind] = list.items.find((item) => item.name === name).id;
  }
  await api(base, '/api/channel/fix', { method: 'POST', token, body: {} });
  await api(base, '/api/token/', { method: 'POST', token, body: { name: 'fixture-token', expired_time: -1, remain_quota: tokenQuota, unlimited_quota: false, group: '', model_limits_enabled: false, allow_ips: '' } });
  const tokens = await api(base, '/api/token/?page=1&page_size=100', { token });
  const created = tokens.items.find((item) => item.name === 'fixture-token');
  const key = await api(base, `/api/token/${created.id}/key`, { method: 'POST', token, body: {} });
  return { adminToken: token, userId: self.id, channels, tokenId: created.id, apiKey: key.key, models };
}

export async function copyDatabase(source, target) {
  for (const suffix of ['', '-wal', '-shm']) {
    if (fsSync.existsSync(source + suffix)) await fs.copyFile(source + suffix, target + suffix);
  }
}

export function newSecret() {
  return crypto.randomBytes(32).toString('hex');
}
