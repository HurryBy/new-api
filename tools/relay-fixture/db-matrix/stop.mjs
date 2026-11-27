import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const execute = promisify(execFile);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const manifest = JSON.parse(await fs.readFile(path.join(root, '.local-tests/db-engines/run.local.json'), 'utf8'));
for (const engine of [manifest.mysql, manifest.postgres]) {
  const resolved = path.resolve(engine.data);
  const owned = path.join(root, '.local-tests/db-engines') + path.sep;
  if (!resolved.startsWith(owned)) throw new Error('Refusing to stop a database outside the owned fixture directory');
}
await execute(manifest.postgres.pgCtl, ['-D', manifest.postgres.data, '-m', 'fast', '-w', 'stop'], { windowsHide: true });
await execute(path.join(path.dirname(manifest.mysql.client), 'mysqladmin.exe'), ['--no-defaults', '--host=127.0.0.1', '--port=18306', '--user=relay_fixture', 'shutdown'], { windowsHide: true, env: { ...process.env, MYSQL_PWD: manifest.mysql.password } });
console.log('Stopped the isolated relay database fixtures; data preserved');
