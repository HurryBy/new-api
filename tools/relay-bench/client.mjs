import http from 'node:http';
import { performance, monitorEventLoopDelay } from 'node:perf_hooks';
import { isMainThread, parentPort, workerData } from 'node:worker_threads';
import { requestSpec, streamText, streamUsage, terminalEvent, distribution } from './protocols.mjs';

// Never follow redirects: benchmark traffic must remain on the explicit local
// endpoints. Node's HTTP transport avoids fetch's implicit stream buffering.
export function assertLocalUrl(value) {
  const url = new URL(value);
  if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) throw new Error(`Benchmark permits only local HTTP endpoints: ${value}`);
  return url;
}

export async function conversation({ baseUrl, protocol, model, tokenCount = 64, apiKey = 'local-only', timeoutMs = 30000, agent, requestIndex = 0, slotWave = 1, onSettled, requiredNativeRoute }) {
  const spec = requestSpec(protocol, model, tokenCount);
  const url = assertLocalUrl(new URL(spec.path, baseUrl).href);
  const body = JSON.stringify(spec.body);
  const began = performance.now();
  const wallBegan = Date.now();
  const arrivals = [];
  let textRemainder = '';
  let bytes = 0;
  let frameCount = 0;
  let contentFrameCount = 0;
  let usage;
  let terminal = false;
  let status;
  let nativeRoute;
  let error;
  let malformedFrames = 0;
  let orderValid = true;
  let headerMs;
  let firstByteMs;
  let buffer = '';
  let eventData = [];
  let errorBody = '';
  const decodeFrame = (arrivalMs) => {
    if (!eventData.length) return;
    const raw = eventData.join('\n');
    eventData = [];
    frameCount++;
    if (raw === '[DONE]') { terminal ||= terminalEvent(protocol, null, raw); return; }
    let data;
    try { data = JSON.parse(raw); } catch { malformedFrames++; return; }
    if (data.error || data.type === 'error' || data.type === 'response.failed') error = `Stream error: ${JSON.stringify(data).slice(0, 512)}`;
    usage = streamUsage(protocol, data) ?? usage;
    terminal ||= terminalEvent(protocol, data, raw);
    const text = streamText(protocol, data);
    if (!text) return;
    contentFrameCount++;
    textRemainder += text;
    for (;;) {
      const match = /\|(\d{6})\|/.exec(textRemainder);
      if (!match) break;
      if (Number(match[1]) !== arrivals.length + 1 || match.index !== 0) orderValid = false;
      arrivals.push(arrivalMs);
      textRemainder = textRemainder.slice(match.index + match[0].length);
    }
  };

  await new Promise((resolve) => {
    let settled = false;
    const finish = () => { if (!settled) { settled = true; resolve(); } };
    const request = http.request(url, { method: 'POST', agent, headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), 'Authorization': `Bearer ${apiKey}`, 'x-api-key': apiKey, 'anthropic-version': '2023-06-01', 'x-goog-api-key': apiKey } }, (response) => {
      status = response.statusCode;
      nativeRoute = response.headers['x-newapi-native-route'];
      headerMs = performance.now() - began;
      response.setEncoding('utf8');
      response.on('data', (chunk) => {
        const arrived = performance.now() - began;
        firstByteMs ??= arrived;
        bytes += Buffer.byteLength(chunk);
        if (status !== 200) { if (errorBody.length < 2048) errorBody += chunk; return; }
        buffer += chunk;
        for (;;) {
          const newline = buffer.indexOf('\n');
          if (newline === -1) break;
          const line = buffer.slice(0, newline).replace(/\r$/, '');
          buffer = buffer.slice(newline + 1);
          if (!line) decodeFrame(arrived);
          else if (line.startsWith('data:')) eventData.push(line.slice(5).replace(/^ /, ''));
        }
      });
      response.on('end', () => { if (eventData.length) decodeFrame(performance.now() - began); finish(); });
      response.on('error', (reason) => { error = reason.message; finish(); });
      response.on('aborted', () => { error = 'Response aborted before complete EOF'; finish(); });
    });
    request.setTimeout(timeoutMs, () => { error = `HTTP timeout after ${timeoutMs} ms`; request.destroy(); finish(); });
    request.on('error', (reason) => { error ??= reason.message; finish(); });
    request.end(body);
  });
  const endedAtMs = Date.now();
  const totalMs = performance.now() - began;
  onSettled?.();
  const itlMs = arrivals.slice(1).map((arrival, index) => arrival - arrivals[index]);
  const complete = status === 200 && !error && !malformedFrames && terminal && orderValid && !textRemainder && arrivals.length === tokenCount && usage === tokenCount && (!requiredNativeRoute || nativeRoute === requiredNativeRoute);
  if (!complete && !error) error = `Incomplete/invalid stream: status=${status}, terminal=${terminal}, markers=${arrivals.length}/${tokenCount}, usage=${usage}, malformed=${malformedFrames}, sequence=${orderValid}, leftover=${textRemainder.length}${requiredNativeRoute ? `, nativeRoute=${nativeRoute}/${requiredNativeRoute}` : ''}${errorBody ? `, body=${errorBody}` : ''}`;
  return { requestIndex, slotWave, startedAtMs: wallBegan, endedAtMs, startedMonotonicMs: began, status, nativeRoute: nativeRoute ?? null, complete, error: error ?? null, observedTokens: arrivals.length, usageOutputTokens: usage ?? null, terminal, orderValid, malformedFrames, frameCount, contentFrameCount, bytes, headerMs: headerMs ?? null, firstByteMs: firstByteMs ?? null, ttftMs: arrivals[0] ?? null, totalMs, generationMs: arrivals.length > 1 ? arrivals.at(-1) - arrivals[0] : null, conversationTps: arrivals.length > 1 && arrivals.at(-1) > arrivals[0] ? (arrivals.length - 1) * 1000 / (arrivals.at(-1) - arrivals[0]) : null, itl: distribution(itlMs), tokenArrivalMs: arrivals };
}

