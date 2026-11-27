import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createOracle } from './oracle.mjs';

const directory = fileURLToPath(new URL('.', import.meta.url));
const protocols = ['chat', 'responses', 'claude', 'gemini'];
const options = { model: 'target', id: 'oracle', created: 0, include_usage: true, emit_sequence_number: true, normalize_volatile: true, claude_default_max_tokens: 4096, gemini_supports_json_schema: true, gemini_safety: '' };
const requests = {
  chat: { model: 'source', max_tokens: 64, temperature: 0, top_p: 0, stream: true, messages: [{ role: 'system', content: 'System instruction' }, { role: 'user', content: 'Hello' }] },
  responses: { model: 'source', max_output_tokens: 64, temperature: 0, top_p: 0, stream: true, instructions: 'System instruction', input: 'Hello', store: false, parallel_tool_calls: false },
  claude: { model: 'source', max_tokens: 64, temperature: 0, top_p: 0, stream: true, system: 'System instruction', messages: [{ role: 'user', content: 'Hello' }] },
  gemini: { contents: [{ role: 'user', parts: [{ text: 'Hello' }] }], systemInstruction: { parts: [{ text: 'System instruction' }] }, generationConfig: { maxOutputTokens: 64, temperature: 0, topP: 0 } },
};
const chatUsage = { prompt_tokens: 16, completion_tokens: 2, total_tokens: 18, prompt_tokens_details: { cached_tokens: 4 } };
const responsesUsage = { input_tokens: 16, output_tokens: 2, total_tokens: 18, input_tokens_details: { cached_tokens: 4 } };
const claudeUsage = { input_tokens: 12, output_tokens: 2, cache_read_input_tokens: 4 };
const geminiUsage = { promptTokenCount: 16, candidatesTokenCount: 2, totalTokenCount: 18, cachedContentTokenCount: 4 };
const responses = {
  chat: { id: 'oracle', model: 'source', created: 0, object: 'chat.completion', choices: [{ index: 0, message: { role: 'assistant', content: 'Hello' }, finish_reason: 'stop' }], usage: chatUsage },
  responses: { id: 'oracle', model: 'source', created_at: 0, object: 'response', status: 'completed', output: [{ id: 'oracle_msg', type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: 'Hello', annotations: [] }] }], usage: responsesUsage },
  claude: { id: 'oracle', model: 'source', type: 'message', role: 'assistant', content: [{ type: 'text', text: 'Hello' }], stop_reason: 'end_turn', usage: claudeUsage },
  gemini: { candidates: [{ index: 0, content: { role: 'model', parts: [{ text: 'Hello' }] }, finishReason: 'STOP' }], usageMetadata: geminiUsage },
};
const streams = {
  chat: [{ id: 'oracle', model: 'source', created: 0, choices: [{ index: 0, delta: { role: 'assistant', content: 'Hello' } }] }, { id: 'oracle', model: 'source', created: 0, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage: chatUsage }],
  responses: [{ type: 'response.created', response: { ...responses.responses, status: 'in_progress', output: [], usage: null } }, { type: 'response.output_item.added', output_index: 0, item: { id: 'oracle_msg', type: 'message', role: 'assistant', status: 'in_progress', content: [] } }, { type: 'response.output_text.delta', output_index: 0, content_index: 0, item_id: 'oracle_msg', delta: 'Hello' }, { type: 'response.completed', response: responses.responses }],
  claude: [{ type: 'message_start', message: { id: 'oracle', model: 'source', role: 'assistant', usage: { ...claudeUsage, output_tokens: 0 } } }, { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }, { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Hello' } }, { type: 'content_block_stop', index: 0 }, { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 2 } }, { type: 'message_stop' }],
  gemini: [{ candidates: [{ index: 0, content: { role: 'model', parts: [{ text: 'Hello' }] } }] }, { candidates: [{ index: 0, content: { role: 'model', parts: [] }, finishReason: 'STOP' }], usageMetadata: geminiUsage }],
};
const oracle = createOracle();
try {
  const rows = [];
  for (const from of protocols) {
    for (const to of protocols) {
      if (from === to) continue;
      for (const kind of ['request', 'response', 'stream']) {
        const input = { kind, from, to, options, ...(kind === 'request' ? { request: requests[from] } : kind === 'response' ? { response: responses[from] } : { streamchunks: streams[from] }) };
        const expected = await oracle.convert(input);
        rows.push({ name: `${kind}-${from}-to-${to}`, input, expected });
      }
    }
  }
  assert.equal(rows.length, 36);
  await fs.writeFile(`${directory}basic-matrix.json`, `${JSON.stringify(rows, null, 2)}\n`);
  console.log(JSON.stringify({ cases: rows.length, conversionSucceeded: rows.filter((row) => row.expected.ok).length, errors: rows.filter((row) => !row.expected.ok).map((row) => ({ name: row.name, error: row.expected.error })), output: `${directory}basic-matrix.json` }));
} finally { await oracle.close(); }
