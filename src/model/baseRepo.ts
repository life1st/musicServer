import path from 'path'
import Datastore from '@seald-io/nedb'
import { getDir } from '../utils/file'

const AUTOCOMPACT_INTERVAL_MS = 30 * 60 * 1000

export type NeDbIndex = string | { fieldName: string; unique?: boolean }

export interface FindOptions {
    sort?: Record<string, 1 | -1>
    skip?: number
    limit?: number
}

export class NeDbRepo<T extends { _id?: string }> {
    private db: Datastore<T>

    constructor(dbDir: string, name: string, indexes: NeDbIndex[] = []) {
        getDir(dbDir)
        this.db = new Datastore<T>({
            filename: path.resolve(dbDir, name),
            autoload: true,
        })
        for (const index of indexes) {
            const spec = typeof index === 'string' ? { fieldName: index } : index
            void this.db.ensureIndexAsync(spec)
        }
        if (process.env.NODE_ENV !== 'test') {
            this.db.setAutocompactionInterval(AUTOCOMPACT_INTERVAL_MS)
        }
    }

    stopAutocompaction(): void {
        this.db.stopAutocompaction()
    }

    async ensureLoaded(): Promise<void> {
        if (this.db.autoloadPromise) {
            await this.db.autoloadPromise
        }
    }

    async compactDatafile(): Promise<void> {
        await this.ensureLoaded()
        await this.db.compactDatafileAsync()
    }

    async getAllData(): Promise<T[]> {
        await this.ensureLoaded()
        return this.db.getAllData<T>()
    }

    async findOne(query: Record<string, any>): Promise<T | null> {
        await this.ensureLoaded()
        return (await this.db.findOneAsync<T>(query)) || null
    }

    async find(query: Record<string, any> = {}, options?: FindOptions): Promise<T[]> {
        await this.ensureLoaded()
        let cursor = this.db.findAsync<T>(query)
        if (options?.sort) cursor = cursor.sort(options.sort)
        if (options?.skip !== undefined) cursor = cursor.skip(options.skip)
        if (options?.limit !== undefined) cursor = cursor.limit(options.limit)
        const rows = await cursor.execAsync()
        return rows as unknown as T[]
    }

    async count(query: Record<string, any> = {}): Promise<number> {
        await this.ensureLoaded()
        return this.db.countAsync(query)
    }

    async insert<D extends T | T[]>(doc: D): Promise<D> {
        await this.ensureLoaded()
        return (await this.db.insertAsync(doc as any)) as D
    }

    async update(
        query: Record<string, any>,
        updateQuery: any,
        options: Datastore.UpdateOptions = {},
    ): Promise<number> {
        await this.ensureLoaded()
        const { numAffected } = await this.db.updateAsync(query, updateQuery, options)
        return numAffected
    }

    async remove(
        query: Record<string, any>,
        options: Datastore.RemoveOptions = {},
    ): Promise<number> {
        await this.ensureLoaded()
        return this.db.removeAsync(query, options)
    }
}
