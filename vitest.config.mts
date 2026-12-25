import { defineConfig } from 'vitest/config'

export default defineConfig({
    test: {
        environment: 'node',
        include: ['tests/**/*.test.ts'],
        setupFiles: ['tests/setup.ts'],
        globals: false,
        testTimeout: 15_000,
        hookTimeout: 15_000,
        pool: 'forks',
        coverage: {
            provider: 'v8',
            include: ['src/**/*.ts'],
            exclude: ['src/types/**', 'src/static/**/*.tsx', 'src/tasks/**'],
            reporter: ['text', 'html'],
        },
    },
})
