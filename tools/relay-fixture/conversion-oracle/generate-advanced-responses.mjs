import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createOracle } from './oracle.mjs';

const directory = fileURLToPath(new URL('.', import.meta.url));
const options = { id: 'oracle', model: 'target', created: 0, include_usage: true, emit_sequence_number: true, normalize_volatile: true };
const protocols = ['chat', 'responses', 'claude', 'gemini'];
const samples = [];
const geminiFrame = (call, terminal = false) => ({ candidates: [{ index: 0, content: { role: 'model', parts: [{ functionCall: call }] }, ...(terminal ? { finishReason: 'STOP' } : {}) }], ...(terminal ? { usageMetadata: { promptTokenCount: 16, candidatesTokenCount: 5, totalTokenCount: 21 } } : {}) });
for (const [name, path] of [['array-index4095', '$.items[4095].value'], ['array-index4096', '$.items[4096].value'], ['single-quoted-unicode', "$['城市'][0]['天气']"], ['double-quoted-unicode', '$["城市"][0]["天气"]']]) {
  samples.push({ name: `gemini-partial-${name}`, from: 'gemini', kind: 'stream', streamchunks: [geminiFrame({ id: 'call_a', name: 'weather', partialArgs: [{ jsonPath: path, stringValue: '晴' }], willContinue: true }), geminiFrame({ id: 'call_a', name: 'weather', partialArgs: [{ jsonPath: path, stringValue: '天' }], willContinue: false }, true)] });
}
samples.push({ name: 'gemini-partial-mixed-values', from: 'gemini', kind: 'stream', streamchunks: [geminiFrame({ id: 'call_a', name: 'weather', partialArgs: [{ jsonPath: '$.temperature', numberValue: 0 }, { jsonPath: '$.enabled', boolValue: false }, { jsonPath: '$.nullable', nullValue: null }, { jsonPath: '$.text', stringValue: 'first' }], willContinue: true }), geminiFrame({ id: 'call_a', name: 'weather', partialArgs: [{ jsonPath: '$.text', stringValue: 'second' }], willContinue: false }, true)] });
samples.push({ name: 'gemini-partial-identity-change', from: 'gemini', kind: 'stream', streamchunks: [geminiFrame({ id: 'call_a', name: 'left', partialArgs: [{ jsonPath: '$.value', numberValue: 1 }], willContinue: true }), geminiFrame({ id: 'call_b', name: 'right', partialArgs: [{ jsonPath: '$.value', numberValue: 2 }], willContinue: false }, true)] });
const citation = { type: 'web_search_result_location', url: 'https://example.test/source', title: 'Local title', cited_text: '世界', encrypted_index: 'local-encrypted-index' };
samples.push({ name: 'claude-citation-unicode-json', from: 'claude', kind: 'response', response: { id: 'oracle', type: 'message', role: 'assistant', model: 'source', content: [{ type: 'text', text: '你好世界 😀', citations: [citation] }, { type: 'text', text: '再见', citations: [{ ...citation, cited_text: '再见' }] }], stop_reason: 'end_turn', usage: { input_tokens: 16, output_tokens: 5 } } });
samples.push({ name: 'claude-citation-start-delta', from: 'claude', kind: 'stream', streamchunks: [{ type: 'message_start', message: { id: 'oracle', model: 'source', usage: { input_tokens: 16, output_tokens: 0 } } }, { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '你好世界 😀', citations: [citation] } }, { type: 'content_block_delta', index: 0, delta: { type: 'citations_delta', citation: { ...citation, cited_text: '😀' } } }, { type: 'content_block_stop', index: 0 }, { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 5 } }, { type: 'message_stop' }] });
const grounding = { groundingChunks: [{ web: { uri: 'https://example.test/source', title: 'Local title' } }], groundingSupports: [{ segment: { startIndex: 0, endIndex: 12, text: '你好世界' }, groundingChunkIndices: [0], confidenceScores: [0.8] }] };
for (const late of [false, true]) {
  const text = { candidates: [{ index: 0, content: { role: 'model', parts: [{ text: '你好世界' }] }, ...(!late ? { groundingMetadata: grounding } : {}) }] };
  const end = { candidates: [{ index: 0, content: { role: 'model', parts: [] }, finishReason: 'STOP', ...(late ? { groundingMetadata: grounding } : {}) }], usageMetadata: { promptTokenCount: 16, candidatesTokenCount: 5, totalTokenCount: 21 } };
  samples.push({ name: `gemini-grounding-${late ? 'late' : 'same'}-chunk`, from: 'gemini', kind: 'stream', streamchunks: [text, end] });
}
samples.push({ name: 'responses-pending-arguments-before-item', from: 'responses', kind: 'stream', streamchunks: [{ type: 'response.function_call_arguments.delta', item_id: 'call_item', output_index: 0, delta: '{"city":' }, { type: 'response.output_item.added', output_index: 0, item: { id: 'call_item', type: 'function_call', call_id: 'call_a', name: 'weather', arguments: '', status: 'in_progress' } }, { type: 'response.function_call_arguments.delta', item_id: 'call_item', output_index: 0, delta: '"Paris"}' }, { type: 'response.completed', response: { id: 'oracle', model: 'source', status: 'completed', output: [{ type: 'function_call', id: 'call_item', call_id: 'call_a', name: 'weather', arguments: '{"city":"Paris"}', status: 'completed' }], usage: { input_tokens: 16, output_tokens: 5, total_tokens: 21 } } }] });
samples.push({ name: 'responses-multiple-reasoning-summaries', from: 'responses', kind: 'stream', streamchunks: [{ type: 'response.output_item.added', output_index: 0, item: { id: 'reasoning', type: 'reasoning', summary: [] } }, { type: 'response.reasoning_summary_text.delta', output_index: 0, item_id: 'reasoning', summary_index: 0, delta: 'First thought' }, { type: 'response.reasoning_summary_text.delta', output_index: 0, item_id: 'reasoning', summary_index: 1, delta: 'Second thought' }, { type: 'response.completed', response: { id: 'oracle', model: 'source', status: 'completed', output: [{ id: 'reasoning', type: 'reasoning', summary: [{ type: 'summary_text', text: 'First thought' }, { type: 'summary_text', text: 'Second thought' }] }], usage: { input_tokens: 16, output_tokens: 5, total_tokens: 21 } } }] });
const oracle = createOracle();
try {
  const rows = [];
  for (const sample of samples) {
    for (const to of protocols) {
      if (to === sample.from) continue;
      const { name, ...payload } = sample;
      const input = { ...payload, to, options };
      rows.push({ name: `${name}-to-${to}`, input, expected: await oracle.convert(input) });
    }
  }
  await fs.writeFile(`${directory}advanced-response-matrix.json`, `${JSON.stringify(rows, null, 2)}\n`);
  console.log(JSON.stringify({ rows: rows.length, succeeded: rows.filter((row) => row.expected.ok).length, errors: rows.filter((row) => !row.expected.ok).map((row) => ({ name: row.name, error: row.expected.error })), output: `${directory}advanced-response-matrix.json` }));
} finally { await oracle.close(); }
