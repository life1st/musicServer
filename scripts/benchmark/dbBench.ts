import path from 'path'
import { performance } from 'perf_hooks'
import { round, sleep, type BenchContext, type BenchResult } from './helpers'

export async function runDbBench(ctx: BenchContext): Promise<{
    nedb: BenchResult['nedb'];
    libraryModel: any;
}> {
    const { mode, musicFixtureDir, reqTarget } = ctx

    const { libraryModel } = reqTarget('src/model/libraryModel')
    const { albumModel } = reqTarget('src/model/albumModel')
    const { album: albumController } = reqTarget('src/controller/album')
    const { library: libraryController } = reqTarget('src/controller/library')
    await sleep(150)

    const albumCount = 500
    const trackCount = 5000
    const albumDocs = Array.from({ length: albumCount }, (_, i) => ({
        albumId: `alb-${i}`,
        name: `Bench Album ${i} ${i % 10 === 0 ? 'Symphony' : 'Collection'}`,
        artist: `Artist ${i % 50}`,
        year: '2024',
        musicIds: [`trk-${i * 10}`],
    }))
    const trackDocs = Array.from({ length: trackCount }, (_, i) => {
        const albIdx = Math.floor(i / 10)
        return {
            id: `trk-${i}`,
            path: path.join(musicFixtureDir, `dir-${i % 20}`, `track-${i}.mp3`),
            title: `Track Title ${i}`,
            artist: `Artist ${albIdx % 50}`,
            album: `Bench Album ${albIdx}`,
            genre: 'Pop',
            albumId: `alb-${albIdx}`,
            size: 1024,
            keyword: `track title ${i} artist ${albIdx % 50} bench album ${albIdx}`,
            extraInfo: {},
        }
    })

    if (typeof albumModel.bulkInsert === 'function' && typeof libraryModel.bulkInsert === 'function') {
        await albumModel.bulkInsert(albumDocs)
        await libraryModel.bulkInsert(trackDocs)
    } else {
        await (albumModel as any).db.insert(albumDocs)
        await (libraryModel as any).db.insert(trackDocs)
        await sleep(100)
    }

    const lookupIds = Array.from({ length: 200 }, (_, i) => `trk-${(i * 23) % trackCount}`)
    const lookupPaths = Array.from({ length: 200 }, (_, i) => trackDocs[(i * 23) % trackCount].path)
    const lookupAlbumIds = Array.from({ length: 200 }, (_, i) => `alb-${(i * 7) % albumCount}`)

    const t1 = performance.now()
    for (const id of lookupIds) {
        await libraryModel.getMusic(id)
    }
    const getMusic200Ms = round(performance.now() - t1)

    const t2 = performance.now()
    for (const p of lookupPaths) {
        await libraryModel.getMusicBy({ path: p })
    }
    const getMusicByPath200Ms = round(performance.now() - t2)

    const t3 = performance.now()
    for (const id of lookupAlbumIds) {
        await albumModel.getAlbum(id)
    }
    const getAlbum200Ms = round(performance.now() - t3)

    const searchQueries = Array.from({ length: 50 }, (_, i) => (i % 2 === 0 ? 'Symphony' : `Artist ${i % 20}`))
    const t4 = performance.now()
    for (const q of searchQueries) {
        if (mode === 'baseline') {
            const byName = await albumController.getAlbumList({ name: q, pageNum: 0 })
            const byArtist = await albumController.getAlbumList({ artist: q, pageNum: 0 })
            const combined = [...byName, ...byArtist]
            combined.filter((a: any, i: number) => combined.findIndex((b: any) => b.albumId === a.albumId) === i)
        } else {
            await albumController.searchAlbums(q, 0, 30)
        }
    }
    const searchAlbum50Ms = round(performance.now() - t4)

    const regexPayload = '[*(a+)+$'
    const probeAlbumStart = performance.now()
    let albumRegexProbe: { threw: boolean; error?: string; ms: number }
    try {
        if (mode === 'baseline') {
            await albumController.getAlbumList({ name: regexPayload, pageNum: 0 })
        } else {
            await albumController.searchAlbums(regexPayload, 0, 30)
        }
        albumRegexProbe = { threw: false, ms: round(performance.now() - probeAlbumStart) }
    } catch (err: any) {
        albumRegexProbe = { threw: true, error: err?.name || 'Error', ms: round(performance.now() - probeAlbumStart) }
    }

    const probeLibStart = performance.now()
    let libraryRegexProbe: { threw: boolean; error?: string; ms: number }
    try {
        const res = await libraryModel.getMusicBy({ keyword: regexPayload }, 0)
        libraryRegexProbe = { threw: false, ms: round(performance.now() - probeLibStart) }
        void res
    } catch (err: any) {
        libraryRegexProbe = { threw: true, error: err?.name || 'Error', ms: round(performance.now() - probeLibStart) }
    }
    void libraryController

    return {
        nedb: {
            trackCount,
            albumCount,
            getMusic200Ms,
            getMusicByPath200Ms,
            getAlbum200Ms,
            searchAlbum50Ms,
            albumRegexProbe,
            libraryRegexProbe,
        },
        libraryModel,
    }
}
