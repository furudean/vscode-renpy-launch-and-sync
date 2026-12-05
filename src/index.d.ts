declare module "sort-paths"

declare module "yauzl" {
	import type { Readable } from "node:stream"

	export interface Entry {
		fileName: string
		externalFileAttributes: number
		uncompressedSize: number
		compressedSize: number
	}

	export interface ZipFile {
		entryCount: number
		eachEntry(): AsyncIterableIterator<Entry>
		openReadStreamPromise(entry: Entry): Promise<Readable>
		close(): void
	}

	export interface Options {
		autoClose?: boolean
		lazyEntries?: boolean
		decodeStrings?: boolean
		validateEntrySizes?: boolean
		strictFileNames?: boolean
	}

	export function openPromise(path: string, options?: Options): Promise<ZipFile>
}
