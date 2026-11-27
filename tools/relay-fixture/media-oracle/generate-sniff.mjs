import fs from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const directory = fileURLToPath(new URL('.', import.meta.url));
const samples = [
  ['empty', Buffer.alloc(0)], ['html', Buffer.from(' \r\n<!DOCTYPE HTML><p>Hello</p>')], ['xml', Buffer.from('  <?xml version="1.0"?><item/>')], ['utf8-bom', Buffer.from([0xef,0xbb,0xbf,65,66])], ['utf16le-bom', Buffer.from([0xff,0xfe,65,0,66,0])],
  ['png-header', Buffer.from('89504e470d0a1a0a0000000d49484452','hex')], ['gif-header', Buffer.from('GIF89a')], ['jpeg-header', Buffer.from([0xff,0xd8,0xff,0xe0])], ['webp-header', Buffer.from('RIFF\x00\x00\x00\x00WEBPVP8 ')],
  ['wav-header', Buffer.from('RIFF\x00\x00\x00\x00WAVEfmt ')], ['aiff-header', Buffer.from('FORM\x00\x00\x00\x00AIFF')], ['mp3-id3', Buffer.from('ID3\x04\x00\x00')], ['midi-header', Buffer.from('MThd\x00\x00\x00\x06')],
  ['mp4-header', Buffer.from('000000186674797069736f6d0000000069736f6d6d703432','hex')], ['webm-header', Buffer.from([0x1a,0x45,0xdf,0xa3,0x93,0x42,0x82,0x84,0x77,0x65,0x62,0x6d])], ['ogg-header', Buffer.from('OggS\x00\x02')],
  ['zip-header', Buffer.from([0x50,0x4b,0x03,0x04])], ['pdf-header', Buffer.from('%PDF-1.4')], ['woff-header', Buffer.from('wOFF\x00\x00')], ['woff2-header', Buffer.from('wOF2\x00\x00')], ['ttf-header', Buffer.from([0,1,0,0])], ['otf-header', Buffer.from('OTTO')], ['wasm-header', Buffer.from([0,0x61,0x73,0x6d,1,0,0,0])],
  ['text-control-escape', Buffer.from([65,0x1b,66])], ['text-control-null', Buffer.from([65,0,66])], ['utf8-text', Buffer.from('你好 世界 😀')], ['heic-header', Buffer.from('0000001466747970686569630000000068656963','hex')],
];
const inputs = samples.map((sample) => ({ kind: 'sniff', data: sample[1].toString('base64') }));
const stdout = execFileSync(`${directory}media-oracle.exe`, { input: inputs.map((input) => JSON.stringify(input)).join('\n') + '\n', encoding: 'utf8', windowsHide: true });
const outputs = stdout.trim().split(/\r?\n/).map(JSON.parse);
const rows = samples.map((sample, index) => ({ name: sample[0], input: inputs[index], expected: outputs[index] }));
await fs.writeFile(`${directory}sniff-matrix.json`, `${JSON.stringify(rows, null, 2)}\n`);
console.log(JSON.stringify({ cases: rows.length, output: `${directory}sniff-matrix.json` }));
