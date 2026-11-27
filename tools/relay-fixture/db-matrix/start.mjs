import fs from 'node:fs/promises';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const execute = promisify(execFile);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const directory = path.join(root, '.local-tests/db-engines');
const binMysql = path.join(directory, 'mysql-8.4.6-winx64/bin');
const binPg = path.join(directory, 'pgsql/bin');
const mysqlData = path.join(directory, `mysql-data-${Date.now()}`);
const pgData = path.join(directory, `postgres-data-${Date.now()}`);
const pgPassword = randomBytes(24).toString('hex');
const mysqlPassword = randomBytes(24).toString('hex');
const passwordFile = path.join(directory, 'postgres-password.local.txt');
await fs.mkdir(directory, { recursive: true });
await fs.writeFile(passwordFile, `${pgPassword}\n`);

async function command(binary, args, env = {}) {
  return execute(binary, args, { cwd: directory, env: { ...process.env, ...env }, windowsHide: true, maxBuffer: 8 * 1024 * 1024, timeout: 120000 });
}

function launch(binary, args, stdout, stderr, env = {}) {
  return new Promise(async (resolve, reject) => {
    const [out, err] = await Promise.all([fs.open(path.join(directory, stdout), 'a'), fs.open(path.join(directory, stderr), 'a')]);
    const child = spawn(binary, args, { cwd: directory, windowsHide: true, detached: true, env: { ...process.env, ...env }, stdio: ['ignore', out.fd, err.fd] });
    child.once('error', reject);
    child.once('spawn', () => { child.unref(); void out.close(); void err.close(); resolve(child.pid); });
  });
}

