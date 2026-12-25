import type { SemanticFilterStatus, SemanticTrackItem } from '../../API/semanticsApi'
import type {
  PrimaryGenre,
  SemanticEra,
  SemanticLanguage,
  SemanticMood,
  SemanticScene,
  SubGenre,
  VocalType,
} from '../../../types/semantics'

export interface DraftForm {
  primaryGenre: PrimaryGenre
  subGenres: SubGenre[]
  moods: SemanticMood[]
  scenes: SemanticScene[]
  energy: number
  valence: number
  tempo: number
  language: SemanticLanguage
  vocalType: VocalType
  era: SemanticEra
}

export const FILTER_TABS: Array<{ key: SemanticFilterStatus; label: string }> = [
  { key: 'missing', label: '待补齐' },
  { key: 'untagged', label: '无标签' },
  { key: 'low_confidence', label: '低置信度' },
  { key: 'stale', label: '元数据变更' },
  { key: 'manual', label: '已人工锁定' },
  { key: 'all', label: '全部曲库' },
]

export const DEFAULT_TAB: SemanticFilterStatus = 'missing'
const VALID_TAB_KEYS = new Set<string>(FILTER_TABS.map((t) => t.key))

export function parseTabParam(raw: string | null): SemanticFilterStatus {
  if (raw && VALID_TAB_KEYS.has(raw)) {
    return raw as SemanticFilterStatus
  }
  return DEFAULT_TAB
}

export function parsePageParam(raw: string | null): number {
  if (!raw) return 1
  const parsed = Number.parseInt(raw, 10)
  return Number.isFinite(parsed) && parsed >= 1 ? parsed : 1
}

export function buildDraftFromItem(item: SemanticTrackItem): DraftForm {
  const sem = item.semantics
  return {
    primaryGenre: sem?.primaryGenre ?? 'pop',
    subGenres: sem?.subGenres ? [...sem.subGenres] : [],
    moods: sem?.moods?.length ? [...sem.moods] : ['chill'],
    scenes: sem?.scenes?.length ? [...sem.scenes] : ['relax'],
    energy: sem?.energy ?? 3,
    valence: sem?.valence ?? 3,
    tempo: sem?.tempo ?? 3,
    language: sem?.language ?? 'zh',
    vocalType: sem?.vocalType ?? 'male',
    era: sem?.era ?? '2010s',
  }
}

export function toggleMultiValue<T extends string>(list: T[], val: T, max: number): T[] {
  if (list.includes(val)) {
    return list.filter((x) => x !== val)
  }
  if (list.length >= max) {
    return [...list.slice(1), val]
  }
  return [...list, val]
}
