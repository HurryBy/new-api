import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn, execFileSync } from 'node:child_process';
import { Worker } from 'node:worker_threads';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { assertLocalUrl, runClientBatch } from './client.mjs';
import { protocols, models, distribution } from './protocols.mjs';
import { generateReport } from './report.mjs';

const directory = path.dirname(fileURLToPath(import.meta.url));
const configPath = path.resolve(process.argv[2] ?? path.join(directory, 'config.example.json'));
const config = JSON.parse(await fs.readFile(configPath, 'utf8'));
const output = path.resolve(config.outputDirectory ?? path.join(directory, 'results', new Date().toISOString().replaceAll(':', '-')));
const repositoryRoot = path.resolve(directory, '../..');
const outputRelative = path.relative(repositoryRoot, output).replaceAll('\\', '/');
if (/^(docs|plugins)(\/|$)/.test(outputRelative)) throw new Error('Repository policy forbids writing benchmark reports to docs or plugin directories');
await fs.mkdir(output, { recursive: true });
const mockUrl = assertLocalUrl(config.mockBaseUrl ?? 'http://127.0.0.1:18100').href;
const engines = [{ name: 'direct', baseUrl: mockUrl, processes: [] }, ...config.engines];
for (const engine of engines) {
  assertLocalUrl(engine.baseUrl);
  engine.apiKey = engine.apiKeyEnv ? process.env[engine.apiKeyEnv] : 'local-only';
  if (!engine.apiKey) throw new Error(`Missing API key environment variable ${engine.apiKeyEnv}`);
}
const mockHealth = await fetch(new URL('/__bench/health', mockUrl)).then((response) => response.json());
if (config.tokenCount !== undefined && config.tokenCount !== mockHealth.tokenCount) throw new Error('Requested token count differs from mock schedule');
const tokenCount = mockHealth.tokenCount;
const workerCount = config.clientWorkers ?? Math.min(8, Math.max(1, Math.floor(os.availableParallelism() / 2)));
const concurrencies = config.concurrencies ?? [100, 500, 1000];
const repeats = config.repeats ?? 3;
const selectedProtocols = config.protocols ?? protocols;
const waves = config.waves ?? 2;
const timeoutMs = config.timeoutMs ?? 30000;
const launchRampMs = config.launchRampMs ?? 300;
if (!Number.isInteger(workerCount) || workerCount < 1 || workerCount > 64 || !Number.isInteger(waves) || waves < 1 || !Number.isInteger(repeats) || repeats < 1) throw new Error('Invalid benchmark workers/waves/repeats');
for (const concurrency of concurrencies) if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 10000) throw new Error('Invalid benchmark concurrency');
for (const protocol of selectedProtocols) if (!protocols.includes(protocol)) throw new Error(`Unsupported protocol ${protocol}`);
const allProcessDefinitions = [{ name: 'client', pid: process.pid }, { name: 'mock', pid: mockHealth.pid }, ...engines.flatMap((engine) => engine.processes ?? [])];
for (const definition of allProcessDefinitions) if (!Number.isInteger(definition.pid) || definition.pid <= 0) throw new Error(`Invalid process PID for ${definition.name}`);
const pids = [...new Set(allProcessDefinitions.map((definition) => definition.pid))];
const processSamples = [];
let sampleBuffer = '';
let samplerError = '';
let sampler;
if (process.platform === 'win32') {
  sampler = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(directory, 'sample-processes.ps1'), '-ProcessIds', pids.join(','), '-IntervalMs', String(config.sampleIntervalMs ?? 200)], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  sampler.stdout.setEncoding('utf8');
  sampler.stdout.on('data', (chunk) => {
    sampleBuffer += chunk;
    for (;;) {
      const newline = sampleBuffer.indexOf('\n');
      if (newline === -1) break;
      const line = sampleBuffer.slice(0, newline).trim();
      sampleBuffer = sampleBuffer.slice(newline + 1);
      if (line) { try { processSamples.push(JSON.parse(line)); } catch { samplerError += `Invalid sample: ${line}\n`; } }
    }
  });
  sampler.stderr.on('data', (chunk) => { samplerError += chunk; });
  const readyBy = Date.now() + 15000;
  while (processSamples.length < pids.length && Date.now() < readyBy && sampler.exitCode === null) await new Promise((resolve) => setTimeout(resolve, 100));
  if (processSamples.length < pids.length) { sampler.kill(); throw new Error(`Process instrumentation failed: ${samplerError}`); }
} else if (config.requireWindowsMetrics !== false) throw new Error('This instrumentation requires Windows; set requireWindowsMetrics=false for transport-only tests');

