import * as vscode from "vscode"

let logger: vscode.LogOutputChannel

export function get_logger(): vscode.LogOutputChannel {
	if (!logger) {
		logger = vscode.window.createOutputChannel(
			"Ren'Py Launch and Sync - Extension",
			{
				log: true
			}
		)
	}
	return logger
}

const SHOW_LOGS = "Show Logs"

export async function show_error_with_logs(
	message: string,
	...items: string[]
): Promise<string | undefined> {
	const selection = await vscode.window.showErrorMessage(
		message,
		...items,
		SHOW_LOGS
	)

	if (selection === SHOW_LOGS) get_logger().show()

	return selection
}
