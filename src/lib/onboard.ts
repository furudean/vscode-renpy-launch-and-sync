import * as vscode from "vscode"
import semver from "semver"
import { get_version } from "./sh"
import { set_config, set_config_exclusive } from "./config"
import { get_logger } from "./log"

const logger = get_logger()

export const EXTENSION_ID = "PaisleySoftworks.renpyWarp"

/** oldest ren'py the rpe runs on */
export const MIN_RPE_VERSION = "8.1.0"

/**
 * Prompts the user to configure RPE extensions preferences and sets it.
 *
 * Returns `false` if the user cancels the prompt.
 */
export async function prompt_configure_extensions(
	executable: string[]
): Promise<boolean | void> {
	const selection_map: Record<string, () => Promise<void>> = {
		"Always use extensions (recommended)": async () => {
			await set_config_exclusive("renpyExtensionsEnabled", "Enabled")
		},
		"Use extensions in this project": async () => {
			await set_config("renpyExtensionsEnabled", "Enabled", true)
		},
		"Disable extensions in project": async () => {
			await set_config("renpyExtensionsEnabled", "Disabled", true)

			vscode.window.showInformationMessage(
				"Ren'Py extension features disabled for this project"
			)
		},
		"Never install extensions": async () => {
			await set_config_exclusive("renpyExtensionsEnabled", "Disabled")

			vscode.window.showInformationMessage(
				"Ren'Py extension features disabled globally"
			)
		}
	}

	const renpy_version = await get_version(executable)

	if (semver.gte(renpy_version.semver, MIN_RPE_VERSION)) {
		const selection = await vscode.window.showQuickPick(
			Object.keys(selection_map),
			{
				ignoreFocusOut: true,
				title:
					"Ren'Py and VSCode can be synchronized by installing an extension in your Ren'Py project",
				placeHolder: "How should extensions be installed?"
			}
		)

		if (!selection) return false

		await selection_map[selection]()
	} else {
		vscode.window.showInformationMessage(
			`Extensions are only supported on Ren'Py ${MIN_RPE_VERSION} or higher (is ${renpy_version.semver})`,
			"OK"
		)
	}
}

export async function prompt_not_rpy8_invalid_configuration(
	version_str: string,
	project_root?: string
) {
	const selection = await vscode.window.showWarningMessage(
		`Ren'Py version must be ${MIN_RPE_VERSION} or newer to use extensions (is ${version_str})`,
		"OK",
		"Disable for this project",
		"Update SDK Path"
	)

	if (selection === "Update SDK Path") {
		vscode.commands.executeCommand("renpyWarp.setSdkPath", project_root)
		return
	}

	if (selection === "Disable for this project") {
		await set_config("renpyExtensionsEnabled", "Disabled", true)
	}

	return
}

export async function open_walkthrough() {
	await run_command(resolve_route("/walkthrough", "")!)
}

export async function prompt_getting_started(context: vscode.ExtensionContext) {
	if (context.globalState.get("hideGettingStartedPrompt")) return
	if (context.extensionMode === vscode.ExtensionMode.Test) return

	const selection = await vscode.window.showInformationMessage(
		"Would you like to read the getting started guide for Ren'Py Warp and Sync?",
		"Open",
		"Not now",
		"Don't show again"
	)

	if (selection === "Open") {
		await open_walkthrough()
	}

	if (selection === "Open" || selection === "Don't show again") {
		await context.globalState.update("hideGettingStartedPrompt", true)
	}
}

interface RouteCommand {
	command: string
	args: unknown[]
}

/**
 * paths of `vscode://<extension id>/<path>` links. any website can open these,
 * so each route runs one fixed command. the query only fills in arguments
 */
const routes: Record<string, (query: string) => RouteCommand> = {
	"/walkthrough": () => ({
		command: "workbench.action.openWalkthrough",
		args: [`${EXTENSION_ID}#gettingStarted`, false]
	}),
	"/manual": () => ({ command: "renpyWarp.openManual", args: [] }),
	"/settings": (query) => ({
		command: "workbench.action.openSettings",
		args: query ? [query] : []
	}),
	"/features": () => ({
		command: "extension.open",
		args: [EXTENSION_ID, "features"]
	}),
	"/run-and-debug": () => ({ command: "workbench.view.debug", args: [] }),
	"/launch-config": () => ({
		command: "workbench.action.debug.configure",
		args: []
	}),
	"/debug-console": () => ({
		command: "workbench.debug.action.focusRepl",
		args: []
	}),
	"/set-sdk-path": () => ({ command: "renpyWarp.setSdkPath", args: [] }),
	"/toggle-follow-cursor": () => ({
		command: "renpyWarp.toggleFollowCursor",
		args: []
	}),
	"/cycle-follow-cursor-direction": () => ({
		command: "renpyWarp.cycleFollowCursorDirection",
		args: []
	})
}

export function resolve_route(
	path: string,
	query: string
): RouteCommand | undefined {
	return Object.hasOwn(routes, path) ? routes[path](query) : undefined
}

async function run_command({ command, args }: RouteCommand) {
	await vscode.commands.executeCommand(command, ...args)
}

export function register_uri_handler(context: vscode.ExtensionContext) {
	context.subscriptions.push(
		vscode.window.registerUriHandler({
			async handleUri(uri) {
				const route = resolve_route(uri.path, uri.query)

				if (!route) {
					logger.warn(`no uri handler for ${uri.toString()}`)
					return
				}

				await run_command(route)
			}
		})
	)
}
