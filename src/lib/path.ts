import path from "upath"
import { sep } from "node:path"
import untildify from "untildify"
import fs from "node:fs/promises"

export function resolve_path(str: string): string {
	return path.resolve(untildify(str))
}

export function is_explicit_path(value: string): boolean {
	return path.isAbsolute(untildify(value))
}

export function is_same_path(a: string, b: string): boolean {
	return path.relative(a, b) === ""
}

export async function path_exists(path: string): Promise<boolean> {
	try {
		await fs.access(path, fs.constants.F_OK)
		return true
	} catch {
		return false
	}
}

export async function mkdir_exist_ok(file_path: string): Promise<void> {
	try {
		await fs.mkdir(file_path)
	} catch (e) {
		if (
			typeof e === "object" &&
			e !== null &&
			"code" in e &&
			e.code !== "EEXIST"
		) {
			throw e
		}
	}
}

export function shrink_path(full_path: string, max_length: number): string {
	const parts = path.toUnix(full_path).split("/")
	const widths = parts.map((part) => part.length)
	const last = parts.length - 1
	const middle = last / 2

	let total = full_path.length

	while (total > max_length) {
		let pick = -1

		for (let i = 0; i < last; i++) {
			if (widths[i] <= 1 + "..".length) continue

			if (
				pick === -1 ||
				widths[i] > widths[pick] ||
				(widths[i] === widths[pick] &&
					Math.abs(i - middle) < Math.abs(pick - middle))
			) {
				pick = i
			}
		}

		if (pick === -1) break

		widths[pick]--
		total--
	}

	return parts
		.map((part, i) =>
			widths[i] < part.length
				? part.slice(0, widths[i] - "..".length) + ".."
				: part
		)
		.join(sep)
}
