import { albumModel } from '../src/model/albumModel'
import { libraryModel } from '../src/model/libraryModel'
import {
    computeLatestAlbumTimestamps,
    resolveAlbumLatestTrackTimestamp,
    runBackfillAlbumMeta,
    type BackfillAlbumOptions,
    type BackfillAlbumSummary,
} from '../src/utils/albumBackfill'

export {
    computeLatestAlbumTimestamps,
    resolveAlbumLatestTrackTimestamp,
    runBackfillAlbumMeta,
    type BackfillAlbumOptions,
    type BackfillAlbumSummary,
}

const main = async () => {
    const args = new Set(process.argv.slice(2))
    const dryRun = args.has('--dry-run')
    const force = args.has('--force')
    try {
        const summary = await runBackfillAlbumMeta({ dryRun, force })
        console.log('[backfillAlbumMeta] done:', JSON.stringify({ dryRun, force, ...summary }))
    } finally {
        libraryModel.stopAutocompaction()
        albumModel.stopAutocompaction()
    }
}

if (require.main === module) {
    main().catch((err) => {
        console.error('[backfillAlbumMeta] failed:', err)
        process.exitCode = 1
    })
}
