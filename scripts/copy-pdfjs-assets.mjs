import fs from 'node:fs'
import path from 'node:path'

const root = process.cwd()
const pdfjsPkgDir = path.join(root, 'node_modules', 'pdfjs-dist')
const targetBase = path.join(root, 'public', 'pdfjs')

function copyDirIfPresent(src, dest) {
  if (!fs.existsSync(src)) return
  fs.mkdirSync(dest, { recursive: true })
  fs.cpSync(src, dest, { recursive: true, force: true })
}

if (fs.existsSync(pdfjsPkgDir)) {
  copyDirIfPresent(path.join(pdfjsPkgDir, 'cmaps'), path.join(targetBase, 'cmaps'))
  copyDirIfPresent(
    path.join(pdfjsPkgDir, 'standard_fonts'),
    path.join(targetBase, 'standard_fonts')
  )
}
