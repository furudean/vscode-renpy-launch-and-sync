import * as vscode from "vscode"
import { get_config, show_file } from "./config"
import { launch_renpy, launch_sdk } from "./launch"
import { start_renpy } from "./debug"
import { prompt_configure_extensions } from "./onboard"
import {
	find_projects_in_workspaces,
	prompt_projects_in_workspaces
} from "./project"
import { get_sdk_path, prompt_sdk_quick_pick } from "./sdk"
import { prompt_install_rpe, uninstall_rpes } from "./rpe"
import { get_executable } from "./sh"
import { WarpSocketService } from "./socket"
import {
	ManagedProcess,
	ProcessManager,
	active_target_process
} from "./process"
import { StatusBar } from "./status_bar"
import {
	FollowCursorService,
	sync_editor_to_last_known_line,
	sync_target
} from "./follow_cursor"
import { get_logger } from "./log"
import { is_system_label } from "./label"
import { get_statements, warp_refusal, warp_target } from "./script"
import path from "upath"
import fs from "node:fs/promises"

const logger = get_logger()

async function wait_for_success(p: ManagedProcess): Promise<void> {
	const code = await p.wait_for_exit()
	if (code === 0) return

	for (const line of p.take_output_backlog()) logger.error(line)

	throw new Error(`ren'py exited with code ${code}`)
}

