import { createWriteStream } from "node:fs"
import { mkdir } from "node:fs/promises"
import path from "node:path"
import { pipeline } from "node:stream/promises"
import * as yauzl from "yauzl"

const S_IFMT = 0o170000
const S_IFDIR = 0o040000
const S_IFLNK = 0o120000

const DEFAULT_FILE_MODE = 0o755

export interface UnzipOptions {
	signal?: AbortSignal
	concurrency?: number
	on_progress?: (fraction: number) => void
}

export async function unzip(
	archive: string,
	dest: string,
	{ signal, concurrency = 8, on_progress }: UnzipOptions = {}
): Promise<void> {
	const zip = await yauzl.openPromise(archive, {
		lazyEntries: true,
		autoClose: false
	})

	// one failed entry stops the rest of the workers
	const failed = new AbortController()
	const stop = signal ? AbortSignal.any([signal, failed.signal]) : failed.signal

	try {
		const files: yauzl.Entry[] = []
		const dirs = new Set<string>([dest])

		for await (const entry of zip.eachEntry()) {
			const type = (entry.externalFileAttributes >>> 16) & S_IFMT
			const target = path.join(dest, entry.fileName)

			if (type === S_IFLNK) {
				throw new Error(`refusing to extract symlink ${entry.fileName}`)
			}

			if (type === S_IFDIR || entry.fileName.endsWith("/")) {
				dirs.add(target)
			} else {
				dirs.add(path.dirname(target))
				files.push(entry)
			}
		}

		for (const dir of dirs) await mkdir(dir, { recursive: true })

		const total = files.reduce((sum, entry) => sum + entry.uncompressedSize, 0)
		let done = 0
		let next = 0

		async function worker() {
			while (next < files.length) {
				stop.throwIfAborted()

				const entry = files[next++]
				const mode =
					(entry.externalFileAttributes >>> 16) & 0o777 || DEFAULT_FILE_MODE

				const stream = await zip.openReadStreamPromise(entry)
				await pipeline(
					stream,
					createWriteStream(path.join(dest, entry.fileName), { mode }),
					{ signal: stop }
				)

				done += entry.uncompressedSize
				if (total) on_progress?.(done / total)
			}
		}

		await Promise.all(
			Array.from({ length: concurrency }, () =>
				worker().catch((error) => {
					failed.abort(error)
					throw error
				})
			)
		)
	} finally {
		zip.close()
	}
}
