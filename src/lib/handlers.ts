import * as vscode from "vscode"
import { get_config } from "./config"
import { get_logger } from "./log"
import { ProcessManager } from "./process"
import { WarpSocketService } from "./socket"
import { uninstall_rpes, update_existing_rpes } from "./rpe"
import { find_projects_in_workspaces, invalidate_projects } from "./project"

const logger = get_logger()

export function register_handlers(
	context: vscode.ExtensionContext,
	pm: ProcessManager,
	wss: WarpSocketService
) {
	const save_text_handler = vscode.workspace.onWillSaveTextDocument(
		async ({ document }) => {
			try {
				if (!document.fileName.endsWith(".rpy")) return
				if (document.isDirty === false) return
				if (get_config("setAutoReloadOnSave") !== true) return

				if (vscode.window.activeTextEditor?.selection.active.line === undefined)
					return

				for (const process of pm) {
					if (!process.socket) continue

					logger.info("reloading process on save", process.pid)
					await process.set_autoreload()
				}
			} catch (error: unknown) {
				logger.error(error as Error)
			}
		}
	)
	context.subscriptions.push(save_text_handler)

	vscode.commands.executeCommand(
		"setContext",
		"renpyWarp.renpyExtensionsEnabled",
		get_config("renpyExtensionsEnabled") === "Enabled"
	)
	const on_server_relevant_change = async () => {
		logger.info("server settings changed")

		const extensions_enabled =
			get_config("renpyExtensionsEnabled") === "Enabled"

		vscode.commands.executeCommand(
			"setContext",
			"renpyWarp.renpyExtensionsEnabled",
			extensions_enabled
		)

		if (!extensions_enabled) {
			wss.close()

			for (const folder of vscode.workspace.workspaceFolders ?? []) {
				await uninstall_rpes(folder.uri)
			}

			return
		}

		await update_existing_rpes(context)

		if (get_config("autoStartSocketServer")) {
			wss.start()
		} else {
			wss.close()
		}
	}

	const server_on_change = vscode.workspace.onDidChangeConfiguration((e) => {
		if (
			e.affectsConfiguration("renpyWarp.autoStartSocketServer") ||
			e.affectsConfiguration("renpyWarp.renpyExtensionsEnabled")
		) {
			on_server_relevant_change().catch((error) => {
				logger.error("failed to apply server settings:", error)
			})
		}
	})

	// a new sdk can need a new rpe, but it never changes whether the server runs
	const on_version_file_change = () => {
		if (get_config("renpyExtensionsEnabled") !== "Enabled") return

		update_existing_rpes(context).catch((error) => logger.error(error))
	}

	const version_file_watcher =
		vscode.workspace.createFileSystemWatcher("**/.renpy-version")
	version_file_watcher.onDidCreate(on_version_file_change)
	version_file_watcher.onDidChange(on_version_file_change)
	version_file_watcher.onDidDelete(on_version_file_change)

	const on_project_change = () => {
		find_projects_in_workspaces()
			.then((projects) =>
				vscode.commands.executeCommand(
					"setContext",
					"renpyWarp.hasProject",
					projects.length > 0
				)
			)
			.catch((error) => logger.error(error))
	}

	on_project_change()

	// a checkout or a copy can create many scripts at once
	let project_change_timeout: NodeJS.Timeout | undefined

	const on_script_change = () => {
		invalidate_projects()

		clearTimeout(project_change_timeout)
		project_change_timeout = setTimeout(on_project_change, 250)
	}

	const workspace_folders_on_change =
		vscode.workspace.onDidChangeWorkspaceFolders(() => {
			on_project_change()
			sync_has_launch_config()
		})

	sync_has_launch_config()

	const launch_config_on_change = vscode.workspace.onDidChangeConfiguration(
		(e) => {
			if (e.affectsConfiguration("launch")) sync_has_launch_config()
		}
	)

	const project_file_watcher = vscode.workspace.createFileSystemWatcher(
		"**/game/**/*.rpy",
		false,
		true,
		false
	)
	project_file_watcher.onDidCreate(on_script_change)
	project_file_watcher.onDidDelete(on_script_change)

	context.subscriptions.push(
		{ dispose: () => clearTimeout(project_change_timeout) },
		server_on_change,
		version_file_watcher,
		workspace_folders_on_change,
		launch_config_on_change,
		project_file_watcher
	)
}

function sync_has_launch_config() {
	const scopes = [
		undefined,
		...(vscode.workspace.workspaceFolders ?? []).map((folder) => folder.uri)
	]

	const has_launch_config = scopes.some((scope) =>
		vscode.workspace
			.getConfiguration("launch", scope)
			.get<vscode.DebugConfiguration[]>("configurations", [])
			.some((config) => config?.type === "renpyWarp")
	)

	vscode.commands.executeCommand(
		"setContext",
		"renpyWarp.hasLaunchConfig",
		has_launch_config
	)
}
