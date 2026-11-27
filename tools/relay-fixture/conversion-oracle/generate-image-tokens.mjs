import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createOracle } from './oracle.mjs';

const directory = fileURLToPath(new URL('.', import.meta.url));
const models = ['gpt-4o', 'gpt-4o-mini', 'gpt-4.1-mini', 'gpt-4.1-nano', 'gpt-5.2', 'gpt-5.4', 'gpt-5.5', 'gpt-5.6', 'gpt-6-sol', 'o4-mini', 'claude-opus-4-6', 'claude-opus-4-7', 'gemini-2.5-flash', 'gemini-3.5-flash', 'qwen3-unknown'];
const cases = [
  { name: 'unknown-default', width: 0, height: 0, detail: '' },
  { name: 'negative-unknown', width: -1, height: 1024, detail: 'auto' },
  { name: 'tiny-low', width: 1, height: 1, detail: 'low' },
  { name: 'square-high', width: 1024, height: 1024, detail: 'high' },
  { name: 'tile-boundary', width: 513, height: 512, detail: 'auto' },
  { name: 'short-side-boundary', width: 769, height: 2048, detail: 'high' },
  { name: 'patch-boundary', width: 33, height: 32, detail: 'original' },
  { name: 'panoramic', width: 65535, height: 31, detail: 'original' },
  { name: 'oversized-clamp', width: 1000000, height: 1000000, detail: 'original' },
  { name: 'gemini-low', width: 2048, height: 1024, detail: 'MEDIA_RESOLUTION_LOW' },
  { name: 'gemini-medium', width: 2048, height: 1024, detail: 'MEDIA_RESOLUTION_MEDIUM' },
  { name: 'gemini-high', width: 2048, height: 1024, detail: 'MEDIA_RESOLUTION_HIGH' },
  { name: 'gemini-ultra', width: 2048, height: 1024, detail: 'MEDIA_RESOLUTION_ULTRA_HIGH' },
];
const oracle = createOracle();
try {
  const rows = [];
  for (const model of models) for (const entry of cases) {
    const { name, ...image } = entry;
    const input = { kind: 'image_tokens', ...image, options: { model } };
    rows.push({ name: `${model}-${name}`, input, expected: await oracle.convert(input) });
  }
  await fs.writeFile(`${directory}image-tokens-matrix.json`, `${JSON.stringify(rows, null, 2)}\n`);
  console.log(JSON.stringify({ rows: rows.length, models: models.length, cases: cases.length, output: `${directory}image-tokens-matrix.json` }));
} finally { await oracle.close(); }
