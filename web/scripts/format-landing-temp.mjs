import fs from 'node:fs'
import { spawnSync } from 'node:child_process'
const files = [
  'src/features/home/components/astral-landing.tsx',
  'src/features/home/components/astral-atmosphere.tsx',
  'src/features/home/components/gateway-preview.tsx',
  'src/features/home/components/model-universe.tsx',
  'src/features/home/components/model-value.tsx',
  'src/features/home/__tests__/landing.test.tsx',
  'src/styles/astral-home.css',
]
const headers = new Map(files.map(file => {
  const source = fs.readFileSync(file, 'utf8')
  return [file, source.slice(0, source.indexOf('*/') + 2)]
}))
const result = spawnSync('node', ['node_modules/oxfmt/bin/oxfmt', '--write', ...files], { stdio: 'inherit' })
for (const [file, header] of headers) {
  const source = fs.readFileSync(file, 'utf8')
  fs.writeFileSync(file, header + source.slice(source.indexOf('*/') + 2))
}
process.exitCode = result.status
