// Runs the same scenario on the oldest and newest supported Electron, in parallel.
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const TIMEOUT_MS = 120_000;
await mkdir('test/output', { recursive: true });

async function run(name) {
  const userData = await mkdtemp(path.join(os.tmpdir(), 'print-preview-e2e-'));
  const env = { ...process.env, E2E_USER_DATA: userData, TEMP: userData, TMP: userData, TMPDIR: userData, E2E_OUTPUT: path.resolve('test/output', name) };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(require(name), ['test/e2e-main.cjs'], { env });
  let output = '';
  child.stdout.on('data', (data) => (output += data));
  child.stderr.on('data', (data) => (output += data));
  const timer = setTimeout(() => {
    output += '\nTimed out\n';
    child.kill();
  }, TIMEOUT_MS);
  const code = await new Promise((resolve) => child.once('exit', resolve));
  clearTimeout(timer);
  await rm(userData, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(() => {});
  console.log(`\n=== ${name} (exit ${code}) ===\n${output.trim()}`);
  return code === 0;
}

const results = await Promise.all(['electron-34', 'electron'].map(run));
process.exit(results.every(Boolean) ? 0 : 1);
