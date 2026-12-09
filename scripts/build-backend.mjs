import { existsSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const conda = '/opt/anaconda3/envs/lifeos/bin/python'
const python = process.env.LIFEOS_PYTHON || (existsSync(conda) ? conda : 'python')
const result = spawnSync(python, [path.join(root, 'scripts', 'build_backend.py')], {
  cwd: root,
  stdio: 'inherit',
})
process.exit(result.status ?? 1)
