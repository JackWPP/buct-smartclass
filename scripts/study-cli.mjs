#!/usr/bin/env node
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { runStudyCli } = require('../desktop/src/study-cli.js');

process.exitCode = await runStudyCli(process.argv.slice(2));
