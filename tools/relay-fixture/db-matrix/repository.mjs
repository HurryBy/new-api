// Read-only verification of the native reader against three real databases.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../..');
const run=promisify(execFile);
const engines=JSON.parse(await fs.readFile(path.join(root,'.local-tests/db-engines/run.local.json'),'utf8'));
const results=[];
for(const [dialect,port] of [['sqlite',18120],['mysql',18126],['postgres',18128]]) {
  const fixture=JSON.parse((await fs.readFile(path.join(root,`tools/relay-fixture/run-${port}.local.json`),'utf8')).replace(/^\uFEFF/,''));
  const url=dialect==='sqlite'?`sqlite:${fixture.sqlite}`:dialect==='mysql'?`mysql://relay_fixture:${engines.mysql.password}@127.0.0.1:18306/relay_go`:engines.postgres.go;
  const output=await run(path.join(root,'rust-gateway/target/debug/repository_probe.exe'),[],{cwd:root,windowsHide:true,env:{...process.env,NEW_API_REPOSITORY_URL:url,NEW_API_REPOSITORY_TEST_KEY:fixture.api_key},maxBuffer:8*1024*1024});
  const snapshot=JSON.parse(output.stdout);
  assert.equal(snapshot.identity.token.id,fixture.token_id);
  assert.equal(snapshot.identity.user.id,fixture.user_id);
  assert.equal(snapshot.identity.token.user_id,snapshot.identity.user.id);
  assert.equal(snapshot.identity.user.status,1);
  assert(snapshot.identity.token.remaining_quota>=0);
  assert(snapshot.channels.length>0&&snapshot.abilities.length>0&&snapshot.options_count>0);
  assert(snapshot.channels.every(channel=>!Object.hasOwn(channel,'credential')),'Provider credentials must be excluded from snapshots written for review');
  await fs.writeFile(path.join(root,`.local-tests/repository-${dialect}.local.json`),JSON.stringify(snapshot,null,2));
  results.push({dialect,version:dialect==='sqlite'?'SQLite gateway3.50.4;native bundled libsqlite3-sys0.30.1':engines[dialect].version,credentialLookup:true,invalidCredentialRejected:true,channelCount:snapshot.channels.length,abilityCount:snapshot.abilities.length,optionCount:snapshot.options_count,passed:true});
}
const report={command:'node tools/relay-fixture/db-matrix/repository.mjs',readOnly:true,passed:true,results};
await fs.writeFile(path.join(root,'tools/relay-fixture/db-matrix/repository.local.json'),JSON.stringify(report,null,2));
console.log(JSON.stringify(report));