const summary = {
  schemaVersion: 1,
  startedAt: new Date().toISOString(),
  command: `node tools/relay-bench/run.mjs ${path.relative(process.cwd(), configPath)}`,
  gitCommit: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  gitBranch: execFileSync('git', ['branch', '--show-current'], { encoding: 'utf8' }).trim(),
  machine: { hostname: os.hostname(), platform: os.platform(), osRelease: os.release(), architecture: os.arch(), logicalCpus: os.cpus().length, availableCpus: os.availableParallelism(), cpuModel: os.cpus()[0]?.model, totalMemoryBytes: os.totalmem(), nodeVersion: process.version },
  schedule: mockHealth,
  config: { ...config, engines: config.engines.map(({ apiKey, ...engine }) => engine), tokenCount, clientWorkers: workerCount, waves, repeats, concurrencies, launchRampMs, persistentClientPools: true },
  processDefinitions: allProcessDefinitions,
  warmup: [],
  cases: [],
};
const binaries = [];
for (const engine of engines) {
  for (const binaryPath of engine.binaries ?? []) {
    const resolved = path.resolve(binaryPath);
    const stat = await fs.stat(resolved);
    binaries.push({ engine: engine.name, path: path.relative(process.cwd(), resolved), bytes: stat.size, modifiedAt: stat.mtime.toISOString() });
  }
}
summary.binaries = binaries;
const persistentWorkers = [];
for (let index = 0; index < workerCount; index++) {
  const worker = new Worker(new URL('./client.mjs', import.meta.url), { execArgv: process.execArgv.filter((argument) => !argument.startsWith('--input-type')) });
  const ready = new Promise((resolve, reject) => { worker.once('message', resolve); worker.once('error', reject); });
  persistentWorkers.push({ worker, ready });
}
await Promise.all(persistentWorkers.map((entry) => entry.ready));

async function parallelClients(options) {
  const count = Math.min(workerCount, options.concurrency);
  const allocations = Array.from({ length: count }, (_, index) => Math.floor(options.concurrency / count) + (index < options.concurrency % count ? 1 : 0));
  const workers = persistentWorkers.slice(0, count).map((entry) => entry.worker);
  let offset = 0;
  const jobs = allocations.map((concurrency, index) => {
    const assigned = { ...options, concurrency, requests: concurrency * waves, indexOffset: offset, maxPoolConcurrency: Math.ceil(Math.max(...concurrencies) / count) };
    offset += assigned.requests;
    const worker = workers[index];
    const result = new Promise((resolve, reject) => {
      const onMessage = (message) => { worker.off('error', onError); if (message.failure) reject(new Error(message.failure)); else resolve(message); };
      const onError = (error) => { worker.off('message', onMessage); reject(error); };
      worker.once('message', onMessage);
      worker.once('error', onError);
    });
    return { assigned, result };
  });
  const wallStartMs = Date.now();
  const monotonicStart = performance.now();
  const cpuStart = process.cpuUsage();
  for (let index = 0; index < workers.length; index++) workers[index].postMessage({ options: jobs[index].assigned });
  const results = await Promise.all(jobs.map((job) => job.result));
  const rows = results.flatMap((result) => result.rows);
  const activity = rows.flatMap((row) => [{ time: row.startedAtMs, delta: 1 }, { time: row.endedAtMs, delta: -1 }]).sort((a, b) => a.time - b.time || b.delta - a.delta);
  let simultaneous = 0;
  let actualMaxActive = 0;
  for (const event of activity) { simultaneous += event.delta; actualMaxActive = Math.max(actualMaxActive, simultaneous); }
  return { rows, client: { workers: count, maxActive: Math.min(options.concurrency, actualMaxActive), sumWorkerMaxActive: results.reduce((sum, result) => sum + result.client.maxActive, 0), wallMs: performance.now() - monotonicStart, cpu: process.cpuUsage(cpuStart), workerEventLoopDelayP95Ms: results.map((result) => result.client.eventLoopDelayP95Ms), maxWorkerEventLoopDelayMs: Math.max(...results.map((result) => result.client.eventLoopDelayMaxMs)) }, wallStartMs, wallEndMs: Date.now() };
}

