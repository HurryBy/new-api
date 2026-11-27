import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const output = path.join(root, '.local-tests/native-rust');
fs.mkdirSync(output, { recursive: true });
const host = JSON.parse(fs.readFileSync(path.join(root, '.local-tests/native-host.local.json'), 'utf8'));
const executable = path.join(root, 'rust-gateway/target/release/native.exe');
const stdout = fs.openSync(path.join(output, 'stdout.log'), 'w');
const stderr = fs.openSync(path.join(output, 'stderr.log'), 'w');
const child = spawn(executable, [], {
  cwd: root,
  env: { ...process.env, NEW_API_NATIVE_HOST_SECRET: host.secret, NEW_API_NATIVE_HOST_URL: host.private_url ?? host.url ?? host.host_url ?? 'http://127.0.0.1:18122', NEW_API_NATIVE_HOST_ALLOW_PLAINTEXT_LOOPBACK: '1', NEW_API_NATIVE_FALLBACK_URL: host.public_url ?? 'http://127.0.0.1:18123', NEW_API_NATIVE_BIND: '127.0.0.1:18130', RELAY_MAX_IDLE_CONNS_PER_HOST: '1200', RELAY_IDLE_CONN_TIMEOUT: '600' },
  windowsHide: true, detached: true, stdio: ['ignore', stdout, stderr],
});
child.unref();
fs.closeSync(stdout);fs.closeSync(stderr);
fs.writeFileSync(path.join(output, 'run.local.json'), JSON.stringify({pid:child.pid,url:'http://127.0.0.1:18130',host_url:host.url??'http://127.0.0.1:18122',executable},null,2));
console.log(`Local native Rust ingress started, PID ${child.pid}`);
