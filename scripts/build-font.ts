#!/usr/bin/env node

import { createReadStream, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import { SVGIcons2SVGFontStream, type SVGIconStream } from "svgicons2svgfont"
import svg2ttf from "svg2ttf"
import ttf2woff from "ttf2woff"

const root = path.join(import.meta.dirname, "..")
const font_path = "dist/assets/icons.woff"

const glyphs = [
	{ name: "renpy", file: "icons/renpy.svg", codepoint: 0xea01 },
	{ name: "show-line", file: "icons/show-line.svg", codepoint: 0xea02 }
]

function hex(cps: number[]) {
	return cps.map((cp) => cp.toString(16)).join(", ") || "none"
}

function duplicates(cps: number[]) {
	return cps.filter((cp, i) => cps.indexOf(cp) !== i)
}

const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"))
const icons: Record<
	string,
	{ default: string | { fontPath: string; fontCharacter: string } }
> = pkg.contributes.icons

const contributed: number[] = []
for (const [id, icon] of Object.entries(icons)) {
	if (typeof icon.default === "string") continue
	if (icon.default.fontPath !== font_path) {
		throw new Error(
			`contributes.icons.${id} has fontPath "${icon.default.fontPath}", expected "${font_path}"`
		)
	}
	contributed.push(parseInt(icon.default.fontCharacter.replace(/^\\/, ""), 16))
}
const built = glyphs.map((glyph) => glyph.codepoint)

const missing = contributed.filter((cp) => !built.includes(cp))
const unused = built.filter((cp) => !contributed.includes(cp))
if (missing.length || unused.length) {
	throw new Error(
		`glyphs don't match contributes.icons in package.json (missing: ${hex(missing)}, unused: ${hex(unused)})`
	)
}
const duplicated = [...duplicates(contributed), ...duplicates(built)]
if (duplicated.length) {
	throw new Error(`duplicate codepoints: ${hex(duplicated)}`)
}

const svg_font = await new Promise<string>((resolve, reject) => {
	const stream = new SVGIcons2SVGFontStream({
		fontName: "warp",
		normalize: true,
		fontHeight: 1000
	})
	let out = ""
	stream.on("data", (chunk: string) => (out += chunk))
	stream.on("end", () => resolve(out))
	stream.on("error", reject)

	for (const { name, file, codepoint } of glyphs) {
		const glyph = Object.assign(createReadStream(path.join(root, file)), {
			metadata: { name, unicode: [String.fromCodePoint(codepoint)] }
		}) satisfies SVGIconStream
		glyph.on("error", reject)
		stream.write(glyph)
	}
	stream.end()
})

const ttf = svg2ttf(svg_font, { ts: 0 })
const woff = ttf2woff(new Uint8Array(ttf.buffer))
writeFileSync(path.join(root, "assets/icons.woff"), woff)

console.log(`wrote assets/icons.woff (${glyphs.length} glyphs)`)
