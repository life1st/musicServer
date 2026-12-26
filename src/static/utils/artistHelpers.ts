export interface WebArtistItem {
  artistId?: string;
  name: string;
  pinyin?: string;
  cover?: string;
  coverSource?: string;
  fallbackAlbumId?: string;
  songCount?: number;
  albumCount?: number;
  isAlbumArtist?: boolean;
  aliases?: string[];
}

export interface MergeTargetCandidate {
  artist: WebArtistItem;
  similar: boolean;
}

const AVATAR_PALETTE = [
  '#4F46E5',
  '#0891B2',
  '#059669',
  '#D97706',
  '#DC2626',
  '#7C3AED',
  '#DB2777',
  '#2563EB',
  '#0D9488',
  '#CA8A04',
]

export const getArtistMonogram = (name: string): string => {
  const trimmed = (name || '').trim()
  if (!trimmed) return '?'
  const firstCode = trimmed.charCodeAt(0)
  if (firstCode > 0x2e7f) {
    return trimmed.slice(0, 1)
  }
  const words = trimmed.split(/\s+/).filter(Boolean)
  if (words.length >= 2) {
    return (words[0][0] + words[1][0]).toUpperCase()
  }
  return trimmed.slice(0, 2).toUpperCase()
}

export const getArtistAvatarColor = (name: string): string => {
  const input = (name || '').trim().toLowerCase()
  let hash = 0
  for (let i = 0; i < input.length; i++) {
    hash = (hash * 31 + input.charCodeAt(i)) | 0
  }
  return AVATAR_PALETTE[Math.abs(hash) % AVATAR_PALETTE.length]
}

const normalizeKey = (raw?: string): string =>
  (raw || '').trim().toLowerCase().replace(/\s+/g, ' ')

export const isSameWebArtist = (
  a: Pick<WebArtistItem, 'artistId' | 'name'>,
  b: Pick<WebArtistItem, 'artistId' | 'name'>,
): boolean => {
  if (a.artistId && b.artistId && a.artistId === b.artistId) return true
  const keyA = normalizeKey(a.name)
  const keyB = normalizeKey(b.name)
  return Boolean(keyA && keyB && keyA === keyB)
}

export const filterWebArtists = (artists: WebArtistItem[], query: string): WebArtistItem[] => {
  const keyword = normalizeKey(query)
  if (!keyword) return artists
  return artists.filter(a =>
    normalizeKey(a.name).includes(keyword) ||
    normalizeKey(a.pinyin).includes(keyword) ||
    (a.aliases || []).some(al => normalizeKey(al).includes(keyword)),
  )
}

const isLikelySimilar = (source: WebArtistItem, candidate: WebArtistItem): boolean => {
  const srcKey = normalizeKey(source.name)
  const candKey = normalizeKey(candidate.name)
  if (!srcKey || !candKey) return false
  if (candKey.includes(srcKey) || srcKey.includes(candKey)) return true

  const srcCompact = srcKey.replace(/\s+/g, '')
  const candCompact = candKey.replace(/\s+/g, '')
  if (candCompact.includes(srcCompact) || srcCompact.includes(candCompact)) return true

  const candAliases = (candidate.aliases || []).map(normalizeKey).filter(Boolean)
  if (candAliases.some(al => al === srcKey || al.includes(srcKey) || srcKey.includes(al))) {
    return true
  }

  const srcPinyin = normalizeKey(source.pinyin)
  const candPinyin = normalizeKey(candidate.pinyin)
  return Boolean(srcPinyin && candPinyin && srcPinyin === candPinyin)
}

export const filterAndRankMergeTargets = (
  artists: WebArtistItem[],
  source: WebArtistItem,
  query: string,
): MergeTargetCandidate[] => {
  const keyword = normalizeKey(query)
  const ranked: Array<MergeTargetCandidate & { score: number }> = []

  for (const candidate of artists) {
    if (isSameWebArtist(source, candidate)) continue
    const nameKey = normalizeKey(candidate.name)
    const pinyinKey = normalizeKey(candidate.pinyin)
    const aliases = (candidate.aliases || []).map(normalizeKey).filter(Boolean)
    const similar = isLikelySimilar(source, candidate)

    if (!keyword) {
      ranked.push({ artist: candidate, similar, score: similar ? 2 : 1 })
      continue
    }

    let score = 0
    if (nameKey === keyword) score = 5
    else if (nameKey.startsWith(keyword)) score = 4
    else if (nameKey.includes(keyword)) score = 3
    else if (aliases.some(al => al.includes(keyword))) score = 2
    else if (pinyinKey.includes(keyword)) score = 1

    if (score > 0) {
      ranked.push({ artist: candidate, similar, score })
    }
  }

  ranked.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score
    const songDiff = (b.artist.songCount ?? 0) - (a.artist.songCount ?? 0)
    if (songDiff !== 0) return songDiff
    return (a.artist.pinyin || a.artist.name || '').localeCompare(
      b.artist.pinyin || b.artist.name || '',
    )
  })

  return ranked.map(({ artist, similar }) => ({ artist, similar }))
}

const resolveRemainingSeconds = (rawSec: number, rawMs: number): number => {
  if (rawSec > 0) return Math.ceil(rawSec)
  if (rawMs > 0) return Math.max(1, Math.ceil(rawMs / 1000))
  return 0
}

const formatEtaDuration = (seconds: number): string => {
  if (seconds >= 60) return `${Math.ceil(seconds / 60)}分钟`
  if (seconds > 0) return `${seconds}秒`
  return ''
}

export const formatWebMergeError = (status: number | undefined, respData: any): string => {
  if (status === 409) {
    const rawSec = Number(respData?.estimatedRemainingSeconds || 0)
    const rawMs = Number(respData?.estimatedRemainingMs || 0)
    const sec = resolveRemainingSeconds(rawSec, rawMs)
    const etaText = formatEtaDuration(sec)
    const mergingName =
      respData?.current?.kind === 'merge_artists'
        ? String(respData?.current?.summary?.sourceName || '').trim()
        : ''
    const prefix = mergingName ? `${mergingName}合并中` : '当前有曲库任务进行中'
    return etaText ? `${prefix}，请等待约${etaText}后重试` : `${prefix}，请稍后重试`
  }
  const errStr = typeof respData?.error === 'string' ? respData.error : ''
  const lower = errStr.toLowerCase()
  if (lower.includes('cannot merge an artist into itself')) return '不能将歌手合并到自身'
  if (lower.includes('source artist not found')) return '源歌手不存在，可能已被合并或移除'
  if (lower.includes('target artist not found')) return '目标歌手不存在，请刷新列表后重试'
  return errStr || '合并失败，请稍后重试'
}

export const shuffleList = <T>(items: readonly T[], rng: () => number = Math.random): T[] => {
  const result = items.slice()
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    const tmp = result[i]
    result[i] = result[j]
    result[j] = tmp
  }
  return result
}