const mysqlExe = path.join(binMysql, 'mysqld.exe');
const mysqlClient = path.join(binMysql, 'mysql.exe');
const pgCtl = path.join(binPg, 'pg_ctl.exe');
const psql = path.join(binPg, 'psql.exe');
const mysqlVersion = (await command(mysqlExe, ['--version'])).stdout.trim();
const pgVersion = (await command(path.join(binPg, 'postgres.exe'), ['--version'])).stdout.trim();
await command(mysqlExe, ['--no-defaults', '--initialize-insecure', `--basedir=${path.dirname(binMysql)}`, `--datadir=${mysqlData}`, '--console']);
const mysqlPid = await launch(mysqlExe, ['--no-defaults', `--basedir=${path.dirname(binMysql)}`, `--datadir=${mysqlData}`, '--port=18306', '--bind-address=127.0.0.1', '--mysqlx=0', '--skip-log-bin', '--console'], 'mysql.stdout.log', 'mysql.stderr.log');
const readyBy = Date.now() + 30000;
for (;;) {
  try { await command(mysqlClient, ['--no-defaults', '--host=127.0.0.1', '--port=18306', '--user=root', '--execute=SELECT 1']); break; }
  catch (error) { if (Date.now() > readyBy) throw error; await new Promise((resolve) => setTimeout(resolve, 200)); }
}
const mysqlSeed = [
  `CREATE USER 'relay_fixture'@'127.0.0.1' IDENTIFIED BY '${mysqlPassword}';`,
  ...['relay_go', 'relay_native', 'relay_go_log', 'relay_native_log'].flatMap((name) => [`CREATE DATABASE ${name} CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;`, `GRANT ALL ON ${name}.* TO 'relay_fixture'@'127.0.0.1';`]),
  "GRANT SHUTDOWN ON *.* TO 'relay_fixture'@'127.0.0.1';",
  `ALTER USER 'root'@'localhost' IDENTIFIED BY '${randomBytes(32).toString('hex')}';`,
].join('\n');
// Secrets travel over stdin, never shell arguments or printed command output.
await new Promise((resolve, reject) => {
  const child = spawn(mysqlClient, ['--no-defaults', '--host=127.0.0.1', '--port=18306', '--user=root'], { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] });
  let error = ''; child.stderr.on('data', (chunk) => { error += chunk; });
  child.once('error', reject); child.once('exit', (code) => code ? reject(new Error(`MySQL seed failed: ${error.replaceAll(mysqlPassword, '<redacted>')}`)) : resolve());
  child.stdin.end(mysqlSeed);
});
await command(path.join(binPg, 'initdb.exe'), ['-D', pgData, '-U', 'relay_fixture', '--encoding=UTF8', '--locale=C', '--auth= scram-sha-256'.replace(' ', ''), `--pwfile=${passwordFile}`]);
await fs.appendFile(path.join(pgData, 'postgresql.conf'), "\nlisten_addresses='127.0.0.1'\nport=18432\nmax_connections=200\n");
// pg_ctl creates a restricted Windows token even when the calling shell is
// administrative. Its spawned server inherits pipe handles, so wait on exit
// (not execFile's pipe-close event) and use the PostgreSQL readiness probe.
await new Promise((resolve, reject) => {
  const child = spawn(pgCtl, ['-D', pgData, '-l', path.join(directory, 'postgres.log'), '-w', 'start'], { cwd: directory, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
  let error = ''; child.stderr.on('data', (chunk) => { error += chunk; });
  child.once('error', reject); child.once('exit', (code) => code ? reject(new Error(`PostgreSQL start failed: ${error}`)) : resolve());
});
const pgReadyBy = Date.now() + 30000;
for (;;) {
  try { await command(psql, ['--host=127.0.0.1', '--port=18432', '--username=relay_fixture', '--dbname=postgres', '--no-password', '--command', 'SELECT 1;'], { PGPASSWORD: pgPassword }); break; }
  catch (error) { if (Date.now() > pgReadyBy) throw error; await new Promise((resolve) => setTimeout(resolve, 200)); }
}
const pgPid = Number((await fs.readFile(path.join(pgData, 'postmaster.pid'), 'utf8')).split('\n')[0]);
for (const name of ['relay_go', 'relay_native', 'relay_go_log', 'relay_native_log']) await command(psql, ['--host=127.0.0.1', '--port=18432', '--username=relay_fixture', '--dbname=postgres', '--no-password', '--command', `CREATE DATABASE ${name};`], { PGPASSWORD: pgPassword });
const manifest = {
  createdAt: new Date().toISOString(), root: directory,
  mysql: { version: mysqlVersion, pid: mysqlPid, port: 18306, data: mysqlData, executable: mysqlExe, client: mysqlClient, go: `relay_fixture:${mysqlPassword}@tcp(127.0.0.1:18306)/relay_go?charset=utf8mb4&parseTime=true&loc=Local`, native: `relay_fixture:${mysqlPassword}@tcp(127.0.0.1:18306)/relay_native?charset=utf8mb4&parseTime=true&loc=Local`, goLog: `relay_fixture:${mysqlPassword}@tcp(127.0.0.1:18306)/relay_go_log?charset=utf8mb4&parseTime=true&loc=Local`, nativeLog: `relay_fixture:${mysqlPassword}@tcp(127.0.0.1:18306)/relay_native_log?charset=utf8mb4&parseTime=true&loc=Local`, password: mysqlPassword },
  postgres: { version: pgVersion, pid: pgPid, port: 18432, data: pgData, executable: path.join(binPg, 'postgres.exe'), pgCtl, client: psql, go: `postgres://relay_fixture:${pgPassword}@127.0.0.1:18432/relay_go?sslmode=disable`, native: `postgres://relay_fixture:${pgPassword}@127.0.0.1:18432/relay_native?sslmode=disable`, goLog: `postgres://relay_fixture:${pgPassword}@127.0.0.1:18432/relay_go_log?sslmode=disable`, nativeLog: `postgres://relay_fixture:${pgPassword}@127.0.0.1:18432/relay_native_log?sslmode=disable`, password: pgPassword },
};
await fs.writeFile(path.join(directory, 'run.local.json'), JSON.stringify(manifest, null, 2));
await fs.unlink(passwordFile);
// Detached long-lived engines inherited the pipe handles of the launcher.
// The completed fixture setup has no remaining async work; terminate the
// launcher without terminating either owned database process.
console.log(JSON.stringify({ mysql: { version: mysqlVersion, pid: mysqlPid, port: 18306 }, postgres: { version: pgVersion, pid: pgPid, port: 18432 }, manifest: path.relative(root, path.join(directory, 'run.local.json')) }));
process.exit(0);
