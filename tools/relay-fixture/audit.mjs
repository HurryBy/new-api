import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const directory = fileURLToPath(new URL('.', import.meta.url));
const ports = process.argv.slice(2).map(Number);
const report = { at: new Date().toISOString(), command: `node tools/relay-fixture/audit.mjs ${ports.join(' ')}`.trim(), fixtures: [], limitations: ['Run after all conversations have ended and billing/log queues have drained; an in-flight reservation may temporarily differ from settled totals.'] };
for (const port of ports.length ? ports : [18120, 18121]) {
  assert.ok(Number.isInteger(port) && port > 0 && port < 65536, 'Valid isolated fixture port');
  const manifest = JSON.parse(await fs.readFile(`${directory}run-${port}.local.json`, 'utf8'));
  const database = new DatabaseSync(manifest.sqlite, { readOnly: true, timeout: 1000 });
  try {
    const token = database.prepare('SELECT id, name, remain_quota, used_quota FROM tokens WHERE id = ?').get(manifest.token_id);
    const consume = database.prepare('SELECT COUNT(*) AS logs, COALESCE(SUM(quota), 0) AS quota, COALESCE(SUM(prompt_tokens), 0) AS input_tokens, COALESCE(SUM(completion_tokens), 0) AS output_tokens FROM logs WHERE token_id = ? AND type = 2').get(token.id);
    const modelLogs = database.prepare('SELECT model_name, COUNT(*) AS logs, SUM(quota) AS quota, MIN(quota) AS minimum_charge, MAX(quota) AS maximum_charge, MIN(prompt_tokens) AS minimum_input_tokens, MAX(prompt_tokens) AS maximum_input_tokens, MIN(completion_tokens) AS minimum_output_tokens, MAX(completion_tokens) AS maximum_output_tokens FROM logs WHERE token_id = ? AND type = 2 GROUP BY model_name').all(token.id);
    const user = database.prepare('SELECT id, quota, used_quota, request_count FROM users WHERE id = ?').get(manifest.user_id);
    const allCharges = database.prepare('SELECT COALESCE(SUM(quota), 0) AS quota FROM logs WHERE user_id = ? AND type = 2').get(manifest.user_id);
    const stderrFiles = (await fs.readdir(manifest.run_root)).filter((name) => /^stderr(?:-.*)?\.log$/.test(name));
    const stderr = (await Promise.all(stderrFiles.map((name) => fs.readFile(`${manifest.run_root}/${name}`, 'utf8')))).join('\n');
    const accountingErrors = stderr.split(/\r?\n/).filter((line) => /SQLITE_BUSY|error settling billing|failed to record log|error rolling back|error refunding/.test(line));
    const result = {
      port, gatewayPid: manifest.pid, driverVersion: 'github.com/glebarez/go-sqlite v1.21.2 + modernc.org/sqlite v1.40.1', gatewaySQLiteVersionFromCompiledDriver: '3.50.4',
      journalMode: database.prepare('PRAGMA journal_mode').get().journal_mode, sqliteProfile: manifest.sqlite_profile,
      token, consume, modelLogs, user, allUserConsumeQuota: allCharges.quota,
      tokenChargeMatchesLogs: token.used_quota === consume.quota,
      tokenBudgetPreserved: token.remain_quota + token.used_quota === 100000000,
      userChargeMatchesLogs: user.used_quota === allCharges.quota,
      userBudgetPreserved: user.quota + user.used_quota === 100000000,
      syntheticUsageValid: modelLogs.every((model) => model.minimum_input_tokens === 16 && model.maximum_input_tokens === 16 && model.minimum_output_tokens === 64 && model.maximum_output_tokens === 64),
      accountingErrorLines: accountingErrors.length,
      stderrFiles,
    };
    result.passed = result.tokenChargeMatchesLogs && result.tokenBudgetPreserved && result.userChargeMatchesLogs && result.userBudgetPreserved && result.syntheticUsageValid && result.accountingErrorLines === 0 && result.journalMode === 'wal';
    if (!result.passed) process.exitCode = 1;
    report.fixtures.push(result);
  } finally { database.close(); }
}
report.passed = report.fixtures.every((fixture) => fixture.passed);
await fs.writeFile(`${directory}audit.local.json`, `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify({ passed: report.passed, fixtures: report.fixtures.map((fixture) => ({ port: fixture.port, passed: fixture.passed, consumeLogs: fixture.consume.logs, accountingErrors: fixture.accountingErrorLines })), output: `${directory}audit.local.json` }));
