import fs from 'node:fs'
import path from 'node:path'
import ts from 'typescript'

const ROOT_DIR = path.resolve(import.meta.dirname, '..')
const SCAN_TARGETS = ['src', 'scripts', 'tests', 'build', 'app.ts']
const IGNORED_DIRS = new Set(['node_modules', 'dist', '.parcel-cache'])
const SCRIPT_KIND_BY_EXT = {
    '.ts': ts.ScriptKind.TS,
    '.mts': ts.ScriptKind.TS,
    '.cts': ts.ScriptKind.TS,
    '.tsx': ts.ScriptKind.TSX,
    '.js': ts.ScriptKind.JS,
    '.mjs': ts.ScriptKind.JS,
    '.cjs': ts.ScriptKind.JS,
    '.jsx': ts.ScriptKind.JSX,
}

function collectFiles(entryPath, results) {
    if (!fs.existsSync(entryPath)) return
    const stat = fs.statSync(entryPath)
    if (stat.isDirectory()) {
        if (IGNORED_DIRS.has(path.basename(entryPath))) return
        for (const item of fs.readdirSync(entryPath)) {
            collectFiles(path.join(entryPath, item), results)
        }
        return
    }
    const ext = path.extname(entryPath).toLowerCase()
    if (ext in SCRIPT_KIND_BY_EXT) {
        results.push(entryPath)
    }
}

function unwrapParens(node) {
    let current = node
    while (current && ts.isParenthesizedExpression(current)) {
        current = current.expression
    }
    return current
}

function isNestedConditional(node) {
    if (!ts.isConditionalExpression(node)) return false
    return (
        ts.isConditionalExpression(unwrapParens(node.condition)) ||
        ts.isConditionalExpression(unwrapParens(node.whenTrue)) ||
        ts.isConditionalExpression(unwrapParens(node.whenFalse))
    )
}

function hasParentConditional(node) {
    let parent = node.parent
    while (parent && ts.isParenthesizedExpression(parent)) {
        parent = parent.parent
    }
    return Boolean(parent && ts.isConditionalExpression(parent))
}

function findNestedTernaries(filePath) {
    const content = fs.readFileSync(filePath, 'utf-8')
    const scriptKind = SCRIPT_KIND_BY_EXT[path.extname(filePath).toLowerCase()]
    const sourceFile = ts.createSourceFile(filePath, content, ts.ScriptTarget.Latest, true, scriptKind)
    const violations = []

    function visit(node) {
        if (isNestedConditional(node) && !hasParentConditional(node)) {
            const start = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile))
            violations.push({
                file: path.relative(ROOT_DIR, filePath),
                line: start.line + 1,
                column: start.character + 1,
            })
        }
        ts.forEachChild(node, visit)
    }

    visit(sourceFile)
    return violations
}

const files = []
for (const target of SCAN_TARGETS) {
    collectFiles(path.join(ROOT_DIR, target), files)
}
files.sort()

const violations = []
for (const file of files) {
    violations.push(...findNestedTernaries(file))
}

if (violations.length > 0) {
    console.error('[lint] FAILED: nested/chained ternary expressions are forbidden:')
    for (const v of violations) {
        console.error(`  FAIL  ${v.file}:${v.line}:${v.column}`)
    }
    process.exit(1)
}

console.log(`[lint] OK: ${files.length} files checked, 0 nested/chained ternaries.`)
