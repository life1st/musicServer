export const clampInt = (
    value: unknown,
    min: number,
    max: number,
    fallback: number,
): number => {
    const n = typeof value === 'number' ? value : Number(value)
    if (!Number.isFinite(n)) return fallback
    return Math.max(min, Math.min(max, Math.round(n)))
}

export const clampFloat = (
    value: unknown,
    min: number,
    max: number,
    fallback: number,
): number => {
    const n = typeof value === 'number' ? value : Number(value)
    if (!Number.isFinite(n)) return fallback
    return Math.max(min, Math.min(max, n))
}
