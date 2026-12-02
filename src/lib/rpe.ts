import * as vscode from "vscode"

import path from "upath"
import { get_executable, get_version } from "./sh"
import { version as pkg_version } from "../../package.json"
import semver from "semver"
import { get_logger } from "./log"
import fs from "node:fs/promises"
import AdmZip from "adm-zip"
import { createHash } from "node:crypto"
import { mkdir_exist_ok } from "./path"
import { find_projects_in_workspaces } from "./project"
import { get_user_ignore_pattern, show_file } from "./config"
import {
	MIN_RPE_VERSION,
	prompt_not_rpy8_invalid_configuration
} from "./onboard"
import memoize from "memoize"
import { get_sdk_path } from "./sdk"

const RPE_FILE_PATTERN =
	/(?:vscode_)?renpy_warp_(?<version>\d+\.\d+\.\d+)(?:_(?<checksum>[a-z0-9]+))?\.rpe(?:\.py)?/
const logger = get_logger()

async function _get_rpe_source(extensionPath: string): Promise<Buffer> {
	const rpe_source_path = path.join(
		extensionPath,
		"dist/assets/",
		"vscode_renpy_warp.rpe.py"
	)
	return await fs.readFile(rpe_source_path)
}
export const get_rpe_source = memoize(_get_rpe_source)

function get_checksum(data: Buffer): string {
	const hash = createHash("md5").update(data)

	return hash.digest("hex").slice(0, 8) // yeah, i know
}

async function _get_rpe_checksum(extensionPath: string): Promise<string> {
	return get_rpe_source(extensionPath).then(get_checksum)
}
export const get_rpe_checksum = memoize(_get_rpe_checksum)

const RPE_GLOB = "{vscode_renpy_warp,renpy_warp}_*.{rpe,rpe.py}"

async function find_rpes(
	base: string | vscode.Uri,
	glob: string
): Promise<string[]> {
	const files = await vscode.workspace.findFiles(
		new vscode.RelativePattern(base, glob),
		await get_user_ignore_pattern()
	)

	return files.map((f) => f.fsPath)
}

/** rpes in this project, leaving out nested projects */
export function list_project_rpes(project_root: string): Promise<string[]> {
	return find_rpes(project_root, `game/**/${RPE_GLOB}`)
}

/** rpes in every project under `root` */
export function list_all_rpes(root: string | vscode.Uri): Promise<string[]> {
	return find_rpes(root, `**/game/**/${RPE_GLOB}`)
}

async function remove_rpes(rpes: string[]): Promise<void> {
	await Promise.all(rpes.map((rpe) => fs.rm(rpe, { force: true })))
	logger.info("uninstalled rpes:", rpes)
}

interface RpeLayout {
	in_libs: boolean
	extension: ".rpe" | ".rpe.py"
}

function rpe_layout(renpy_version: string): RpeLayout {
	return {
		in_libs: semver.gte(renpy_version, "8.4.0"),
		extension: semver.gte(renpy_version, "8.3.0") ? ".rpe.py" : ".rpe"
	}
}

export async function install_rpe({
	executable,
	project_root,
	context
}: {
	executable: string[]
	project_root: string
	context: vscode.ExtensionContext
}): Promise<string | undefined> {
	const version = await get_version(executable)

	if (semver.lt(version.semver, MIN_RPE_VERSION)) {
		logger.error(
			`Ren'Py version must be ${MIN_RPE_VERSION} or newer to use extensions (is ${version.display})`
		)
		return undefined
	}

	await remove_rpes(await list_project_rpes(project_root))

	const rpe_source = await get_rpe_source(context.extensionPath)
	const file_base = `vscode_renpy_warp_${pkg_version}_${get_checksum(
		rpe_source
	)}`

	const layout = rpe_layout(version.semver)
	const dir = path.join(project_root, "game", layout.in_libs ? "libs" : "")
	const file_path = path.join(dir, file_base + layout.extension)

	if (layout.in_libs) await mkdir_exist_ok(dir)

	if (layout.extension === ".rpe") {
		const zip = new AdmZip()
		zip.addFile("autorun.py", rpe_source)
		await fs.writeFile(file_path, zip.toBuffer())
	} else {
		await fs.writeFile(file_path, rpe_source)
	}

	logger.info("wrote rpe to", file_path)

	return file_path
}

