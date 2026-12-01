import fs from "node:fs"
import { context } from "esbuild"
import { copy } from "esbuild-plugin-copy"

const production = process.argv.includes("--production")
const watch = process.argv.includes("--watch")

/** @type {import('esbuild').Plugin} */
const esbuildProblemMatcherPlugin = {
	name: "esbuild-problem-matcher",

	setup(build) {
		build.onStart(() => {
			console.log("[watch] build started")
		})
		build.onEnd((result) => {
			result.errors.forEach(({ text, location }) => {
				console.error(`✘ [ERROR] ${text}`)
				console.error(
					`    ${location.file}:${location.line}:${location.column}:`
				)
			})
			console.log("[watch] build finished")
		})
	}
}

async function main() {
	fs.rmSync("dist", { recursive: true, force: true })

	const ctx = await context({
		entryPoints: ["src/extension.ts"],
		bundle: true,
		format: "esm",

		// bundled commonjs dependencies call require() on node builtins
		banner: {
			js: 'import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);'
		},

		minify: production,
		sourcemap: !production,
		sourcesContent: false,
		platform: "node",
		outfile: "dist/extension.js",
		external: ["vscode"],
		logLevel: "silent",
		plugins: [
			copy({
				resolveFrom: "cwd",
				assets: [
					{
						from: ["./assets/**"],
						to: ["./dist/assets"]
					},
					{
						from: ["./docs/**"],
						to: ["./dist/docs"]
					}
				],
				watch
			}),
			/* add to the end of plugins array */
			esbuildProblemMatcherPlugin
		]
	})
	if (watch) {
		await ctx.watch()
	} else {
		await ctx.rebuild()
		await ctx.dispose()
	}
}

main().catch((e) => {
	console.error(e)
	process.exit(1)
})
