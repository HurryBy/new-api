import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createMockUpstream } from './mock-upstream.mjs';
import { conversation, assertLocalUrl } from './client.mjs';
import { protocols } from './protocols.mjs';

test('all native streams preserve exact synthetic token sequence, usage and terminal', async () => {
  const mock = createMockUpstream({ port: 0, tokenCount: 8, ttftMs: 30, tps: 100 });
  await mock.listen();
  const baseUrl = `http://127.0.0.1:${mock.server.address().port}`;
  try {
    for (const protocol of protocols) {
      const result = await conversation({ baseUrl, protocol, tokenCount: 8 });
      assert.equal(result.complete, true, `${protocol}: ${result.error}`);
      assert.equal(result.observedTokens, 8);
      assert.equal(result.usageOutputTokens, 8);
      assert.equal(result.terminal, true);
      assert.equal(result.tokenArrivalMs.length, 8);
      assert.ok(result.ttftMs >= 25, 'role and metadata must not be counted as first content');
      assert.ok(result.conversationTps > 0);
    }
    const stats = await fetch(`${baseUrl}/__bench/stats`).then((response) => response.json());
    assert.equal(stats.records.length, 4);
    assert.ok(stats.records.every((record) => record.emitted === 8 && !record.aborted));
    assert.ok(stats.records.every((record) => record.achievedTps > 0 && record.maxSlippageMs >= 0));
  } finally { await mock.close(); }
});

test('SSE framing across packets and multiple markers per content event retains counts', async () => {
  const server = http.createServer((request, response) => {
    response.writeHead(200, { 'Content-Type': 'text/event-stream' });
    response.write('data: {"choices":[{"delta":{"role":"assistant"}}]}\r\n\r\n');
    response.write('data: {"choices":[{"delta":{"con');
    response.end('tent":"|000001||000002|"}}]}\r\n\r\ndata: {"choices":[],"usage":{"completion_tokens":2}}\r\n\r\ndata: [DONE]\r\n\r\n');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const result = await conversation({ baseUrl: `http://127.0.0.1:${server.address().port}`, protocol: 'chat', tokenCount: 2 });
    assert.equal(result.complete, true, result.error);
    assert.equal(result.observedTokens, 2);
    assert.equal(result.contentFrameCount, 1);
    assert.equal(result.itl.p50, 0);
  } finally { await new Promise((resolve) => server.close(resolve)); }
});

test('incomplete, duplicate, wrong-usage and failed streams cannot report success', async () => {
  for (const { sequence, usage, terminal } of [
    { sequence: '|000001|', usage: 2, terminal: true },
    { sequence: '|000001||000001|', usage: 2, terminal: true },
    { sequence: '|000001||000002|', usage: 3, terminal: true },
    { sequence: '|000001||000002|', usage: 2, terminal: false },
  ]) {
    const server = http.createServer((request, response) => {
      response.writeHead(200, { 'Content-Type': 'text/event-stream' });
      response.end(`data: ${JSON.stringify({ choices: [{ delta: { content: sequence } }] })}\n\ndata: ${JSON.stringify({ usage: { completion_tokens: usage } })}\n\n${terminal ? 'data: [DONE]\n\n' : ''}`);
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const result = await conversation({ baseUrl: `http://127.0.0.1:${server.address().port}`, protocol: 'chat', tokenCount: 2 });
      assert.equal(result.complete, false);
      assert.ok(result.error);
    } finally { await new Promise((resolve) => server.close(resolve)); }
  }
});

test('benchmark never allows paid remote endpoints', () => {
  assert.throws(() => assertLocalUrl('https://api.openai.com/v1'), /only local/);
  assert.throws(() => assertLocalUrl('http://192.168.1.1'), /only local/);
  assert.doesNotThrow(() => assertLocalUrl('http://127.0.0.1:18100'));
});

test('native comparison rejects successful fallback and accepts verified Rust route', async () => {
  for (const route of [undefined, 'rust']) {
    const server = http.createServer((request, response) => {
      response.writeHead(200, { 'Content-Type': 'text/event-stream', ...(route ? { 'x-newapi-native-route': route } : {}) });
      response.end('data: {"choices":[{"delta":{"content":"|000001||000002|"}}]}\n\ndata: {"usage":{"completion_tokens":2}}\n\ndata: [DONE]\n\n');
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const result = await conversation({ baseUrl: `http://127.0.0.1:${server.address().port}`, protocol: 'chat', tokenCount: 2, requiredNativeRoute: 'rust' });
      assert.equal(result.complete, route === 'rust');
      assert.equal(result.nativeRoute, route ?? null);
    } finally { await new Promise((resolve) => server.close(resolve)); }
  }
});
