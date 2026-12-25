import fs from 'node:fs'
import path from 'node:path'

const ROOT_DIR = path.resolve(import.meta.dirname, '..')
const SCAN_TARGETS = ['src', 'scripts', 'tests', 'build', 'app.ts']
const IGNORED_DIRS = new Set(['node_modules', 'dist', '.parcel-cache'])
const HARD_LIMIT = 500
const SOFT_LIMIT = 400

function countLines(filePath) {
    const content = fs.readFileSync(filePath, 'utf-8')
    if (content.length === 0) return 0
    const normalized = content.endsWith('\n') ? content.slice(0, -1) : content
    return normalized.split('\n').length
}

function collectFiles(entryPath, results) {
    if (!fs.existsSync(entryPath)) return
    const stat = fs.statSync(entryPath)
    if (stat.isDirectory()) {
        const base = path.basename(entryPath)
        if (IGNORED_DIRS.has(base)) return
        for (const item of fs.readdirSync(entryPath)) {
            collectFiles(path.join(entryPath, item), results)
        }
        return
    }
    if (entryPath.endsWith('.ts') || entryPath.endsWith('.tsx')) {
        results.push(entryPath)
    }
}

const files = []
for (const target of SCAN_TARGETS) {
    collectFiles(path.join(ROOT_DIR, target), files)
}
files.sort()

const warnings = []
const errors = []

for (const file of files) {
    const lines = countLines(file)
    const rel = path.relative(ROOT_DIR, file)
    if (lines > HARD_LIMIT) {
        errors.push({ rel, lines })
    } else if (lines > SOFT_LIMIT) {
        warnings.push({ rel, lines })
    }
}

if (warnings.length > 0) {
    console.warn(`[check:size] Warnings (>${SOFT_LIMIT} lines):`)
    for (const w of warnings.sort((a, b) => b.lines - a.lines)) {
        console.warn(`  WARN  ${String(w.lines).padStart(4)}  ${w.rel}`)
    }
}

if (errors.length > 0) {
    console.error(`[check:size] FAILED (>${HARD_LIMIT} lines):`)
    for (const e of errors.sort((a, b) => b.lines - a.lines)) {
        console.error(`  FAIL  ${String(e.lines).padStart(4)}  ${e.rel}`)
    }
    process.exit(1)
}

console.log(
    `[check:size] OK: ${files.length} TS/TSX files checked, all <= ${HARD_LIMIT} lines (${warnings.length} warnings > ${SOFT_LIMIT}).`
)
