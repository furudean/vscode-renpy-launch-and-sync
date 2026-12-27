import * as vscode from "vscode"

import { ProcessManager } from "./lib/process/manager"
import {
	FollowCursorService,
	has_cursor_drifted,
	sync_target
} from "./lib/follow_cursor"
import { get_logger, show_error_with_logs } from "./lib/log"
import { get_config, init_config_cache } from "./lib/config"
import { StatusBar } from "./lib/status_bar"
import {
	CurrentLineSocketMessage,
	get_message_handler,
	WarpSocketService
} from "./lib/socket"
import { register_commands } from "./lib/commands"
import { register_manual } from "./lib/manual"
import { update_existing_rpes } from "./lib/rpe"
import { register_handlers } from "./lib/handlers"
import { DecorationService } from "./lib/decoration"
import {
	AnyProcess,
	active_target_process,
	focused_process
} from "./lib/process"
import type { RenpyDebugConfigurationProvider } from "./lib/debug"
import {
	download_sdk,
	list_downloaded_sdks,
	uninstall_sdk
} from "./lib/download"
import { launch_renpy } from "./lib/launch"
import { register_debugger } from "./lib/debug"
import { VersionFileAnnotations } from "./lib/version_file"
import { prompt_getting_started, register_uri_handler } from "./lib/onboard"

const logger = get_logger()

export interface ExtensionApi {
	pm: ProcessManager
	/** sdk management with the extension context already bound, for the e2e tests */
	sdk: {
		download: (
			url: string | URL,
			name: string,
			validate?: boolean
		) => Promise<string | undefined>
		list: () => Promise<string[]>
		uninstall: (sdk_path: string) => Promise<void>
	}
	/**
	 * launches ren'py without registering the process with `pm`, so its
	 * socket connection is picked up as an unmanaged/external process. for
	 * the e2e tests
	 */
	launch_unmanaged: () => Promise<AnyProcess | undefined>
	ipc_path: string
	debug_provider: RenpyDebugConfigurationProvider
	follow_cursor: FollowCursorService
}