try {
  for (const engine of engines) {
    for (const protocol of selectedProtocols) {
      const warm = await runClientBatch({ baseUrl: engine.baseUrl, apiKey: engine.apiKey, protocol, model: config.models?.[protocol] ?? models[protocol], tokenCount, concurrency: Math.min(8, concurrencies[0]), requests: Math.min(8, concurrencies[0]), timeoutMs, requiredNativeRoute: engine.requiredNativeRoute });
      summary.warmup.push({ engine: engine.name, protocol, completed: warm.rows.filter((row) => row.complete).length, requests: warm.rows.length, errors: warm.rows.filter((row) => !row.complete).map((row) => row.error) });
      if (warm.rows.some((row) => !row.complete)) throw new Error(`Warm-up contract failed for ${engine.name}/${protocol}: ${warm.rows.find((row) => !row.complete).error}`);
    }
  }
  let stoppedByControl = false;
  measurement:
  for (const concurrency of concurrencies) {
    for (const protocol of selectedProtocols) {
      for (let repeat = 1; repeat <= repeats; repeat++) {
        const order = engines.slice();
        // Counterbalance ordering while retaining one same-load direct control
        // per protocol/concurrency/repeat. Never run competing engines together.
        const rotation = (repeat - 1) % order.length;
        order.push(...order.splice(0, rotation));
        for (const engine of order) {
          const id = `${protocol}-c${concurrency}-r${repeat}-${engine.name}`;
          const reset = await fetch(new URL('/__bench/reset', mockUrl), { method: 'POST' });
          if (!reset.ok) throw new Error(`Mock reset failed for ${id}`);
          const result = await parallelClients({ baseUrl: engine.baseUrl, apiKey: engine.apiKey, protocol, model: config.models?.[protocol] ?? models[protocol], tokenCount, concurrency, timeoutMs, launchRampMs, requiredNativeRoute: engine.requiredNativeRoute });
          const generator = await fetch(new URL('/__bench/stats', mockUrl)).then((response) => response.json());
          if (generator.active) throw new Error(`Mock still has ${generator.active} active streams after ${id}`);
          const completeRows = result.rows.filter((row) => row.complete);
          const errorCategories = {};
          for (const row of result.rows) {
            if (row.complete) continue;
            const category = row.error?.includes('SQLITE_BUSY') ? 'SQLITE_BUSY' : row.error?.includes('ECONNREFUSED') ? 'ECONNREFUSED' : `HTTP ${row.status ?? 'transport'}: ${row.error?.match(/"code":"([^"]+)"/)?.[1] ?? row.error?.slice(0, 80)}`;
            errorCategories[category] = (errorCategories[category] ?? 0) + 1;
          }
          const entry = { id, engine: engine.name, protocol, concurrency, repeat, requests: result.rows.length, complete: completeRows.length, errors: result.rows.length - completeRows.length, wallStartMs: result.wallStartMs, wallEndMs: result.wallEndMs, client: result.client, generator, metrics: { ttftMs: distribution(completeRows.map((row) => row.ttftMs)), conversationTps: distribution(completeRows.map((row) => row.conversationTps)), totalMs: distribution(completeRows.map((row) => row.totalMs)), itlMs: distribution(completeRows.flatMap((row) => row.tokenArrivalMs.slice(1).map((time, index) => time - row.tokenArrivalMs[index]))), bytes: completeRows.reduce((sum, row) => sum + row.bytes, 0), requestLaunchSpreadMs: distribution(result.rows.filter((row) => row.slotWave === 1).map((row) => row.startedAtMs - result.wallStartMs)), aggregateRps: completeRows.length * 1000 / result.client.wallMs } };
          entry.errorCategories = errorCategories;
          entry.nativeRouteCounts = {};
          for (const row of result.rows) { const route = row.nativeRoute ?? 'absent'; entry.nativeRouteCounts[route] = (entry.nativeRouteCounts[route] ?? 0) + 1; }
          entry.processNames = (engine.processes ?? []).map((definition) => definition.name);
          summary.cases.push(entry);
          const csvColumns = ['requestIndex', 'slotWave', 'startedAtMs', 'endedAtMs', 'status', 'nativeRoute', 'complete', 'error', 'observedTokens', 'usageOutputTokens', 'terminal', 'orderValid', 'malformedFrames', 'frameCount', 'contentFrameCount', 'bytes', 'headerMs', 'firstByteMs', 'ttftMs', 'totalMs', 'generationMs', 'conversationTps'];
          csvColumns.push('itlP50Ms', 'itlP90Ms', 'itlP95Ms');
          const csvEscape = (value) => `"${String(value ?? '').replaceAll('"', '""')}"`;
          await fs.writeFile(path.join(output, `${id}.json`), JSON.stringify({ case: { ...entry, generator: { ...generator, records: undefined } }, requests: result.rows }, null, 2));
          await fs.writeFile(path.join(output, `${id}.csv`), csvColumns.join(',') + '\n' + result.rows.map((row) => csvColumns.map((column) => csvEscape(column.startsWith('itlP') ? row.itl[column.slice(3, -2).toLowerCase()] : row[column])).join(',')).join('\n') + '\n');
          await fs.writeFile(path.join(output, 'summary.partial.json'), JSON.stringify(summary, null, 2));
          await fs.writeFile(path.join(output, 'process-samples.json'), JSON.stringify(processSamples, null, 2));
          await fs.writeFile(path.join(output, 'REPORT.partial.md'), generateReport(summary, processSamples));
          console.log(JSON.stringify({ case: id, complete: entry.complete, requests: entry.requests, ttftP50Ms: entry.metrics.ttftMs.p50, conversationTpsP50: entry.metrics.conversationTps.p50, mockTpsP50: generator.generator.achievedTps.p50, mockMaxActive: generator.maximumActive, clientMaxActive: result.client.maxActive }));
          if (config.controlFile) {
            try {
              const control = JSON.parse((await fs.readFile(path.resolve(config.controlFile), 'utf8')).replace(/^\uFEFF/, ''));
              if (control.stopAfterCurrentCase) { summary.stoppedByControl = true; stoppedByControl = true; break measurement; }
            } catch (error) { if (error.code !== 'ENOENT') throw error; }
          }
        }
      }
    }
  }
  if (!stoppedByControl) summary.completedAt = new Date().toISOString();
} finally {
  for (const { worker } of persistentWorkers) worker.postMessage('shutdown');
  await Promise.all(persistentWorkers.map(({ worker }) => worker.terminate()));
  sampler?.kill();
  summary.samplerErrors = samplerError;
  await fs.writeFile(path.join(output, 'process-samples.json'), JSON.stringify(processSamples, null, 2));
  const processColumns = ['timestampMs', 'pid', 'kind', 'cpuSeconds', 'workingSetBytes', 'privateBytes', 'peakWorkingSetBytes', 'pageFaultCount', 'readBytes', 'writeBytes', 'otherBytes', 'readOperations', 'writeOperations', 'threadCount', 'handleCount', 'ioValid', 'memoryValid', 'readBytesPerSec', 'writeBytesPerSec', 'readsPerSec', 'writesPerSec', 'queueLength', 'error'];
  await fs.writeFile(path.join(output, 'process-samples.csv'), processColumns.join(',') + '\n' + processSamples.map((sample) => processColumns.map((column) => `"${String(sample[column] ?? '').replaceAll('"', '""')}"`).join(',')).join('\n') + '\n');
  await fs.writeFile(path.join(output, 'summary.json'), JSON.stringify(summary, null, 2));
  await fs.writeFile(path.join(output, 'REPORT.md'), generateReport(summary, processSamples));
  console.log(JSON.stringify({ output, completed: Boolean(summary.completedAt), cases: summary.cases.length }));
}
