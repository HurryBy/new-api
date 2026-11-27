import fs from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const directory = fileURLToPath(new URL('.', import.meta.url));
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a2WQAAAAASUVORK5CYII=';
const models = ['gpt-5.5', 'claude-opus-4-7', 'gemini-3.5-flash'];
const requests = {
  chat: { model: 'source', messages: [{ role: 'user', content: [{ type: 'text', text: 'Count images and media' }, { type: 'image_url', image_url: { url: `data:image/png;base64,${png}`, detail: 'high' } }, { type: 'input_audio', input_audio: { data: 'UklGRgAAAAA=', format: 'wav' } }, { type: 'file', file: { filename: 'local.pdf', file_data: 'data:application/pdf;base64,JVBERi0xLjQ=' } }] }], max_tokens: 64 },
  responses: { model: 'source', input: [{ role: 'user', content: [{ type: 'input_text', text: 'Count images and media' }, { type: 'input_image', image_url: `data:image/png;base64,${png}`, detail: 'high' }, { type: 'input_file', file_url: 'data:application/pdf;base64,JVBERi0xLjQ=' }] }], max_output_tokens: 64 },
  claude: { model: 'source', messages: [{ role: 'user', content: [{ type: 'text', text: 'Count images and media' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: png } }, { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: 'JVBERi0xLjQ=' } }] }], max_tokens: 64 },
  gemini: { contents: [{ role: 'user', parts: [{ text: 'Count images and media' }, { inlineData: { mimeType: 'image/png', data: png } }, { inlineData: { mimeType: 'audio/wav', data: 'UklGRgAAAAA=' } }, { inlineData: { mimeType: 'application/pdf', data: 'JVBERi0xLjQ=' } }] }], generationConfig: { maxOutputTokens: 64, mediaResolution: 'MEDIA_RESOLUTION_HIGH' } },
};
const rows = [];
for (const protocol of Object.keys(requests)) for (const model of models) for (const measure of [true, false]) {
  const input = { kind: 'count_request', protocol, model, request: requests[protocol], request_body: JSON.stringify(requests[protocol]), stream: measure, get_media: measure, get_media_nonstream: false };
  rows.push({ name: `${protocol}-${model}-${measure ? 'measure-stream' : 'skip-size-nonstream'}`, input });
}
const stdout = execFileSync(`${directory}media-oracle.exe`, { input: rows.map((row) => JSON.stringify(row.input)).join('\n') + '\n', encoding: 'utf8', windowsHide: true, maxBuffer: 4 * 1024 * 1024 });
const outputs = stdout.trim().split(/\r?\n/).filter((line) => line.startsWith('{')).map((line) => JSON.parse(line));
rows.forEach((row, index) => { row.expected = outputs[index]; });
await fs.writeFile(`${directory}request-media-tokens-matrix.json`, `${JSON.stringify(rows, null, 2)}\n`);
console.log(JSON.stringify({ rows: rows.length, succeeded: outputs.filter((output) => output.ok).length, output: `${directory}request-media-tokens-matrix.json` }));
