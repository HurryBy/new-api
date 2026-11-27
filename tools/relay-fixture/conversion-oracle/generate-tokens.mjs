import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createOracle } from './oracle.mjs';

const directory = fileURLToPath(new URL('.', import.meta.url));
const models = ['gpt-4o-mini', 'gpt-4', 'o3', 'claude-sonnet-4-20250514', 'claude-opus-4-7', 'claude-fable-5', 'gemini-2.0-flash', 'qwen3-unknown'];
const texts = [
  { name: 'empty', text: '' },
  { name: 'ordinary-english', text: 'The relay forwards one conversation and preserves the exact upstream usage.' },
  { name: 'latin-word-number-runs', text: 'HTTPRequest123v2 XMLParser SHA256Counter20261023 request_id42.' },
  { name: 'long-letters', text: 'SupercalifragilisticexpialidociousPneumonoultramicroscopicsilicovolcanoconiosis' },
  { name: 'urls-identifiers', text: 'POST https://api.example.test/v1/chat/completions?model=gpt-4o&max_tokens=4096#usage\nuser@host.test:443; token_key: value' },
  { name: 'cjk-mixed', text: '你好，世界！轉發請求を保持します。한국어 토큰 수와 English 混合 123。' },
  { name: 'emoji-joiners', text: '👩‍💻 🚀 😀👍🏽 ❤️ 🇨🇳 🏳️‍🌈' },
  { name: 'whitespace', text: ' leading  spaces\tbetween\r\nlines\nand\u00a0no-break\u2009thin\u3000ideographic ' },
  { name: 'math-symbols', text: '∑ α_i² = ∫₀^∞ e^(−x) dx; √2 ≈ 1.414 ≤ π ≠ ∂f/∂x ∈ ℝ' },
  { name: 'unicode-letter-digit-classes', text: 'é ç Straße Œ Ελληνικά Кириллица עברית العربية हिन्दी ١٢٣४५६Ⅳ²' },
  { name: 'control-and-mark', text: 'a\u0000b\u001fc\u0301 cafe\u0301 \u200bzero-width \ufeffbom' },
  { name: 'code-structured', text: 'fn main() { let x = 123_456; println!("Hello {}", x); }\n{"usage":{"input_tokens":16,"output_tokens":64},"stream":false}' },
  { name: 'letter-1023-byte-run', text: 'a'.repeat(1023) },
  { name: 'letter-1025-byte-run', text: 'a'.repeat(1025) },
  { name: 'cjk-over1024-byte-run', text: '你好'.repeat(400) },
  { name: 'number-over1024-byte-run', text: '1234567890'.repeat(120) },
  { name: 'ascii-vertical-tab-form-feed', text: 'left\u000bright\u000cpage\v'.repeat(100) },
  { name: 'literal-special-token-spellings', text: '<|endoftext|><|im_start|>user<|im_sep|>Hello<|im_end|><|fim_prefix|>quoted literals' },
  { name: 'han-compatibility-and-extension', text: '漢字\u3007\u2f00\uf900\ufa0e𠀀𰀀々〆㐀' },
  { name: 'combining-and-regional-indicators', text: 'e\u0301 A\u20dd a\u035f\u0308 🇦🇧🇨🇩 1️⃣🏴‍☠️' },
];
const oracle = createOracle();
try {
  const rows = [];
  for (const model of models) {
    for (const text of texts) {
      const input = { kind: 'tokens', options: { model }, text: text.text };
      const expected = await oracle.convert(input);
      assert.equal(expected.ok, true);
      rows.push({ name: `${model}-${text.name}`, input, expected });
    }
  }
  await fs.writeFile(`${directory}tokens-matrix.json`, `${JSON.stringify(rows, null, 2)}\n`);
  console.log(JSON.stringify({ models: models.length, textCases: texts.length, rows: rows.length, output: `${directory}tokens-matrix.json` }));
} finally { await oracle.close(); }
