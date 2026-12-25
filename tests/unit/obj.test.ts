import { describe, it, expect } from 'vitest'
import { excludeProps, filterExistProps } from '../../src/utils/obj'

describe('obj utils', () => {
    describe('excludeProps', () => {
        it('removes specified keys without mutating the source object', () => {
            const source = { a: 1, b: 'two', c: true, d: null }
            const result = excludeProps(source, ['b', 'd'])

            expect(result).toEqual({ a: 1, c: true })
            expect(result).not.toBe(source)
            expect(source).toEqual({ a: 1, b: 'two', c: true, d: null })
        })

        it('ignores keys that do not exist on the object', () => {
            const source = { a: 1, b: 2 }
            expect(excludeProps(source, ['nonexistent', 'other'])).toEqual({ a: 1, b: 2 })
        })

        it('returns a shallow clone when excludes list is empty', () => {
            const nested = { x: 1 }
            const source = { a: 1, nested }
            const result = excludeProps(source, [])
            expect(result).toEqual({ a: 1, nested })
            expect(result).not.toBe(source)
            expect(result.nested).toBe(nested)
        })

        it('returns empty object when all keys are excluded', () => {
            expect(excludeProps({ a: 1, b: 2 }, ['a', 'b'])).toEqual({})
        })
    })

    describe('filterExistProps', () => {
        it('keeps truthy properties and drops falsy values including 0, false, empty string, null, undefined', () => {
            const source = {
                str: 'hello',
                emptyStr: '',
                num: 42,
                zero: 0,
                boolTrue: true,
                boolFalse: false,
                nil: null,
                undef: undefined,
                arr: [] as number[],
                obj: {},
            }
            expect(filterExistProps(source)).toEqual({
                str: 'hello',
                num: 42,
                boolTrue: true,
                arr: [],
                obj: {},
            })
        })

        it('does not mutate the source object', () => {
            const source = { a: 1, b: 0, c: undefined }
            const result = filterExistProps(source)
            expect(result).toEqual({ a: 1 })
            expect(source).toEqual({ a: 1, b: 0, c: undefined })
        })

        it('returns empty object for empty input', () => {
            expect(filterExistProps({})).toEqual({})
        })
    })
})
