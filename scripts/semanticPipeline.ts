import { libraryModel } from '../src/model/libraryModel'
import { trackSemanticsModel } from '../src/model/trackSemanticsModel'
import { parseArgs, printHelp } from './semanticPipeline/cli'
import {
    runExport,
    runImport,
    runPull,
    runPush,
    runStats,
    runTag,
} from './semanticPipeline/commands'

async function main() {
    const { command, flags } = parseArgs(process.argv)
    try {
        switch (command) {
            case 'export':
                await runExport(flags)
                break
            case 'pull':
                await runPull(flags)
                break
            case 'tag':
                await runTag(flags)
                break
            case 'import':
                await runImport(flags)
                break
            case 'push':
                await runPush(flags)
                break
            case 'stats':
                await runStats()
                break
            default:
                printHelp()
                break
        }
    } finally {
        libraryModel.stopAutocompaction()
        trackSemanticsModel.stopAutocompaction()
    }
}

void main()