export function activate(context: vscode.ExtensionContext): ExtensionApi {
	init_config_cache(context)

	const status_bar = new StatusBar(context)
	const version_annotations = new VersionFileAnnotations(context)
	const follow_cursor = new FollowCursorService({ context, status_bar })
	const pm = new ProcessManager()
	const ds = new DecorationService({ context })
	const wss = new WarpSocketService({
		message_handler: get_message_handler(follow_cursor),
		pm,
		status_bar,
		context
	})

	context.subscriptions.push(
		pm,
		follow_cursor,
		status_bar,
		version_annotations,
		ds,
		wss
	)

	function sync_process_count() {
		vscode.commands.executeCommand(
			"setContext",
			"renpyWarp.runningProcesses",
			pm.length
		)
		status_bar.update(() => ({ running_processes: pm.length }))

		version_annotations.refresh()
	}

	let drifted_cursor: CurrentLineSocketMessage | undefined
	let cursor_drift_timeout: NodeJS.Timeout | undefined

	function set_cursor_drifted(drifted: boolean) {
		const cursor = drifted
			? sync_target(pm, follow_cursor)?.last_cursor
			: undefined

		if (
			cursor?.path === drifted_cursor?.path &&
			cursor?.line === drifted_cursor?.line
		) {
			return
		}

		drifted_cursor = cursor
		status_bar.update(() => ({ drifted_cursor: cursor }))
	}

	function refresh_cursor_drift() {
		if (!has_cursor_drifted(sync_target(pm, follow_cursor))) {
			clearTimeout(cursor_drift_timeout)
			cursor_drift_timeout = undefined
			set_cursor_drifted(false)
			return
		}

		// already shown, or already waiting to be. restarting the wait on
		// every scroll would hold it off until the scrolling stops
		if (drifted_cursor) {
			set_cursor_drifted(true)
			return
		}
		if (cursor_drift_timeout) return

		// the editor and ren'py fall out of step for a moment whenever follow
		// cursor has one catch up to the other, so only count drift that
		// outlasts that
		if (!follow_cursor.active_process) {
			set_cursor_drifted(true)
			return
		}

		cursor_drift_timeout = setTimeout(() => {
			cursor_drift_timeout = undefined
			set_cursor_drifted(has_cursor_drifted(sync_target(pm, follow_cursor)))
		}, 200)
	}

	context.subscriptions.push(
		{ dispose: () => clearTimeout(cursor_drift_timeout) },
		vscode.window.onDidChangeTextEditorSelection(refresh_cursor_drift),
		vscode.window.onDidChangeActiveTextEditor(refresh_cursor_drift),
		vscode.window.onDidChangeTextEditorVisibleRanges(refresh_cursor_drift),
		vscode.workspace.onDidChangeConfiguration((e) => {
			if (e.affectsConfiguration("renpyWarp.followCursorBehavior")) {
				refresh_cursor_drift()
			}
		})
	)

	async function follow(rpp: AnyProcess | undefined) {
		if (
			!follow_cursor.enabled ||
			get_config("renpyExtensionsEnabled") !== "Enabled" ||
			!rpp ||
			rpp === follow_cursor.active_process
		) {
			return
		}

		await follow_cursor.set(rpp)

		if (pm.length > 1) {
			status_bar.notify(`$(debug-line-by-line) Now following pid ${rpp.pid}`)
		}
	}

	let pm_init = false
	pm.on("exit", (rpp) => {
		sync_process_count()
		refresh_cursor_drift()

		if (pm.length === 0) {
			pm_init = false
		}

		// listener order decides whether the followed game has let go yet
		if (!follow_cursor.active_process || follow_cursor.active_process === rpp) {
			follow(active_target_process(pm)).catch((error) => logger.error(error))
		}
	})
	pm.on("attach", async (rpp) => {
		sync_process_count()

		ds.track(rpp)

		rpp.on("cursorChange", refresh_cursor_drift)
		refresh_cursor_drift()

		if (
			get_config("renpyExtensionsEnabled") === "Enabled" &&
			get_config("followCursorOnLaunch") &&
			!pm_init
		) {
			logger.info("enabling follow cursor for new process")
			await follow_cursor.set(rpp)
		} else {
			// a new game is only followed once its session is the selected one
			await follow(active_target_process(pm))
		}

		pm_init = true
	})

	// selecting another kind of session leaves following where it was
	context.subscriptions.push(
		vscode.debug.onDidChangeActiveDebugSession(() => {
			follow(focused_process(pm))
				.catch((error) => logger.error(error))
				.finally(refresh_cursor_drift)
		})
	)

	register_commands(context, pm, status_bar, follow_cursor, wss)
	register_manual(context)
	const debug_provider = register_debugger(context, pm, wss)
	register_handlers(context, pm, wss)
	register_uri_handler(context)

	prompt_getting_started(context).catch((error) => logger.error(error))

	if (get_config("renpyExtensionsEnabled") === "Enabled") {
		update_existing_rpes(context).catch((error) => {
			logger.error(error)
			void show_error_with_logs("Failed to install/update RPE on startup", "OK")
		})

		if (get_config("autoStartSocketServer")) {
			wss.start().catch((error) => {
				logger.error("failed to start socket server:", error)
			})
		}
	}

	return {
		pm,
		sdk: {
			download: (url, name, validate) =>
				download_sdk(url, name, context, validate),
			list: () => list_downloaded_sdks(context),
			uninstall: (sdk_path) => uninstall_sdk(sdk_path, context)
		},
		launch_unmanaged() {
			return launch_renpy({ context, pm, wss, register: false })
		},
		ipc_path: wss.ipc_path,
		debug_provider,
		follow_cursor
	}
}

export function deactivate() {
	logger.dispose()
}