export async function update_existing_rpes(context: vscode.ExtensionContext) {
	const projects = await find_projects_in_workspaces()

	if (!projects) return

	for (const project of projects) {
		const any_rpe = (await list_project_rpes(project)).length > 0

		if (!any_rpe) {
			logger.info("no rpe found in", project)
			continue
		}

		const sdk_path = await get_sdk_path(context, false, project)
		if (!sdk_path) continue

		const executable = await get_executable(sdk_path)
		if (!executable) continue

		const current_rpe = await has_current_rpe({
			executable,
			context,
			project_root: project
		})

		if (!current_rpe) {
			logger.info("updating existing rpe in", project)
			await prompt_install_rpe({
				executable,
				project: project,
				context
			})
		} else {
			logger.info(`rpe in ${project} is up to date`)
		}
	}
}

export async function uninstall_rpes(root: string | vscode.Uri): Promise<void> {
	await remove_rpes(await list_all_rpes(root))
}

export async function has_current_rpe({
	executable,
	context,
	project_root
}: {
	executable: string[]
	context: vscode.ExtensionContext
	project_root: string
}): Promise<string | false> {
	const files = await list_project_rpes(project_root)
	logger.debug("check rpe:", files)

	const rpe_source = await get_rpe_source(context.extensionPath)
	const checksum = get_checksum(rpe_source)

	const renpy_version = await get_version(executable)
	logger.debug("renpy version (semver):", renpy_version.semver)

	if (semver.lt(renpy_version.semver, MIN_RPE_VERSION)) return false

	const layout = rpe_layout(renpy_version.semver)
	logger.debug("expected rpe layout:", layout)

	for (const file of files) {
		const basename = path.basename(file)
		const in_libs = path.basename(path.dirname(file)) === "libs"
		const extension = basename.endsWith(".rpe.py") ? ".rpe.py" : ".rpe"
		logger.debug("basename:", basename)

		// an rpe in the wrong place or form for this version gets reinstalled
		if (extension !== layout.extension || in_libs !== layout.in_libs) {
			return false
		}

		const match = basename.match(RPE_FILE_PATTERN)?.groups
		logger.debug("match:", match)

		if (match?.checksum === checksum) {
			logger.debug("has current rpe")
			return file
		}
	}

	return false
}

export async function prompt_install_rpe({
	project,
	executable,
	context,
	message = "Ren'Py extensions were {installed/updated} in {installed_path}",
	force = false
}: {
	project: string
	executable: string[]
	context: vscode.ExtensionContext
	message?: string
	force?: boolean
}): Promise<string | undefined> {
	const version = await get_version(executable)

	if (semver.lt(version.semver, MIN_RPE_VERSION)) {
		await prompt_not_rpy8_invalid_configuration(version.display, project)
		return
	}

	const any_rpe = (await list_project_rpes(project)).length > 0

	const installed_path = await install_rpe({
		project_root: project,
		context,
		executable
	})
	if (!installed_path) return

	const relative_root =
		vscode.workspace.getWorkspaceFolder(vscode.Uri.file(installed_path))?.uri
			.fsPath ?? project

	const fmt_message = message
		.replaceAll("{installed/updated}", any_rpe ? "updated" : "installed")
		.replaceAll(
			"{installed_path}",
			path.dirname(path.relative(relative_root, installed_path))
		)

	if (!context.globalState.get("hideRpeInstallUpdateMessage") || force) {
		const options = ["OK"]

		if (installed_path.endsWith(".rpe.py")) {
			// since .rpe binaries are not human readable, vscode doesn't have
			// a built-in way to view them. so we only offer this option for
			// .rpe.py files.
			options.push("Reveal")
		}

		if (!force) {
			options.push("Don't show again")
		}

		vscode.window
			.showInformationMessage(fmt_message, ...options)
			.then(async (selection) => {
				if (selection === "Reveal") {
					await show_file(installed_path)
				}
				if (selection === "Don't show again") {
					await context.globalState.update("hideRpeInstallUpdateMessage", true)
				}
			})
	}

	return installed_path
}
