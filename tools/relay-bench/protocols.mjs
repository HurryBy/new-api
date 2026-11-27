export const protocols = ['chat', 'responses', 'claude', 'gemini'];
export const models = { chat: 'gpt-4o-mini', responses: 'gpt-4o-mini', claude: 'claude-sonnet-4-20250514', gemini: 'gemini-2.0-flash' };
export const marker = (index) => `|${String(index).padStart(6, '0')}|`;

export function requestSpec(protocol, model = models[protocol], tokenCount = 64, stream = true) {
  const prompt = 'Reply with the benchmark synthetic token sequence.';
  switch (protocol) {
    case 'chat': return { path: '/v1/chat/completions', body: { model, messages: [{ role: 'user', content: prompt }], stream, max_tokens: tokenCount, ...(stream ? { stream_options: { include_usage: true } } : {}) } };
    case 'responses': return { path: '/v1/responses', body: { model, input: prompt, stream, max_output_tokens: tokenCount } };
    case 'claude': return { path: '/v1/messages', body: { model, messages: [{ role: 'user', content: prompt }], stream, max_tokens: tokenCount } };
    case 'gemini': return { path: `/v1beta/models/${encodeURIComponent(model)}:${stream ? 'streamGenerateContent?alt=sse' : 'generateContent'}`, body: { contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { maxOutputTokens: tokenCount } } };
    default: throw new Error(`Unsupported protocol ${protocol}`);
  }
}

export function streamText(protocol, data) {
  switch (protocol) {
    case 'chat': return (data.choices ?? []).map((choice) => choice.delta?.content ?? '').join('');
    case 'responses': return data.type === 'response.output_text.delta' ? (data.delta ?? '') : '';
    case 'claude': return data.type === 'content_block_delta' && data.delta?.type === 'text_delta' ? (data.delta.text ?? '') : '';
    case 'gemini': return (data.candidates ?? []).flatMap((candidate) => candidate.content?.parts ?? []).map((part) => part.text ?? '').join('');
    default: throw new Error(`Unsupported protocol ${protocol}`);
  }
}

export function streamUsage(protocol, data) {
  switch (protocol) {
    case 'chat': return data.usage?.completion_tokens;
    case 'responses': return data.response?.usage?.output_tokens;
    case 'claude': return data.usage?.output_tokens ?? data.message?.usage?.output_tokens;
    case 'gemini': return data.usageMetadata?.candidatesTokenCount;
  }
}

export function terminalEvent(protocol, data, raw) {
  switch (protocol) {
    case 'chat': return raw === '[DONE]';
    case 'responses': return data?.type === 'response.completed';
    case 'claude': return data?.type === 'message_stop';
    case 'gemini': return (data?.candidates ?? []).some((candidate) => candidate.finishReason === 'STOP');
  }
}

export function quantile(values, probability) {
  if (!values.length) return null;
  const sorted = values.slice().sort((a, b) => a - b);
  const index = (sorted.length - 1) * probability;
  const lower = Math.floor(index);
  return sorted[lower] + (sorted[Math.ceil(index)] - sorted[lower]) * (index - lower);
}

export function distribution(values) {
  const finite = values.filter(Number.isFinite);
  return { count: finite.length, mean: finite.length ? finite.reduce((sum, value) => sum + value, 0) / finite.length : null, p50: quantile(finite, 0.5), p90: quantile(finite, 0.9), p95: quantile(finite, 0.95), min: finite.length ? finite.reduce((lowest, value) => Math.min(lowest, value), Infinity) : null, max: finite.length ? finite.reduce((highest, value) => Math.max(highest, value), -Infinity) : null };
}
