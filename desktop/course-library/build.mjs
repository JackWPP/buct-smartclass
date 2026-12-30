import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'
import { writeFileSync } from 'node:fs'
import { scrub } from './scrub.mjs'

const analyze = process.argv.includes('--analyze')
const out = fileURLToPath(new URL('../renderer/course-library/app.js', import.meta.url))
const result = await build({
  absWorkingDir: fileURLToPath(new URL('.', import.meta.url)),
  entryPoints: ['src/course.jsx'], outfile: out,
  bundle: true, loader: { '.svg': 'dataurl' }, minify: true, treeShaking: true,
  write: false, metafile: analyze,
  platform: 'browser', format: 'iife', jsx: 'automatic', target: 'es2021',
  define: { 'process.env.NODE_ENV': '"production"' }, legalComments: 'inline',
})
const outputText = result.outputFiles[0].text
writeFileSync(out, scrub(outputText))
console.log('renderer/course-library/app.js', Math.round(outputText.length / 1024), 'KiB')

if (analyze && result.metafile) {
  const byDep = new Map()
  let totalBytes = 0
  for (const output of Object.values(result.metafile.outputs)) {
    for (const [inputPath, info] of Object.entries(output.inputs || {})) {
      const bytes = Number(info.bytesInOutput) || 0
      totalBytes += bytes
      const nmIndex = inputPath.indexOf('node_modules/')
      let label = inputPath
      if (nmIndex >= 0) {
        const rest = inputPath.slice(nmIndex + 'node_modules/'.length).split('/')
        label = rest[0].startsWith('@') ? `${rest[0]}/${rest[1]}` : rest[0]
      }
      byDep.set(label, (byDep.get(label) || 0) + bytes)
    }
  }
  const top = [...byDep.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10)
  console.log('Top bundle contributors (bytesInOutput):')
  for (const [name, bytes] of top) {
    const pct = totalBytes > 0 ? ((bytes / totalBytes) * 100).toFixed(1) : '0.0'
    console.log(`  ${(bytes / 1024).toFixed(1).padStart(7)} KiB (${pct.padStart(4)}%)  ${name}`)
  }
}
