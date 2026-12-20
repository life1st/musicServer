import path from 'path'
import fs from 'fs/promises'
import child_process from 'child_process'
import esbuild from 'esbuild'

const OUT_DIR = path.resolve('dist')
const TASKS_DIR = path.resolve('src/tasks')

const args = process.argv
const isWatch = args.includes('--watch')
const isBuild = args.includes('--build')

let hasRunServer = false
const runServer = () => {
    if (hasRunServer) {
        return
    }
    console.log('running server')
    const server = child_process.spawn('nodemon', [`${OUT_DIR}/app.js`, '--watch', 'dist/app.js'], {
        stdio: 'inherit',
    })
    hasRunServer = true
    server.on('close', code => {
        console.log(`[runServer] child process exited with code ${code}`)
    })
}

const getBuildTargets = async (): Promise<Array<{ entry: string; outfile: string }>> => {
    const taskFiles = (await fs.readdir(TASKS_DIR)).filter(file => file.endsWith('.ts'))
    const taskTargets = taskFiles.map(file => {
        const entry = path.resolve(TASKS_DIR, file)
        const basename = path.basename(file, '.ts')
        return {
            entry,
            outfile: path.join(OUT_DIR, `${basename}.js`),
        }
    })

    return [
        {
            entry: path.resolve('app.ts'),
            outfile: path.join(OUT_DIR, 'app.js'),
        },
        ...taskTargets,
    ]
}

const run = async () => {
    const targets = await getBuildTargets()
    await fs.mkdir(OUT_DIR, { recursive: true })

    await Promise.all(
        targets.map(async ({ entry, outfile }) => {
            const label = path.basename(outfile)
            const options: esbuild.BuildOptions = {
                entryPoints: [entry],
                bundle: true,
                platform: 'node',
                target: 'node22',
                outfile,
                external: ['node:sqlite'],
                minify: isBuild,
                sourcemap: isWatch ? 'inline' : false,
                logLevel: 'warning',
            }

            if (isWatch) {
                const plugin: esbuild.Plugin = {
                    name: `watch-${label}`,
                    setup(build) {
                        build.onEnd(result => {
                            if (result.errors.length > 0) {
                                console.error(`[build ${label}] watch rebuild failed (${result.errors.length} errors)`)
                            } else {
                                console.log(`[build ${label}] rebuilt`)
                                if (label === 'app.js') {
                                    runServer()
                                }
                            }
                        })
                    },
                }
                const ctx = await esbuild.context({
                    ...options,
                    plugins: [plugin],
                })
                await ctx.watch()
                console.log(`[build ${label}] watching`)
                return
            }

            await esbuild.build(options)
            console.log(`[build ${label}] ok`)
        })
    )
}

run().catch(err => {
    console.error('[build] failed:', err)
    process.exit(1)
})
