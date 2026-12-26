const pathLocks = new Map<string, Promise<unknown>>()

/**
 * Serializes async operations targeting the same file path (or lock key)
 * across library metadata edits and artist merge writebacks.
 */
export const withFilePathLock = <T>(key: string, fn: () => Promise<T>): Promise<T> => {
    const prev = pathLocks.get(key) || Promise.resolve()
    const next = prev.then(fn, fn)
    const cleanup = () => {
        if (pathLocks.get(key) === tracked) {
            pathLocks.delete(key)
        }
    }
    const tracked = next.then(cleanup, cleanup)
    pathLocks.set(key, tracked)
    return next
}
