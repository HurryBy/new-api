import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const output = path.join(root, '.local-tests/rust-engine');
fs.mkdirSync(output, { recursive: true });
const secret = randomBytes(48).toString('hex');
const executable = path.join(root, 'rust-gateway/target/release/new-api-rust-gateway.exe');
const stdout = fs.openSync(path.join(output, 'stdout.log'), 'w');
const stderr = fs.openSync(path.join(output, 'stderr.log'), 'w');
const child = spawn(executable, [], {
  cwd: root,
  env: { ...process.env, NEW_API_RUST_RELAY_SECRET: secret, NEW_API_RUST_RELAY_ALLOW_PLAINTEXT_LOOPBACK: '1', NEW_API_RUST_RELAY_BIND: '127.0.0.1:18110', RELAY_MAX_IDLE_CONNS_PER_HOST: '1200', RELAY_IDLE_CONN_TIMEOUT: '90' },
  windowsHide: true, detached: true, stdio: ['ignore', stdout, stderr],
});
child.unref();
fs.closeSync(stdout);
fs.closeSync(stderr);
fs.writeFileSync(path.join(output, 'run.local.json'), JSON.stringify({ pid: child.pid, secret, url: 'http://127.0.0.1:18110', executable }, null, 2));
console.log(`Local benchmark Rust relay started, PID ${child.pid}`);
