import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createOracle } from './oracle.mjs';

const directory = fileURLToPath(new URL('.', import.meta.url));
const protocols = ['chat', 'responses', 'claude', 'gemini'];
const options = { id: 'oracle', model: 'target', created: 0, include_usage: true, emit_sequence_number: true, normalize_volatile: true, estimate_prompt_tokens: 16, claude_default_max_tokens: 4096 };
const chatUsage = { prompt_tokens: 20, completion_tokens: 7, total_tokens: 27, prompt_tokens_details: { cached_tokens: 5, cached_creation_tokens: 3 }, completion_tokens_details: { reasoning_tokens: 2 }, claude_cache_creation_5_m_tokens: 2, claude_cache_creation_1_h_tokens: 1 };
const responsesUsage = { input_tokens: 20, output_tokens: 7, total_tokens: 27, input_tokens_details: { cached_tokens: 5 }, output_tokens_details: { reasoning_tokens: 2 } };
const claudeUsage = { input_tokens: 12, output_tokens: 7, cache_read_input_tokens: 5, cache_creation_input_tokens: 3, cache_creation: { ephemeral_5m_input_tokens: 2, ephemeral_1h_input_tokens: 1 } };
const geminiUsage = { promptTokenCount: 20, candidatesTokenCount: 5, thoughtsTokenCount: 2, totalTokenCount: 27, cachedContentTokenCount: 5, promptTokensDetails: [{ modality: 'TEXT', tokenCount: 17 }, { modality: 'IMAGE', tokenCount: 3 }], candidatesTokensDetails: [{ modality: 'TEXT', tokenCount: 5 }] };
const toolCalls = [{ id: 'call_a', type: 'function', function: { name: 'weather', arguments: '{"city":"Paris"}' } }, { id: 'call_b', type: 'function', function: { name: 'clock', arguments: '{"zone":"UTC"}' } }];
const chatResponse = (finish = 'tool_calls') => ({ id: 'oracle', object: 'chat.completion', created: 0, model: 'source', choices: [{ index: 0, message: { role: 'assistant', content: 'Result text', reasoning_content: 'Reasoning text', tool_calls: toolCalls }, finish_reason: finish }], usage: chatUsage });
const responsesResponse = (status = 'completed') => ({ id: 'oracle', object: 'response', created_at: 0, model: 'source', status, output: [{ id: 'reasoning_1', type: 'reasoning', summary: [{ type: 'summary_text', text: 'Reasoning text' }] }, { id: 'msg_1', type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: 'Result text', annotations: [] }] }, { id: 'call_item_a', type: 'function_call', call_id: 'call_a', name: 'weather', arguments: '{"city":"Paris"}', status: 'completed' }, { id: 'call_item_b', type: 'function_call', call_id: 'call_b', name: 'clock', arguments: '{"zone":"UTC"}', status: 'completed' }], usage: responsesUsage });
const claudeResponse = (reason = 'tool_use') => ({ id: 'oracle', type: 'message', model: 'source', role: 'assistant', content: [{ type: 'thinking', thinking: 'Reasoning text', signature: 'sig-local' }, { type: 'text', text: 'Result text' }, { type: 'tool_use', id: 'call_a', name: 'weather', input: { city: 'Paris' } }, { type: 'tool_use', id: 'call_b', name: 'clock', input: { zone: 'UTC' } }], stop_reason: reason, usage: claudeUsage });
const geminiResponse = (reason = 'STOP') => ({ candidates: [{ index: 0, content: { role: 'model', parts: [{ text: 'Reasoning text', thought: true }, { text: 'Result text' }, { functionCall: { id: 'call_a', name: 'weather', args: { city: 'Paris' } }, thoughtSignature: 'sig-local' }, { functionCall: { id: 'call_b', name: 'clock', args: { zone: 'UTC' } } }] }, finishReason: reason }], usageMetadata: geminiUsage });
const samples = [];
for (const [from, response] of [['chat', chatResponse()], ['responses', responsesResponse()], ['claude', claudeResponse()], ['gemini', geminiResponse()]]) samples.push({ name: 'tools-reasoning-cache', from, kind: 'response', response });
samples.push({ name: 'length-stop', from: 'chat', kind: 'response', response: chatResponse('length') });
samples.push({ name: 'content-filter-stop', from: 'chat', kind: 'response', response: chatResponse('content_filter') });
samples.push({ name: 'refusal-annotations', from: 'chat', kind: 'response', response: { ...chatResponse('stop'), choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: '', refusal: 'Refused safely', annotations: [{ type: 'url_citation', url_citation: { start_index: 0, end_index: 4, title: 'Local citation', url: 'https://example.test' } }] } }] } });
samples.push({ name: 'incomplete-length', from: 'responses', kind: 'response', response: { ...responsesResponse('incomplete'), incomplete_details: { reason: 'max_output_tokens' } } });
samples.push({ name: 'custom-tool', from: 'responses', kind: 'response', response: { ...responsesResponse(), output: [{ type: 'custom_tool_call', id: 'custom_1', call_id: 'call_custom', name: 'apply_patch', input: '*** Begin Patch\n*** End Patch', status: 'completed' }] } });
samples.push({ name: 'max-tokens-stop', from: 'claude', kind: 'response', response: claudeResponse('max_tokens') });
samples.push({ name: 'max-tokens-stop', from: 'gemini', kind: 'response', response: geminiResponse('MAX_TOKENS') });
samples.push({ name: 'safety-stop', from: 'gemini', kind: 'response', response: geminiResponse('SAFETY') });

