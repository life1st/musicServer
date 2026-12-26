import { createPlaylist } from '../API/playlistApi'
import { invalidatePlaylistsCache } from './libraryCache'

export const handleCreate = async () => {
    const name = prompt('input playlist name')
    if (name) {
        const { status, data } = await createPlaylist({ title: name, })
        if (status === 200) {
            invalidatePlaylistsCache()
        }
        console.log(status, data)
    }
}
