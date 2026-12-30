#!/usr/bin/env node
import path from 'node:path';
import process from 'node:process';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

if (process.argv.includes('--help')) {
  console.log([
    '使用隔离的合成课程捕获纸墨版图库源图。',
    '用法：node scripts/capture-docs.mjs',
    '该入口与 scripts/capture-promo.mjs 等价，不连接校园账号，不读取会话或 Cookie。',
    '输出：docs/assets/promo/sources/*.png 与 summary.json。',
    '生成后仍需逐张检查裁切、文字和隐私信息。',
  ].join('\n'));
  process.exit(0);
}

// 旧的 capture-docs.mjs 会连接真实公开课程并捕获经典 UI。纸墨图库统一走
// 无账号的合成管线，避免文档维护者误用本机会话或把真实课堂画面带入仓库。
const code = await new Promise((resolve, reject) => {
  const child = spawn(process.execPath, [path.join(root, 'scripts', 'capture-promo.mjs')], {
    cwd: root, stdio: 'inherit', windowsHide: true,
  });
  child.once('error', reject);
  child.once('exit', (status) => resolve(status ?? 1));
});
if (code !== 0) process.exitCode = code;
