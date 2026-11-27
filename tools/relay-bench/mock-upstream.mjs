import http from 'node:http';
import { performance, monitorEventLoopDelay } from 'node:perf_hooks';
import { pathToFileURL } from 'node:url';
import { marker, distribution } from './protocols.mjs';

// Every marker is exactly one synthetic output-token unit. This mock does not
// invoke a tokenizer or make any provider request; explicit usage matches units.
export function createMockUpstream({ port = 18100, tps = 50, ttftMs = 100, tokenCount = 64, promptTokens = 16, scheduler = 'deadline-spin' } = {}) {
  if (!(tps > 0) || !(ttftMs >= 0) || !Number.isInteger(tokenCount) || tokenCount < 2 || tokenCount > 10000) throw new Error('Invalid mock schedule');
  if (!['deadline-spin', 'timer'].includes(scheduler)) throw new Error('Invalid mock scheduler');
  const active = new Set();
  let records = [];
  let maximumActive = 0;
  let sequence = 0;
  let timer;
  const loop = monitorEventLoopDelay({ resolution: 10 });
  loop.enable();
  const encode = (data, event) => `${event ? `event: ${event}\n` : ''}data: ${typeof data === 'string' ? data : JSON.stringify(data)}\n\n`;
  const responseObject = (state, completed) => ({ id: state.id, object: 'response', created_at: state.created, model: state.model, status: completed ? 'completed' : 'in_progress', output: completed ? [{ id: `${state.id}_msg`, type: 'message', status: 'completed', role: 'assistant', content: [{ type: 'output_text', text: state.text, annotations: [] }] }] : [], ...(completed ? { usage: { input_tokens: promptTokens, output_tokens: tokenCount, total_tokens: promptTokens + tokenCount, input_tokens_details: { cached_tokens: 0 }, output_tokens_details: { reasoning_tokens: 0 } } } : {}) });

  function metadata(state) {
    switch (state.protocol) {
      case 'chat': return encode({ id: state.id, object: 'chat.completion.chunk', created: state.created, model: state.model, choices: [{ index: 0, delta: { role: 'assistant' }, finish_reason: null }] });
      case 'responses': return encode({ type: 'response.created', sequence_number: 0, response: responseObject(state, false) }, 'response.created') + encode({ type: 'response.output_item.added', sequence_number: 1, output_index: 0, item: { id: `${state.id}_msg`, type: 'message', status: 'in_progress', role: 'assistant', content: [] } }, 'response.output_item.added') + encode({ type: 'response.content_part.added', sequence_number: 2, item_id: `${state.id}_msg`, output_index: 0, content_index: 0, part: { type: 'output_text', text: '', annotations: [] } }, 'response.content_part.added');
      case 'claude': return encode({ type: 'message_start', message: { id: state.id, type: 'message', role: 'assistant', model: state.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: promptTokens, output_tokens: 0 } } }, 'message_start') + encode({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }, 'content_block_start');
      case 'gemini': return encode({ candidates: [{ index: 0, content: { role: 'model', parts: [{ text: '' }] } }], modelVersion: state.model });
    }
  }

  function token(state, index) {
    const text = marker(index);
    switch (state.protocol) {
      case 'chat': return encode({ id: state.id, object: 'chat.completion.chunk', created: state.created, model: state.model, choices: [{ index: 0, delta: { content: text }, finish_reason: null }] });
      case 'responses': return encode({ type: 'response.output_text.delta', sequence_number: index + 2, item_id: `${state.id}_msg`, output_index: 0, content_index: 0, delta: text }, 'response.output_text.delta');
      case 'claude': return encode({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } }, 'content_block_delta');
      case 'gemini': return encode({ candidates: [{ index: 0, content: { role: 'model', parts: [{ text }] } }], modelVersion: state.model });
    }
  }

  function finish(state) {
    switch (state.protocol) {
      case 'chat': return encode({ id: state.id, object: 'chat.completion.chunk', created: state.created, model: state.model, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }) + encode({ id: state.id, object: 'chat.completion.chunk', created: state.created, model: state.model, choices: [], usage: { prompt_tokens: promptTokens, completion_tokens: tokenCount, total_tokens: promptTokens + tokenCount } }) + encode('[DONE]');
      case 'responses': return encode({ type: 'response.output_text.done', sequence_number: tokenCount + 3, item_id: `${state.id}_msg`, output_index: 0, content_index: 0, text: state.text }, 'response.output_text.done') + encode({ type: 'response.content_part.done', sequence_number: tokenCount + 4, item_id: `${state.id}_msg`, output_index: 0, content_index: 0, part: { type: 'output_text', text: state.text, annotations: [] } }, 'response.content_part.done') + encode({ type: 'response.output_item.done', sequence_number: tokenCount + 5, output_index: 0, item: responseObject(state, true).output[0] }, 'response.output_item.done') + encode({ type: 'response.completed', sequence_number: tokenCount + 6, response: responseObject(state, true) }, 'response.completed');
      case 'claude': return encode({ type: 'content_block_stop', index: 0 }, 'content_block_stop') + encode({ type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: tokenCount } }, 'message_delta') + encode({ type: 'message_stop' }, 'message_stop');
      case 'gemini': return encode({ candidates: [{ index: 0, content: { role: 'model', parts: [] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: promptTokens, candidatesTokenCount: tokenCount, totalTokenCount: promptTokens + tokenCount }, modelVersion: state.model });
    }
  }

  function nonStreaming(state) {
    switch (state.protocol) {
      case 'chat': return { id: state.id, object: 'chat.completion', created: state.created, model: state.model, choices: [{ index: 0, message: { role: 'assistant', content: state.text }, finish_reason: 'stop' }], usage: { prompt_tokens: promptTokens, completion_tokens: tokenCount, total_tokens: promptTokens + tokenCount } };
      case 'responses': return responseObject(state, true);
      case 'claude': return { id: state.id, type: 'message', role: 'assistant', model: state.model, content: [{ type: 'text', text: state.text }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: promptTokens, output_tokens: tokenCount } };
      case 'gemini': return { candidates: [{ index: 0, content: { role: 'model', parts: [{ text: state.text }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: promptTokens, candidatesTokenCount: tokenCount, totalTokenCount: promptTokens + tokenCount }, modelVersion: state.model };
    }
  }

  function closeState(state, aborted = false) {
    if (!active.delete(state)) return;
    records.push({ id: state.id, protocol: state.protocol, emitted: state.next - 1, scheduledTps: tps, achievedTps: state.next > 2 && state.lastMs > state.firstMs ? (state.next - 2) * 1000 / (state.lastMs - state.firstMs) : null, scheduledTtftMs: ttftMs, actualTtftMs: state.firstMs === null ? null : state.firstMs - state.started, firstMs: state.firstMs, lastMs: state.lastMs, maxSlippageMs: state.maxSlip, meanSlippageMs: state.next > 1 ? state.sumSlip / (state.next - 1) : null, backpressureCount: state.backpressureCount, aborted, completedAtMs: performance.now() });
  }

  function tick() {
    const now = performance.now();
    for (const state of active) {
      if (state.blocked || state.response.destroyed) continue;
      while (state.next <= tokenCount && state.started + ttftMs + (state.next - 1) * 1000 / tps <= now) {
        const emittedAt = performance.now();
        const due = state.started + ttftMs + (state.next - 1) * 1000 / tps;
        const slip = Math.max(0, emittedAt - due);
        state.maxSlip = Math.max(state.maxSlip, slip);
        state.sumSlip += slip;
        state.firstMs ??= emittedAt;
        state.lastMs = emittedAt;
        const accepted = state.response.write(token(state, state.next++));
        if (!accepted) { state.blocked = true; state.backpressureCount++; break; }
      }
      if (state.next > tokenCount) { state.response.end(finish(state)); closeState(state); }
    }
    if (active.size) timer = scheduler === 'deadline-spin' ? setImmediate(tick) : setTimeout(tick, 1);
    else timer = undefined;
  }

  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1');
    if (url.pathname === '/__bench/health') { response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify({ ok: true, pid: process.pid, tps, ttftMs, tokenCount, promptTokens, scheduler, timerPolicy: 'absolute deadlines; report actual schedule slippage; deadline-spin uses one generator core' })); return; }
    if (url.pathname === '/__bench/reset' && request.method === 'POST') {
      if (active.size) { response.writeHead(409); response.end('Active streams prevent reset'); return; }
      records = []; maximumActive = 0; loop.reset(); response.end('{}'); return;
    }
    if (url.pathname === '/__bench/stats') {
      response.setHeader('Content-Type', 'application/json');
      response.end(JSON.stringify({ active: active.size, maximumActive, records, generator: { eventLoopDelayP50Ms: loop.percentile(50) / 1e6, eventLoopDelayP95Ms: loop.percentile(95) / 1e6, achievedTps: distribution(records.map((record) => record.achievedTps)), actualTtftMs: distribution(records.map((record) => record.actualTtftMs)), maxSlippageMs: distribution(records.map((record) => record.maxSlippageMs)) } })); return;
    }
    let protocol;
    if (url.pathname.endsWith('/chat/completions')) protocol = 'chat';
    else if (url.pathname.endsWith('/responses')) protocol = 'responses';
    else if (url.pathname.endsWith('/messages')) protocol = 'claude';
    else if (/\/models\/[^/]+:(streamGenerateContent|generateContent)$/.test(url.pathname)) protocol = 'gemini';
    if (request.method !== 'POST' || !protocol) { response.writeHead(404); response.end('Unknown local benchmark endpoint'); return; }
    let body;
    try { let text = ''; for await (const chunk of request) { text += chunk; if (text.length > 1e6) throw new Error('Request too large'); } body = JSON.parse(text); }
    catch { response.writeHead(400); response.end('{"error":{"message":"Invalid JSON"}}'); return; }
    const state = { response, protocol, model: body.model ?? decodeURIComponent(url.pathname.match(/\/models\/([^:]+)/)?.[1] ?? 'bench'), id: `bench_${++sequence}`, created: Math.floor(Date.now() / 1000), text: Array.from({ length: tokenCount }, (_, index) => marker(index + 1)).join(''), started: performance.now(), firstMs: null, lastMs: null, next: 1, sumSlip: 0, maxSlip: 0, blocked: false, backpressureCount: 0 };
    const streaming = protocol === 'gemini' ? url.pathname.endsWith(':streamGenerateContent') : body.stream === true;
    if (!streaming) { response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify(nonStreaming(state))); return; }
    response.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'Connection': 'keep-alive', 'X-Bench-Scheduled-TPS': String(tps), 'X-Bench-Token-Count': String(tokenCount) });
    response.socket?.setNoDelay(true);
    response.write(metadata(state));
    response.on('drain', () => { state.blocked = false; });
    response.on('close', () => closeState(state, state.next <= tokenCount));
    active.add(state); maximumActive = Math.max(maximumActive, active.size);
    if (!timer) timer = scheduler === 'deadline-spin' ? setImmediate(tick) : setTimeout(tick, 1);
  });
  server.keepAliveTimeout = 600000;
  server.requestTimeout = 120000;
  server.on('close', () => { if (scheduler === 'deadline-spin') clearImmediate(timer); else clearTimeout(timer); loop.disable(); });
  return { server, listen: () => new Promise((resolve) => server.listen({ port, host: '127.0.0.1', backlog: 10000 }, resolve)), close: () => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const options = {};
  for (let index = 2; index < process.argv.length; index += 2) { const key = { '--port': 'port', '--tps': 'tps', '--ttft-ms': 'ttftMs', '--tokens': 'tokenCount' }[process.argv[index]]; if (!key) throw new Error(`Unknown argument ${process.argv[index]}`); options[key] = Number(process.argv[index + 1]); }
  const mock = createMockUpstream(options);
  await mock.listen();
  console.log(JSON.stringify({ localMock: true, pid: process.pid, port: options.port ?? 18100, tps: options.tps ?? 50, ttftMs: options.ttftMs ?? 100, tokenCount: options.tokenCount ?? 64 }));
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => void mock.close());
}
