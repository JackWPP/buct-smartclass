import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'
import { writeFileSync } from 'node:fs'
import { scrub } from './scrub.mjs'
const out = fileURLToPath(new URL('../renderer/course-library/app.js', import.meta.url))
const result = await build({
  absWorkingDir: fileURLToPath(new URL('.', import.meta.url)),
  entryPoints: ['src/course.jsx'], outfile: out,
  bundle: true, loader: { '.svg': 'dataurl' }, minify: true, write: false,
  platform: 'browser', format: 'iife', jsx: 'automatic', target: 'es2021',
  define: { 'process.env.NODE_ENV': '"production"' }, legalComments: 'inline',
})
writeFileSync(out, scrub(result.outputFiles[0].text))
console.log('renderer/course-library/app.js', Math.round(result.outputFiles[0].text.length / 1024), 'KiB')
