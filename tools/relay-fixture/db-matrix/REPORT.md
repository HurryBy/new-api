# Native relay real database verification

All database engines use owned temporary data directories and loopback listeners. No existing user database or service was changed. Native relay uses normal finite-wallet/token reservation, settlement, refunds, and consume logs; MySQL/PostgreSQL primary and log databases are configured separately.

| Engine | Original/native endpoint parity | Abort/refund/retry | Final accounting audit |
|---|---|---|---|
| MySQL 8.4.6 | PASS: 36 cases | PASS | PASS |
| PostgreSQL 17.6 | PASS: 36 cases | PASS | PASS |
| SQLite 3.50.4 | PASS: native 36-case parity and 24-case cross-protocol matrix, recorded separately | PASS | PASS |

The endpoint matrix covers four native streaming and nonstreaming protocols, explicit zeros/absent fields, malformed/bounded inputs, authentication/token/IP/model denial, and upstream rejection refunds. The held-stream regression disconnects the client after explicit upstream usage (16 input / 2 output), verifies the exact partial charge, and compares consume-log stream classification with the original Go gateway. Retry uses the existing RetryTimes=1 setting, a controlled 503 first channel, then a healthy lower-priority second channel; it verifies exactly two attempts and one final charge of 20. Dedicated API tokens preserve finite budget 1000000.

All main and log schema startup paths were run at least twice against the same databases. Before/after audits preserved token/user balances and existing consume log rows: PASS. No production schema, migration, ORM driver or model tags were changed by this work; latest-release schema upgrade testing is therefore not triggered by the native relay helper changes.

Final audit checks every API token used quota against consume log SUM(quota), every user used quota against its log sum, primary wallet/API token total budget 100000000, observed usage, and absence of SQLite busy, deadlock, settlement, log and refund failures. Result: PASS.

## Commands and exact versions

```powershell
node tools/relay-fixture/db-matrix/download.mjs
tar.exe -xf .local-tests/db-engines/mysql-8.4.6-winx64.zip -C .local-tests/db-engines
tar.exe -xf .local-tests/db-engines/postgresql-17.6-1-windows-x64-binaries.zip -C .local-tests/db-engines
node tools/relay-fixture/db-matrix/start.mjs
powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/relay-fixture/db-matrix/restart.ps1 -Port 18126
# Repeat restart for 18127,18128,18129, preserving isolated DSNs.
node tools/relay-fixture/parity.mjs # RELAY_PARITY_ORIGINAL_PORT/HOST_PORT/RELAY_PORT set per engine
node tools/relay-fixture/db-matrix/failure-paths.mjs tools/relay-fixture/db-matrix/failure-config.local.json
node tools/relay-fixture/db-matrix/audit.mjs tools/relay-fixture/db-matrix/config.local.json
```

Actual engine queries observed MySQL SELECT VERSION() → 8.4.6; PostgreSQL SHOW server_version → 17.6. SQLite runtime query in the gateway driver observed 3.50.4. Official portable binary download sources were cdn.mysql.com archives and get.enterprisedb.com; credentials are random fixture secrets passed through private manifests/stdin/environment, never printed.

## Preserved evidence

- [MySQL native parity](../parity-mysql-v5.local.json)
- [PostgreSQL native parity](../parity-postgres-v5.local.json)
- [Abort/refund/retry comparison](failure-paths.local.json)
- [Final actual SQL accounting audit](audit-after-failures.local.json)
- [Before restart audit](audit-before-restart.local.json), [after restart audit](audit-after-restart.local.json)

Earlier PostgreSQL attempts encountered a concurrent-build CPU overload guard and a fixture private-listener configuration omission after restart; these were corrected before the passing runs. The first native client-abort probe exposed a log classification mismatch despite exact financial conservation; v5 fixed it and the same probe passed. No failed attempts were presented as passing verification.