export async function runClientBatch(options) {
  const agent = options.agent ?? new http.Agent({ keepAlive: true, maxSockets: options.concurrency, maxFreeSockets: options.concurrency, scheduling: 'fifo' });
  const loop = monitorEventLoopDelay({ resolution: 10 });
  loop.enable();
  const start = performance.now();
  const cpuStart = process.cpuUsage();
  let active = 0;
  let maxActive = 0;
  const rows = [];
  let next = 0;
  try {
    await Promise.all(Array.from({ length: options.concurrency }, async (_, slot) => {
      // Pace only the initial pool creation, with the same ramp for every
      // engine. TTFT begins inside conversation after this launch delay.
      if (options.launchRampMs > 0 && options.concurrency > 1) await new Promise((resolve) => setTimeout(resolve, slot * options.launchRampMs / (options.concurrency - 1)));
      let slotWave = 0;
      while (next < options.requests) {
        const requestIndex = next++;
        active++; maxActive = Math.max(maxActive, active);
        rows.push(await conversation({ ...options, agent, requestIndex: requestIndex + (options.indexOffset ?? 0), slotWave: ++slotWave, onSettled: () => { active--; } }));
      }
    }));
  } finally { if (!options.agent) agent.destroy(); loop.disable(); }
  return { rows, client: { pid: process.pid, maxActive, wallMs: performance.now() - start, cpu: process.cpuUsage(cpuStart), eventLoopDelayP50Ms: loop.percentile(50) / 1e6, eventLoopDelayP95Ms: loop.percentile(95) / 1e6, eventLoopDelayMaxMs: loop.max / 1e6, nodeMemory: process.memoryUsage() } };
}

if (!isMainThread) {
  const agents = new Map();
  parentPort.postMessage({ ready: true });
  parentPort.on('message', async (message) => {
    if (message === 'shutdown') { for (const agent of agents.values()) agent.destroy(); parentPort.close(); return; }
    const options = message.options ?? workerData;
    if (!agents.has(options.baseUrl)) agents.set(options.baseUrl, new http.Agent({ keepAlive: true, maxSockets: options.maxPoolConcurrency ?? options.concurrency, maxFreeSockets: options.maxPoolConcurrency ?? options.concurrency, scheduling: 'fifo' }));
    try { parentPort.postMessage(await runClientBatch({ ...options, agent: agents.get(options.baseUrl) })); }
    catch (error) { parentPort.postMessage({ failure: error.stack }); }
  });
}
