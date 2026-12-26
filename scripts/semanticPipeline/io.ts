import fs from 'fs'
import path from 'path'
import { getDir } from '../../src/utils/file'
import { stripJsonFences } from '../../src/controller/semanticsTagger'
import type { SemanticExportPayload } from '../../src/types/semantics'

function tryParseFullJsonItems(content: string): Array<Record<string, unknown>> | null {
    try {
        const parsed = JSON.parse(content)
        if (Array.isArray(parsed)) return parsed
        if (parsed && typeof parsed === 'object') {
            if (Array.isArray(parsed.items)) return parsed.items
            if (Array.isArray(parsed.tracks)) return parsed.tracks
            return [parsed]
        }
    } catch {
        return null
    }
    return null
}

function parseJsonlItems(content: string): Array<Record<string, unknown>> {
    const results: Array<Record<string, unknown>> = []
    for (const line of content.split(/\r?\n/)) {
        const s = line.trim()
        if (!s) continue
        try {
            const obj = JSON.parse(s)
            if (Array.isArray(obj?.items)) {
                results.push(...obj.items)
            } else if (obj && typeof obj === 'object') {
                results.push(obj)
            }
        } catch {
            console.warn('[semantics] Skipping malformed JSONL line:', s.slice(0, 80))
        }
    }
    return results
}

export function parseRawTaggedItems(fileContent: string): Array<Record<string, unknown>> {
    const trimmed = stripJsonFences(fileContent)
    if (!trimmed) return []
    return tryParseFullJsonItems(trimmed) ?? parseJsonlItems(trimmed)
}

export function ensureParentDir(filePath: string): void {
    getDir(path.dirname(filePath))
}

export function writeExportPayload(outPath: string, payload: SemanticExportPayload): void {
    ensureParentDir(outPath)
    fs.writeFileSync(outPath, JSON.stringify(payload, null, 2), 'utf-8')
}

export function readExportPayload(inPath: string): SemanticExportPayload {
    return JSON.parse(fs.readFileSync(inPath, 'utf-8')) as SemanticExportPayload
}

export function readTaggedItemsFile(inPath: string): Array<Record<string, unknown>> {
    return parseRawTaggedItems(fs.readFileSync(inPath, 'utf-8'))
}

export function readDoneIdsFromJsonl(outPath: string): Set<string> {
    const doneIds = new Set<string>()
    if (!fs.existsSync(outPath)) return doneIds
    for (const item of readTaggedItemsFile(outPath)) {
        if (typeof item.musicId === 'string' && item.musicId) {
            doneIds.add(item.musicId)
        }
    }
    return doneIds
}

export function appendJsonlLines(outPath: string, lines: string[]): void {
    if (lines.length === 0) return
    ensureParentDir(outPath)
    fs.appendFileSync(outPath, lines.join('\n') + '\n', 'utf-8')
}
