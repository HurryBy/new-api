import fs from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import https from 'node:https';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const directory = path.join(root, '.local-tests/db-engines');
const archives = [
  { name: 'mysql-8.4.6-winx64.zip', url: 'https://cdn.mysql.com/archives/mysql-8.4/mysql-8.4.6-winx64.zip', length: 260772595 },
  { name: 'postgresql-17.6-1-windows-x64-binaries.zip', url: 'https://get.enterprisedb.com/postgresql/postgresql-17.6-1-windows-x64-binaries.zip', length: 329891687 },
];
await fs.mkdir(directory, { recursive: true });
for (const archive of archives) {
  const parts = Math.ceil(archive.length / (4 * 1024 * 1024));
  const partDirectory = path.join(directory, `${archive.name}.parts`);
  await fs.mkdir(partDirectory, { recursive: true });
  let next = 0;
  let complete = 0;
  await Promise.all(Array.from({ length: 8 }, async () => {
    while (next < parts) {
      const index = next++;
      const start = index * 4 * 1024 * 1024;
      const end = Math.min(archive.length - 1, start + 4 * 1024 * 1024 - 1);
      const filename = path.join(partDirectory, `${index}.part`);
      try { if ((await fs.stat(filename)).size === end - start + 1) { complete++; continue; } } catch {}
      let last;
      for (let attempt = 0; attempt < 4; attempt++) {
        try {
          await new Promise((resolve, reject) => {
            const request = https.get(archive.url, { headers: { Range: `bytes=${start}-${end}` } }, (response) => {
              if (response.statusCode !== 206) { response.resume(); reject(new Error(`Expected range206, received${response.statusCode}`)); return; }
              let bytes = 0;
              const output = createWriteStream(filename);
              response.on('data', (chunk) => { bytes += chunk.length; });
              response.on('error', reject); output.on('error', reject);
              output.on('finish', () => bytes === end - start + 1 ? resolve() : reject(new Error(`Incomplete range ${index}`)));
              response.pipe(output);
            });
            request.setTimeout(60000, () => request.destroy(new Error('Range timeout')));
            request.on('error', reject);
          });
          last = undefined; break;
        } catch (error) { last = error; }
      }
      if (last) throw last;
      complete++;
      if (complete % 8 === 0 || complete === parts) console.log(JSON.stringify({ archive: archive.name, completedParts: complete, parts }));
    }
  }));
  const file = await fs.open(path.join(directory, archive.name), 'w');
  try { for (let index = 0; index < parts; index++) { const buffer = await fs.readFile(path.join(partDirectory, `${index}.part`)); await file.write(buffer); } }
  finally { await file.close(); }
  console.log(JSON.stringify({ archive: archive.name, downloadedBytes: archive.length }));
}
