import * as vscode from "vscode"
import path from "upath"
import sortPaths from "sort-paths"
import { get_logger } from "./log"
import { get_user_ignore_pattern } from "./config"
import { path_exists } from "./path"

const logger = get_logger()

async function scan_workspace_projects(
	folders: readonly vscode.WorkspaceFolder[],
	ignore_pattern: string
): Promise<Map<string, string[]>> {
	const workspace_games = new Map<string, string[]>()

	for (const workspace of folders) {
		const pattern = new vscode.RelativePattern(workspace, "**/game/**/*.rpy")
		const files = await vscode.workspace.findFiles(pattern, ignore_pattern)
		const dirs = new Set(files.map((file) => path.dirname(file.fsPath)))
		logger.trace(`dirs in workspace: ${[...dirs.values()]}`)

		const games = new Set<string>()

		for (const dir of dirs) {
			const relative = path.relative(workspace.uri.fsPath, dir)
			const parts = relative.split(path.sep)

			for (const [i, part] of Array.from(parts.entries()).reverse()) {
				if (part === "game") {
					const full_path = path.join(
						workspace.uri.fsPath,
						...parts.slice(0, i)
					)

					games.add(full_path)
				}
			}
		}

		if (games.size > 0) {
			workspace_games.set(
				workspace.uri.fsPath,
				sortPaths(Array.from(games), path.sep)
			)
		}
	}

	return workspace_games
}

let project_cache:
	{ key: string; projects: Promise<Map<string, string[]>> } | undefined

export function invalidate_projects(): void {
	project_cache = undefined
}

function start_scan(
	key: string,
	folders: readonly vscode.WorkspaceFolder[],
	ignore_pattern: string
): Promise<Map<string, string[]>> {
	const projects = scan_workspace_projects(folders, ignore_pattern)
	const entry = { key, projects }
	project_cache = entry

	// a failed scan is retried on the next lookup
	projects.catch(() => {
		if (project_cache === entry) project_cache = undefined
	})

	return projects
}

async function workspace_projects(): Promise<Map<string, string[]>> {
	const folders = vscode.workspace.workspaceFolders ?? []
	const ignore_pattern = await get_user_ignore_pattern()
	const key = JSON.stringify([
		folders.map((folder) => folder.uri.toString()),
		ignore_pattern
	])

	if (project_cache?.key !== key) {
		return start_scan(key, folders, ignore_pattern)
	}

	const projects = await project_cache.projects

	// the file watcher only reports scripts, so a project folder that was
	// deleted or renamed as a whole shows up here instead
	const intact = await Promise.all(
		Array.from(projects.values())
			.flat()
			.map((project) => path_exists(path.join(project, "game")))
	)

	return intact.every(Boolean)
		? projects
		: start_scan(key, folders, ignore_pattern)
}

export async function find_projects_in_workspaces(): Promise<string[]>
export async function find_projects_in_workspaces(
	groups: boolean
): Promise<Map<string, string[]>>
export async function find_projects_in_workspaces(
	groups = false
): Promise<string[] | Map<string, string[]>> {
	const workspace_games = await workspace_projects()

	if (groups) {
		return new Map(workspace_games)
	} else {
		return Array.from(workspace_games.values()).flat()
	}
}

interface WorkspaceQuickPick extends vscode.QuickPickItem {
	value?: string
}

export async function prompt_projects_in_workspaces(
	context: vscode.ExtensionContext,
	silent = false
): Promise<string | undefined> {
	const workspaces = await find_projects_in_workspaces(true)

	if (workspaces.size === 0) {
		if (!silent)
			vscode.window.showErrorMessage(
				"No Ren'Py project in workspace. Workspace must contain a directory 'game' with .rpy files",
				"OK"
			)
		return
	}

	// short circuit if there is only one project
	if (Array.from(workspaces.values()).flat().length === 1) {
		return Array.from(workspaces.values()).flat()[0]
	}

	const options: WorkspaceQuickPick[] = []

	for (const [workspace, games] of workspaces.entries()) {
		options.push(
			{
				label: workspace,
				kind: vscode.QuickPickItemKind.Separator
			},
			...games.map((game) => ({
				label: "$(folder) " + path.basename(game),
				description:
					path.basename(game) === path.relative(workspace, game)
						? undefined
						: path.relative(workspace, path.resolve(game, "..")),
				value: game
			}))
		)
	}

	const selection = await vscode.window.showQuickPick(options, {
		placeHolder: "Select a project",
		matchOnDescription: true
	})

	return selection?.value
}
