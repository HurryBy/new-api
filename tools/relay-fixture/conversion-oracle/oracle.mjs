import { spawn } from 'node:child_process';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

// One process handles all fixture rows; the Go converter resets per-row state.
export function createOracle() {
  const executable = fileURLToPath(new URL(process.platform === 'win32' ? './conversion-oracle.exe' : './conversion-oracle', import.meta.url));
  const child = spawn(executable, [], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  const pending = [];
  let stderr = '';
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  readline.createInterface({ input: child.stdout }).on('line', (line) => {
    const next = pending.shift();
    if (!next) return;
    try { next.resolve(JSON.parse(line)); } catch (error) { next.reject(error); }
  });
  child.on('error', (error) => { while (pending.length) pending.shift().reject(error); });
  child.on('exit', (code) => { while (pending.length) pending.shift().reject(new Error(`Go oracle exited ${code} with a pending conversion: ${stderr}`)); });
  return {
    convert(input) {
      return new Promise((resolve, reject) => {
        pending.push({ resolve, reject });
        child.stdin.write(`${JSON.stringify(input)}\n`, (error) => { if (error) reject(error); });
      });
    },
    async close() {
      child.stdin.end();
      if (child.exitCode !== null) return;
      await new Promise((resolve) => child.once('exit', resolve));
    },
  };
}