export function get_commands(
	context: vscode.ExtensionContext,
	pm: ProcessManager,
	status_bar: StatusBar,
	follow_cursor: FollowCursorService,
	wss: WarpSocketService
) {
	const commands: Record<
		string,
		(...args: unknown[]) => Promise<unknown> | unknown
	> = {
		"renpyWarp.warpToLine": async () => {
			const editor = vscode.window.activeTextEditor
			if (!editor) return

			const line = editor.selection.active.line
			const target = warp_target(get_statements(editor.document), line)

			// an explicit warp takes any statement the game can play, since
			// the user asked for this one rather than happening to sit on it
			if (!target?.warpable) {
				vscode.window.showErrorMessage(warp_refusal(target, line), "OK")
				return
			}

			try {
				await start_renpy({
					intent: "Starting Ren'Py at line...",
					file: editor.document.uri.fsPath,
					line: target.warp_line,
					pm,
					status_bar
				})
			} catch (error: unknown) {
				logger.error(error as Error)
				vscode.window
					.showErrorMessage("Failed to warp to line", "OK", "Open Output")
					.then((selection) => {
						if (selection !== "Open Output") return
						logger.show()
					})
			}
		},

		"renpyWarp.jumpToLabel": async () => {
			if (get_config("renpyExtensionsEnabled") !== "Enabled") {
				vscode.window.showErrorMessage(
					"Ren'Py extensions must be enabled to use this feature",
					"OK"
				)
				return
			}

			let process = active_target_process(pm)
			const new_process = process === undefined

			if (process === undefined) {
				process = await start_renpy({
					pm,
					status_bar,
					env: { RENPY_SKIP_SPLASHSCREEN: "1" }
				})
				if (process === undefined) return
			}

			const storage_key = `renpyWarp.jumpToLabel.${process.project_root}`

			const favorites: string[] = context.workspaceState.get(storage_key) ?? []

			async function save_favorites() {
				await context.workspaceState.update(storage_key, favorites)
			}

			const quick_pick = vscode.window.createQuickPick()
			quick_pick.placeholder = "Select a label to jump to"
			quick_pick.busy = true
			quick_pick.ignoreFocusOut = new_process // focus might be lost on new process
			quick_pick.keepScrollPosition = true

			function map_label(label: string): vscode.QuickPickItem {
				const is_favorite = favorites.includes(label)
				const fav_index = favorites.indexOf(label)
				const is_first = fav_index === 0
				const is_last = fav_index === favorites.length - 1

				const buttons: vscode.QuickInputButton[] = []

				if (is_favorite) {
					if (!is_first)
						buttons.push({
							iconPath: new vscode.ThemeIcon("arrow-up"),
							tooltip: "Move up"
						})
					if (!is_last)
						buttons.push({
							iconPath: new vscode.ThemeIcon("arrow-down"),
							tooltip: "Move down"
						})
					buttons.push({
						iconPath: new vscode.ThemeIcon("star-full"),
						tooltip: "Remove favorite"
					})
				} else {
					buttons.push({
						iconPath: new vscode.ThemeIcon("star"),
						tooltip: "Make favorite"
					})
				}

				return {
					label,
					iconPath:
						process?.current_label === label
							? new vscode.ThemeIcon("arrow-right")
							: new vscode.ThemeIcon("blank"),
					buttons
				}
			}

			function build_items(labels: string[]): vscode.QuickPickItem[] {
				const _labels = [...labels].sort()

				const fav_labels = favorites.filter((l) => _labels.includes(l))
				const other_labels = _labels.filter((l) => !favorites.includes(l))

				const items: vscode.QuickPickItem[] = []

				if (fav_labels.length > 0) {
					items.push({
						label: "Favorites",
						kind: vscode.QuickPickItemKind.Separator
					})
					items.push(...fav_labels.map(map_label))
				}

				if (other_labels.length > 0) {
					items.push({
						label: "",
						kind: vscode.QuickPickItemKind.Separator
					})
					items.push(...other_labels.map(map_label))
				}

				return items
			}

			let filtered_labels: string[] = []

			quick_pick.show()

			quick_pick.onDidTriggerItemButton(async (e) => {
				const label = e.item.label
				const fav_index = favorites.indexOf(label)
				const is_favorite = fav_index !== -1

				if (e.button.tooltip === "Move up" && fav_index > 0) {
					favorites.splice(fav_index, 1)
					favorites.splice(fav_index - 1, 0, label)
				} else if (
					e.button.tooltip === "Move down" &&
					fav_index < favorites.length - 1
				) {
					favorites.splice(fav_index, 1)
					favorites.splice(fav_index + 1, 0, label)
				} else if (is_favorite) {
					favorites.splice(fav_index, 1)
				} else {
					favorites.push(label)
				}

				await save_favorites()
				quick_pick.items = build_items(filtered_labels)
			})

			const promise = new Promise<string | void>((resolve) => {
				quick_pick.onDidAccept(async () => {
					const selection = quick_pick.selectedItems[0]

					if (selection === undefined || process.dead) {
						resolve()
						return
					}

					try {
						await process.jump_to_label(selection.label)

						status_bar.notify(
							`$(debug-line-by-line) Jumped to label '${selection.label}'`
						)
					} catch (error) {
						logger.error("failed to jump to label:", error)
						vscode.window.showErrorMessage(
							`Failed to jump to label '${selection.label}'`,
							"OK"
						)
					}

					resolve()
				})

				quick_pick.onDidHide(() => {
					resolve(undefined)
				})
			})

			promise.finally(() => {
				quick_pick.dispose()
			})
			;(async () => {
				try {
					await process.wait_for_socket(5000)
					await process.wait_for_labels(1000)

					if (process.labels !== undefined) {
						filtered_labels = process.labels
							.filter((label) => !is_system_label(label))
							.sort()

						quick_pick.items = build_items(filtered_labels)
					}
				} catch (e: unknown) {
					vscode.window.showWarningMessage("Failed to connect to Ren'Py: " + e)
					quick_pick.dispose()
				} finally {
					quick_pick.busy = false
				}
			})()

			return promise
		},

		"renpyWarp.toggleFollowCursor": async () => {
			if (follow_cursor.enabled) {
				follow_cursor.off()

				if (!pm.length) status_bar.flash_follow_cursor()
			} else {
				const process = active_target_process(pm)

				if (process) {
					await follow_cursor.catch_up(process)
				} else {
					follow_cursor.enabled = true
					status_bar.update(() => ({ is_follow_cursor: true }))
					status_bar.flash_follow_cursor()
					return
				}

				await follow_cursor.set(process)
			}
		},

		"renpyWarp.cycleFollowCursorDirection": async () => {
			await follow_cursor.cycle_direction()
		},

		"renpyWarp.syncCursorPosition": async () => {
			const recent = sync_target(pm, follow_cursor)

			if (recent?.last_cursor === undefined) {
				vscode.window.showInformationMessage(
					"Sync Cursor Position: No cursor reported from process yet",
					"OK"
				)
				return
			}

			await sync_editor_to_last_known_line(recent)
		},

		"renpyWarp.installRpe": async () => {
			const projects = await find_projects_in_workspaces()
			for (const project_root of projects) {
				const sdk_path = await get_sdk_path(context, true, project_root)
				if (!sdk_path) continue

				const executable = await get_executable(sdk_path)
				if (!executable) continue

				await prompt_install_rpe({
					project: project_root,
					executable,
					context
				})
			}
		},

		"renpyWarp.uninstallRpe": async () => {
			const sdk_path = await get_sdk_path(context, false)
			if (!sdk_path) return

			for (const folder of vscode.workspace.workspaceFolders ?? []) {
				await uninstall_rpes(folder.uri)
			}
			vscode.window.showInformationMessage(
				"Ren'Py extensions were successfully uninstalled from the project"
			)
		},

		"renpyWarp.setSdkPath": async (
			...args: unknown[]
		): Promise<string | undefined> => {
			const project_root = args[0] as string | undefined
			const options = args[1] as { unset?: boolean } | undefined
			const fs_path = await prompt_sdk_quick_pick(
				context,
				project_root,
				options
			)

			return fs_path || undefined
		},

		"renpyWarp.setExtensionsPreference": async () => {
			const sdk_path = await get_sdk_path(context)
			if (!sdk_path) return

			const executable = await get_executable(sdk_path, true)
			if (!executable) return

			await prompt_configure_extensions(executable)
		},

		"renpyWarp.startSocketServer": async () => {
			if (get_config("renpyExtensionsEnabled") === "Enabled") {
				await wss.start()
			} else {
				vscode.window.showErrorMessage(
					"Ren'Py extensions must be enabled to use the socket server",
					"OK"
				)
			}
		},

		"renpyWarp.stopSocketServer": () => {
			wss.close()
		},

		"renpyWarp.launchSDK": async () => {
			const sdk_path = await get_sdk_path(context)
			if (!sdk_path) return

			const executable = await get_executable(sdk_path, true)
			if (!executable) return

			await launch_sdk({ sdk_path, executable })
		},

		"renpyWarp.lint": async () => {
			try {
				const project_root = await prompt_projects_in_workspaces(context)
				if (!project_root) return

				const sdk_path = await get_sdk_path(context, true, project_root)
				if (!sdk_path) return

				// same place the launcher writes its lint report
				// https://github.com/renpy/renpy/blob/8646cd3f39dd74a17d52d1b882697b24574078d9/launcher/game/front_page.rpy#L274-L288
				const lint_txt = path.join(
					sdk_path,
					"tmp",
					path.basename(project_root),
					"lint.txt"
				)
				await fs.mkdir(path.dirname(lint_txt), { recursive: true })

				const p = await launch_renpy({
					intent: "Linting project...",
					command: ["lint", lint_txt],
					register: false,
					project_root,
					context,
					pm,
					wss
				})
				if (!p) return

				await wait_for_success(p)
				await show_file(lint_txt)
			} catch (error: unknown) {
				logger.error(error as Error)
				vscode.window
					.showErrorMessage(
						"Failed to lint project. Check the output for more details.",
						"OK",
						"Open Output"
					)
					.then((selection) => {
						if (selection !== "Open Output") return
						logger.show()
					})
			}
		},

		"renpyWarp.rmpersistent": async () => {
			try {
				const p = await launch_renpy({
					intent: "Removing persistent data...",
					command: ["rmpersistent"],
					register: false,
					context,
					pm,
					wss
				})
				if (!p) return

				await wait_for_success(p)
				vscode.window.showInformationMessage(
					"Persistent data was deleted",
					"OK"
				)
			} catch (error: unknown) {
				logger.error(error as Error)
				vscode.window
					.showErrorMessage(
						"Failed to delete persistent data. Check the output for more details.",
						"OK",
						"Open Output"
					)
					.then((selection) => {
						if (selection !== "Open Output") return
						logger.show()
					})
			}
		},
		"renpyWarp.forceRecompile": async () => {
			try {
				const p = await launch_renpy({
					intent: "Force recompiling project...",
					command: ["compile"],
					register: false,
					context,
					pm,
					wss
				})
				if (!p) return

				await wait_for_success(p)
			} catch (error: unknown) {
				logger.error(error as Error)
				vscode.window
					.showErrorMessage(
						"Failed to recompile project. Check the output for more details.",
						"OK",
						"Open Output"
					)
					.then((selection) => {
						if (selection !== "Open Output") return
						logger.show()
					})
			}
		},

		"renpyWarp.openManual": async () => {
			await vscode.commands.executeCommand(
				"markdown.showPreview",
				vscode.Uri.joinPath(context.extensionUri, "dist/docs/MANUAL.md")
			)
		},

		"renpyWarp.resetExtensionState": async () => {
			for (const state of [context.workspaceState, context.globalState]) {
				for (const key of state.keys()) {
					await state.update(key, undefined)
				}
			}
			vscode.window.showInformationMessage("Extension state cleared", "OK")
		}
	}

	return commands
}

export function register_commands(
	context: vscode.ExtensionContext,
	pm: ProcessManager,
	status_bar: StatusBar,
	follow_cursor: FollowCursorService,
	wss: WarpSocketService
) {
	const commands = get_commands(context, pm, status_bar, follow_cursor, wss)

	for (const [name, handler] of Object.entries(commands)) {
		context.subscriptions.push(vscode.commands.registerCommand(name, handler))
	}
}
