import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const execute = promisify(execFile);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const fixtureDirectory = path.join(root, 'tools/relay-fixture');
const engineManifest = JSON.parse(await fs.readFile(path.join(root, '.local-tests/db-engines/run.local.json'), 'utf8'));
const configuration = JSON.parse(await fs.readFile(path.resolve(process.argv[2]), 'utf8'));
const results = [];

async function query(engine, database, sql) {
  if (engine === 'mysql') {
    const result = await execute(engineManifest.mysql.client, ['--no-defaults', '--host=127.0.0.1', '--port=18306', '--user=relay_fixture', `--database=${database}`, '--batch', '--raw', '--skip-column-names', `--execute=${sql}`], { windowsHide: true, env: { ...process.env, MYSQL_PWD: engineManifest.mysql.password }, maxBuffer: 16 * 1024 * 1024 });
    return result.stdout.trim().split(/\r?\n/).filter(Boolean).map((row) => row.split('\t'));
  }
  if (engine === 'postgres') {
    const result = await execute(engineManifest.postgres.client, ['--host=127.0.0.1', '--port=18432', '--username=relay_fixture', `--dbname=${database}`, '--no-password', '--tuples-only', '--no-align', '--field-separator=\t', `--command=${sql}`], { windowsHide: true, env: { ...process.env, PGPASSWORD: engineManifest.postgres.password }, maxBuffer: 16 * 1024 * 1024 });
    return result.stdout.trim().split(/\r?\n/).filter(Boolean).map((row) => row.split('\t'));
  }
  const db = new DatabaseSync(database, { readOnly: true });
  try { return db.prepare(sql).all().map((row) => Object.values(row).map(String)); }
  finally { db.close(); }
}

for (const fixture of configuration.fixtures) {
  const manifest = JSON.parse((await fs.readFile(path.join(fixtureDirectory, `run-${fixture.port}.local.json`), 'utf8')).replace(/^\uFEFF/, ''));
  const engine = fixture.engine;
  const token = await query(engine, fixture.database ?? manifest.sqlite, `SELECT id,remain_quota,used_quota FROM tokens ORDER BY id`);
  const user = await query(engine, fixture.database ?? manifest.sqlite, `SELECT id,quota,used_quota FROM users ORDER BY id`);
  const charges = await query(engine, fixture.logDatabase ?? fixture.database ?? manifest.sqlite, `SELECT token_id,COALESCE(SUM(quota),0),COUNT(*),COALESCE(MIN(prompt_tokens),0),COALESCE(MAX(prompt_tokens),0),COALESCE(MIN(completion_tokens),0),COALESCE(MAX(completion_tokens),0) FROM logs WHERE type=2 GROUP BY token_id ORDER BY token_id`);
  const userCharges = await query(engine, fixture.logDatabase ?? fixture.database ?? manifest.sqlite, `SELECT user_id,COALESCE(SUM(quota),0),COUNT(*) FROM logs WHERE type=2 GROUP BY user_id ORDER BY user_id`);
  const chargeByToken = new Map(charges.map((row) => [Number(row[0]), Number(row[1])]));
  const chargeByUser = new Map(userCharges.map((row) => [Number(row[0]), Number(row[1])]));
  const stderrFiles = (await fs.readdir(manifest.run_root)).filter((name) => /^stderr(?:-.*)?\.log$/.test(name));
  const stderr = (await Promise.all(stderrFiles.map((name) => fs.readFile(path.join(manifest.run_root, name), 'utf8')))).join('\n');
  const accountingErrors = stderr.split(/\r?\n/).filter((line) => /SQLITE_BUSY|error settling billing|failed to record log|error rolling back|error refunding|Error 1213|deadlock detected/.test(line));
  const primary = token.find((row) => Number(row[0]) === manifest.token_id);
  const primaryUser = user.find((row) => Number(row[0]) === manifest.user_id);
  const mismatchTokens = token.filter((row) => Number(row[2]) !== (chargeByToken.get(Number(row[0])) ?? 0));
  const mismatchUsers = user.filter((row) => Number(row[2]) !== (chargeByUser.get(Number(row[0])) ?? 0));
  const budget = fixture.budget ?? 100000000;
  const result = {
    engine, port: fixture.port, mainDatabase: fixture.database ?? 'isolated SQLite path', logDatabase: fixture.logDatabase ?? fixture.database ?? 'same isolated SQLite',
    tokenCount: token.length, consumeLogCount: charges.reduce((sum, row) => sum + Number(row[2]), 0), totalLogCharge: charges.reduce((sum, row) => sum + Number(row[1]), 0),
    primaryTokenBudgetPreserved: Boolean(primary) && Number(primary[1]) + Number(primary[2]) === budget,
    primaryUserBudgetPreserved: Boolean(primaryUser) && Number(primaryUser[1]) + Number(primaryUser[2]) === budget,
    everyTokenChargeMatchesLogs: mismatchTokens.length === 0, everyUserChargeMatchesLogs: mismatchUsers.length === 0,
    syntheticUsageValid: configuration.allowMixedUsage ? charges.every((row)=>Number(row[3])>=0&&Number(row[4])>=Number(row[3])&&Number(row[5])>=0&&Number(row[6])>=Number(row[5])) : configuration.allowPartialUsage ? charges.every((row) => Number(row[3]) === 16 && Number(row[4]) === 16 && Number(row[5]) >= 0 && Number(row[6]) <= 64) : charges.every((row) => Number(row[3]) === 16 && Number(row[4]) === 16 && Number(row[5]) === 64 && Number(row[6]) === 64),
    accountingErrorLines: accountingErrors.length, stderrFiles,
  };
  result.passed = result.primaryTokenBudgetPreserved && result.primaryUserBudgetPreserved && result.everyTokenChargeMatchesLogs && result.everyUserChargeMatchesLogs && result.syntheticUsageValid && !result.accountingErrorLines;
  if (!result.passed) process.exitCode = 1;
  results.push(result);
}
const report = { timestamp: new Date().toISOString(), command: `node tools/relay-fixture/db-matrix/audit.mjs ${path.relative(root, path.resolve(process.argv[2]))}`, versions: { sqlite: '3.50.4', mysql: '8.4.6', postgres: '17.6' }, passed: results.every((result) => result.passed), fixtures: results };
const output = path.resolve(configuration.output ?? path.join(root, 'tools/relay-fixture/db-matrix/audit.local.json'));
await fs.writeFile(output, JSON.stringify(report, null, 2));
console.log(JSON.stringify({ passed: report.passed, fixtures: results.map(({ engine, port, passed, consumeLogCount, accountingErrorLines }) => ({ engine, port, passed, consumeLogCount, accountingErrorLines })), output: path.relative(root, output) }));
