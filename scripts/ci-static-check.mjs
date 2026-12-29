#!/usr/bin/env node
// Lightweight JavaScript syntax gate for CI.
// Runs Node's built-in `--check` only; no npm dependencies or ESLint install needed.
import { spawnSync } from 'node:child_process';
import { readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const skipDirectories = new Set(['node_modules', '.git']);

function collectFiles(target, extension) {
  let info;
  try {
    info = statSync(target);
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
  if (info.isFile()) return target.endsWith(extension) ? [target] : [];
  if (!info.isDirectory()) return [];

  const files = [];
  const entries = readdirSync(target, { withFileTypes: true }).sort((left, right) => left.name.localeCompare(right.name, 'en'));
  for (const entry of entries) {
    if (skipDirectories.has(entry.name)) continue;
    const child = path.join(target, entry.name);
    if (entry.isDirectory()) files.push(...collectFiles(child, extension));
    else if (entry.isFile() && entry.name.endsWith(extension)) files.push(child);
  }
  return files;
}

const files = new Set();
for (const root of ['desktop/main.js', 'desktop/preload.js', 'desktop/src', 'desktop/renderer', 'desktop/tests']) {
  for (const file of collectFiles(path.join(repoRoot, root), '.js')) files.add(file);
}
for (const file of collectFiles(path.join(repoRoot, 'scripts'), '.mjs')) files.add(file);

const ordered = [...files].sort();
if (ordered.length === 0) {
  console.error('No JavaScript files found to syntax-check.');
  process.exit(1);
}

let failed = 0;
for (const file of ordered) {
  const relative = path.relative(repoRoot, file).split(path.sep).join('/');
  console.log(`node --check ${relative}`);
  const result = spawnSync(process.execPath, ['--check', file], { cwd: repoRoot, stdio: 'inherit' });
  if (result.error) {
    console.error(`Unable to run node --check for ${relative}: ${result.error.message}`);
    failed += 1;
  } else if (result.status !== 0) {
    failed += 1;
  }
}

if (failed > 0) {
  console.error(`node --check failed for ${failed} of ${ordered.length} files.`);
  process.exit(1);
}
console.log(`node --check passed for ${ordered.length} files.`);