const chatStream = [{ id: 'oracle', model: 'source', choices: [{ index: 0, delta: { role: 'assistant', reasoning_content: 'Reasoning ' } }] }, { id: 'oracle', model: 'source', choices: [{ index: 0, delta: { reasoning_content: 'text', content: 'Result text', tool_calls: [{ index: 0, id: 'call_a', type: 'function', function: { name: 'weather', arguments: '{"city":' } }, { index: 1, id: 'call_b', type: 'function', function: { name: 'clock', arguments: '{"zone":' } }] } }] }, { id: 'oracle', model: 'source', choices: [{ index: 0, delta: { tool_calls: [{ index: 1, function: { arguments: '"UTC"}' } }, { index: 0, function: { arguments: '"Paris"}' } }] } }] }, { id: 'oracle', model: 'source', choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }], usage: chatUsage }];
samples.push({ name: 'fragmented-parallel-tool-reasoning', from: 'chat', kind: 'stream', streamchunks: chatStream });
samples.push({ name: 'length-terminal', from: 'chat', kind: 'stream', streamchunks: [{ id: 'oracle', model: 'source', choices: [{ index: 0, delta: { content: 'Partial' } }] }, { id: 'oracle', model: 'source', choices: [{ index: 0, delta: {}, finish_reason: 'length' }], usage: chatUsage }] });
samples.push({ name: 'refusal-stream', from: 'chat', kind: 'stream', streamchunks: [{ id: 'oracle', model: 'source', choices: [{ index: 0, delta: { role: 'assistant', refusal: 'Refused safely' } }] }, { id: 'oracle', model: 'source', choices: [{ index: 0, delta: {}, finish_reason: 'content_filter' }], usage: chatUsage }] });
samples.push({ name: 'terminal-only-output', from: 'responses', kind: 'stream', streamchunks: [{ type: 'response.completed', response: responsesResponse() }] });
samples.push({ name: 'fragmented-tool', from: 'responses', kind: 'stream', streamchunks: [{ type: 'response.created', response: { ...responsesResponse(), status: 'in_progress', output: [], usage: null } }, { type: 'response.output_item.added', output_index: 0, item: { id: 'call_item_a', type: 'function_call', call_id: 'call_a', name: 'weather', arguments: '', status: 'in_progress' } }, { type: 'response.function_call_arguments.delta', output_index: 0, item_id: 'call_item_a', delta: '{"city":' }, { type: 'response.function_call_arguments.delta', output_index: 0, item_id: 'call_item_a', delta: '"Paris"}' }, { type: 'response.completed', response: { ...responsesResponse(), output: [responsesResponse().output[2]] } }] });
samples.push({ name: 'custom-tool-terminal', from: 'responses', kind: 'stream', streamchunks: [{ type: 'response.completed', response: samples.find((sample) => sample.name === 'custom-tool').response }] });
samples.push({ name: 'incomplete-terminal', from: 'responses', kind: 'stream', streamchunks: [{ type: 'response.incomplete', response: samples.find((sample) => sample.name === 'incomplete-length').response }] });
const claudeStream = [{ type: 'message_start', message: { id: 'oracle', model: 'source', usage: { ...claudeUsage, output_tokens: 0 } } }, { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } }, { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'Reasoning text' } }, { type: 'content_block_stop', index: 0 }, { type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 'call_a', name: 'weather', input: {} } }, { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '{"city":' } }, { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '"Paris"}' } }, { type: 'content_block_stop', index: 1 }, { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 7 } }, { type: 'message_stop' }];
samples.push({ name: 'tool-thinking-cache', from: 'claude', kind: 'stream', streamchunks: claudeStream });
samples.push({ name: 'atomic-tool-thought', from: 'gemini', kind: 'stream', streamchunks: [{ candidates: [{ index: 0, content: geminiResponse().candidates[0].content }] }, { candidates: [{ index: 0, content: { role: 'model', parts: [] }, finishReason: 'STOP' }], usageMetadata: geminiUsage }] });
samples.push({ name: 'grounding-code-annotations', from: 'gemini', kind: 'response', response: { ...geminiResponse(), candidates: [{ ...geminiResponse().candidates[0], groundingMetadata: { webSearchQueries: ['local query'], groundingChunks: [{ web: { uri: 'https://example.test', title: 'Local title' } }] }, content: { role: 'model', parts: [{ text: 'Result text' }, { executableCode: { language: 'PYTHON', code: 'print(1)' } }, { codeExecutionResult: { outcome: 'OUTCOME_OK', output: '1' } }] } }] } });
samples.push({ name: 'native-error-event', from: 'claude', kind: 'stream', streamchunks: [{ type: 'error', error: { type: 'overloaded_error', message: 'Local overloaded' } }] });
const oracle = createOracle();
try {
  const rows = [];
  for (const sample of samples) {
    for (const to of protocols) {
      if (sample.from === to) continue;
      const { name, ...payload } = sample;
      const input = { ...payload, to, options };
      const expected = await oracle.convert(input);
      rows.push({ name: `${sample.kind}-${sample.from}-to-${to}-${name}`, input, expected });
    }
  }
  await fs.writeFile(`${directory}rich-response-matrix.json`, `${JSON.stringify(rows, null, 2)}\n`);
  console.log(JSON.stringify({ rows: rows.length, succeeded: rows.filter((row) => row.expected.ok).length, errors: rows.filter((row) => !row.expected.ok).map((row) => ({ name: row.name, error: row.expected.error })), output: `${directory}rich-response-matrix.json` }));
} finally { await oracle.close(); }
