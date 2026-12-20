import { atom, PrimitiveAtom } from 'jotai'
import { Album } from '../../types/Album'

export const albumDetailState = atom<Album | null>(null) as PrimitiveAtom<Album | null>
