import path from 'path'
import { CONFIG_DIR } from '../../src/utils/path'
import { getDir } from '../../src/utils/file'

export interface CliArgs {
    command: string
    flags: Record<string, string | boolean>
}

export function parseArgs(argv: string[]): CliArgs {
    const [, , command = 'help', ...rest] = argv
    const flags: Record<string, string | boolean> = {}
    for (let i = 0; i < rest.length; i += 1) {
        const arg = rest[i]
        if (!arg.startsWith('--')) continue
        const eqIdx = arg.indexOf('=')
        if (eqIdx !== -1) {
            flags[arg.slice(2, eqIdx)] = arg.slice(eqIdx + 1)
        } else {
            const key = arg.slice(2)
            const next = rest[i + 1]
            if (next && !next.startsWith('--')) {
                flags[key] = next
                i += 1
            } else {
                flags[key] = true
            }
        }
    }
    return { command, flags }
}

export function getSemanticsWorkDir(): string {
    const dir = path.join(CONFIG_DIR, 'semantics')
    getDir(dir)
    return dir
}

export function printHelp(): void {
    console.log(`Usage: ts-node scripts/semanticPipeline.ts <command> [options]

Commands:
  export   Export untagged/stale tracks grouped by album into JSON batches (local NeDB)
           Options: --batch-size=25 --limit=50 --with-lyrics --force --include-manual --out=<path>
  pull     Pull pending tracks from a running server via GET /api/semantics/tracks into JSON batches
           Env/Options: MUSIC_SERVER_URL / --url, MUSIC_SERVER_COOKIE / --cookie
                        --status=untagged,stale --batch-size=25 --out=<path>
  tag      Call an OpenAI-compatible LLM API on exported/pulled batches (supports resume)
           Env/Options: LLM_API_URL / --api-url, LLM_API_KEY / --api-key, LLM_MODEL / --model
                        --in=<path> --out=<path> --concurrency=2 --import --overwrite-manual
  import   Validate & upsert a JSON/JSONL tagged file into local trackSemanticsModel
           Options: --in=<path> --model=<name> --overwrite-manual
  push     Hot-push a JSON/JSONL tagged file to a running server via POST /api/semantics/bulk-import
           Env/Options: MUSIC_SERVER_URL / --url, MUSIC_SERVER_COOKIE / --cookie
                        --in=<path> --chunk-size=200 --model=<name> --overwrite-manual
  stats    Print semantic tagging coverage and genre distribution
`)
}
