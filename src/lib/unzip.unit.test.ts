import { test, describe, beforeEach, afterEach } from "node:test"
import assert from "node:assert/strict"
import {
	mkdtemp,
	readFile,
	rm,
	stat,
	writeFile,
	readdir
} from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import AdmZip from "adm-zip"
import { unzip } from "./unzip.ts"

const posix = process.platform !== "win32"

let tmp: string

beforeEach(async () => {
	tmp = await mkdtemp(path.join(tmpdir(), "renpy-warp-unzip-"))
})

afterEach(async () => {
	await rm(tmp, { recursive: true, force: true })
})

async function write_zip(build: (zip: AdmZip) => void): Promise<string> {
	const zip = new AdmZip()
	build(zip)
	const file = path.join(tmp, "archive.zip")
	await writeFile(file, zip.toBuffer())
	return file
}

describe("unzip", () => {
	test("extracts files and nested directories", async () => {
		const archive = await write_zip((zip) => {
			zip.addFile("sdk/", Buffer.alloc(0))
			zip.addFile("sdk/renpy.py", Buffer.from("# renpy\n"))
			zip.addFile("sdk/lib/deep/file.txt", Buffer.from("deep"))
			zip.addFile("sdk/empty/", Buffer.alloc(0))
		})
		const dest = path.join(tmp, "out")

		await unzip(archive, dest)

		assert.equal(
			await readFile(path.join(dest, "sdk/renpy.py"), "utf8"),
			"# renpy\n"
		)
		assert.equal(
			await readFile(path.join(dest, "sdk/lib/deep/file.txt"), "utf8"),
			"deep"
		)
		assert.deepEqual(await readdir(path.join(dest, "sdk/empty")), [])
	})

	test("keeps unix file modes", { skip: !posix }, async () => {
		const archive = await write_zip((zip) => {
			zip.addFile("renpy.sh", Buffer.from("#!/bin/sh\n"), "", 0o755)
			zip.addFile("readme.txt", Buffer.from("hi"), "", 0o644)
		})
		const dest = path.join(tmp, "out")

		await unzip(archive, dest)

		assert.equal((await stat(path.join(dest, "renpy.sh"))).mode & 0o111, 0o111)
		assert.equal((await stat(path.join(dest, "readme.txt"))).mode & 0o111, 0)
	})

	test("refuses symlink entries", async () => {
		const archive = await write_zip((zip) => {
			const link = zip.addFile("link", Buffer.from("/etc/passwd"))
			link.attr = (0o120777 << 16) >>> 0
		})

		await assert.rejects(unzip(archive, path.join(tmp, "out")), /symlink/)
	})

	test("refuses entries that escape the destination", async () => {
		const archive = await write_zip((zip) => {
			const entry = zip.addFile("evil", Buffer.from("x"))
			entry.entryName = "../evil"
		})

		await assert.rejects(unzip(archive, path.join(tmp, "out")))
		await assert.rejects(stat(path.join(tmp, "evil")))
	})

	test("stops when aborted", async () => {
		const archive = await write_zip((zip) => {
			zip.addFile("file.txt", Buffer.from("x"))
		})
		const reason = new Error("canceled")

		await assert.rejects(
			unzip(archive, path.join(tmp, "out"), {
				signal: AbortSignal.abort(reason)
			}),
			(error) => error === reason
		)
	})
})
