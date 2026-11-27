import fs from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const directory = fileURLToPath(new URL('.', import.meta.url));
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a2WQAAAAASUVORK5CYII=';
const gif = 'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
const webp = 'UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA';
const jpeg = (await fs.readFile(`${directory}generated-fixture.jpg`)).toString('base64');
const box = (name, body) => { const value = Buffer.alloc(8 + body.length); value.writeUInt32BE(value.length); value.write(name, 4, 4, 'ascii'); body.copy(value, 8); return value; };
const ispe = Buffer.alloc(12); ispe.writeUInt32BE(640, 4); ispe.writeUInt32BE(480, 8);
const heic = Buffer.concat([box('ftyp', Buffer.from('heic\x00\x00\x00\x00heic')), box('ispe', ispe)]).toString('base64');
const nestedHeic = Buffer.concat([box('ftyp', Buffer.from('heic\x00\x00\x00\x00heic')), box('meta', Buffer.concat([Buffer.alloc(4), box('iprp', box('ipco', box('ispe', ispe)))]))]).toString('base64');
const samples = [
  { name: 'png-raw', input: { data: png, image: true } },
  { name: 'png-data-uri', input: { data: `data:image/png;base64,${png}`, image: true } },
  { name: 'png-truncated-header', input: { data: Buffer.from(png, 'base64').subarray(0, 33).toString('base64'), image: true } },
  { name: 'jpeg-generated', input: { data: jpeg, image: true } },
  { name: 'gif-raw', input: { data: gif, image: true } },
  { name: 'webp-header', input: { data: webp, image: true } },
  { name: 'heic-ispe', input: { data: heic, image: true } },
  { name: 'heic-nested-meta-ispe', input: { data: nestedHeic, image: true } },
  { name: 'heic-missing-ispe', input: { data: box('ftyp', Buffer.from('heic\x00\x00\x00\x00heic')).toString('base64'), image: true } },
  { name: 'pdf-data-uri', input: { data: 'data:application/pdf;base64,JVBERi0xLjQ=', image: true } },
  { name: 'wav-data-uri', input: { data: 'data:audio/wav;base64,UklGRgAAAAA=', image: false } },
  { name: 'text-data-uri', input: { data: 'data:text/plain;base64,aGVsbG8=', image: false } },
  { name: 'text-raw-no-mime', input: { data: 'aGVsbG8=', image: true } },
  { name: 'provided-mime-precedence', input: { data: `data:text/plain;base64,${png}`, mime: 'image/png', image: true } },
  { name: 'declared-image-nonimage', input: { data: 'aGVsbG8=', mime: 'image/jpeg', image: true } },
  { name: 'uri-without-base64-marker', input: { data: 'data:text/plain,aGVsbG8=', image: false } },
  { name: 'uri-invalid-header', input: { data: 'data:;base64,aGVsbG8=', image: false } },
  { name: 'empty', input: { data: '', image: true } },
  { name: 'invalid-base64', input: { data: '%%%', image: true } },
  { name: 'unpadded-base64', input: { data: 'aGVsbG8', image: false } },
  { name: 'base64-with-newline', input: { data: 'aGVs\nbG8=', image: false } },
  { name: 'base64-leading-space', input: { data: ' aGVsbG8=', image: false } },
  { name: 'remote-never-fetched', input: { data: 'https://example.invalid/image.png', image: true } },
];
const input = samples.map((sample) => JSON.stringify(sample.input)).join('\n') + '\n';
const stdout = execFileSync(`${directory}media-oracle.exe`, { input, encoding: 'utf8', windowsHide: true, maxBuffer: 4 * 1024 * 1024 });
const output = stdout.trim().split(/\r?\n/).map((line) => JSON.parse(line));
const fixtures = samples.map((sample, index) => ({ ...sample, expected: output[index] }));
await fs.writeFile(`${directory}media-matrix.json`, `${JSON.stringify(fixtures, null, 2)}\n`);
console.log(JSON.stringify({ cases: fixtures.length, loaded: output.filter((entry) => entry.ok).length, output: `${directory}media-matrix.json` }));
