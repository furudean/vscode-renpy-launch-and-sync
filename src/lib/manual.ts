import * as vscode from "vscode"
import { EXTENSION_ID, resolve_route } from "./onboard"

const VIEW_TYPE = "renpyWarp.manual"

let panel: vscode.WebviewPanel | undefined

export function register_manual(context: vscode.ExtensionContext) {
	context.subscriptions.push(
		vscode.window.registerWebviewPanelSerializer(VIEW_TYPE, {
			deserializeWebviewPanel: (restored) => show_manual(context, restored)
		})
	)
}

export async function open_manual(context: vscode.ExtensionContext) {
	if (panel) {
		panel.reveal()
		return
	}

	if (!markdown_extension()) {
		void vscode.window.showErrorMessage(
			"vscode.markdown-language-features is not installed"
		)
		return
	}

	await show_manual(
		context,
		vscode.window.createWebviewPanel(VIEW_TYPE, "", vscode.ViewColumn.Active, {
			enableFindWidget: true,
			retainContextWhenHidden: true
		})
	)
}

async function show_manual(
	context: vscode.ExtensionContext,
	target: vscode.WebviewPanel
) {
	const markdown = markdown_extension()
	if (!markdown || (panel && panel !== target)) {
		target.dispose()
		return
	}

	panel = target
	target.onDidDispose(() => {
		if (panel === target) panel = undefined
	})

	const docs = vscode.Uri.joinPath(context.extensionUri, "dist/docs")
	const assets = vscode.Uri.joinPath(context.extensionUri, "dist/assets")
	const markdown_media = vscode.Uri.joinPath(markdown.extensionUri, "media")

	const source = new TextDecoder().decode(
		await vscode.workspace.fs.readFile(vscode.Uri.joinPath(docs, "MANUAL.md"))
	)
	const rendered = await vscode.commands.executeCommand<string>(
		"markdown.api.render",
		source
	)
	const { html, commands } = rewrite_links(rendered, docs)
	const toc = build_toc(html)

	target.title = /^# (.+)$/m.exec(source)?.[1].trim() ?? ""
	target.iconPath = new vscode.ThemeIcon("warp-renpy")

	const webview = target.webview
	webview.options = {
		enableCommandUris: commands,
		localResourceRoots: [docs, assets, markdown_media]
	}
	const stylesheets = [
		vscode.Uri.joinPath(markdown_media, "markdown.css"),
		vscode.Uri.joinPath(markdown_media, "highlight.css"),
		vscode.Uri.joinPath(assets, "manual.css")
	]
		.map(
			(file) => `<link rel="stylesheet" href="${webview.asWebviewUri(file)}">`
		)
		.join("\n")

	webview.html = `<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${webview.cspSource} https: data:; style-src ${webview.cspSource} 'unsafe-inline';">
<base href="${webview.asWebviewUri(docs)}/">
${stylesheets}
</head>
<body class="vscode-body">
${toc("toc-side")}
<main>
${with_inline_toc(html, toc("toc-inline"))}
</main>
</body>
</html>`
}

function markdown_extension() {
	return vscode.extensions.getExtension("vscode.markdown-language-features")
}

function with_inline_toc(html: string, toc: string) {
	const index = html.search(/<h2\b/)
	return index === -1 ? html : html.slice(0, index) + toc + html.slice(index)
}

function build_toc(html: string) {
	const items = [
		...html.matchAll(/<h([2-3])\b[^>]*\bid="([^"]*)"[^>]*>(.*?)<\/h\1>/gs)
	].map(
		([, level, id, text]) =>
			`<li class="toc-h${level}"><a href="#${id}">${text.replace(/<[^>]*>/g, "")}</a></li>`
	)

	const list = `<ul>${items.join("")}</ul>`
	return (variant: string) => `<nav class="toc ${variant}">${list}</nav>`
}

function rewrite_links(html: string, docs: vscode.Uri) {
	const commands = new Set<string>()

	const rewritten = html.replace(/href="([^"]*)"/g, (match, href: string) => {
		const command = /^command:([^?]+)/.exec(href)
		if (command) {
			commands.add(command[1])
			return match
		}

		const route = vscode_link_route(href)
		if (route) {
			commands.add(route.command)
			return `href="command:${route.command}?${encodeURIComponent(JSON.stringify(route.args))}"`
		}

		if (href.startsWith("#") || /^[a-z][a-z0-9+.-]*:/i.test(href)) {
			return match
		}

		const file = vscode.Uri.joinPath(docs, decodeURI(href.split("#")[0]))
		commands.add("vscode.open")
		return `href="command:vscode.open?${encodeURIComponent(JSON.stringify([file]))}"`
	})

	return { html: rewritten, commands: [...commands] }
}

/** a `vscode://` link to this extension, through the vscode.dev redirect */
function vscode_link_route(href: string) {
	if (!href.startsWith("https://vscode.dev/redirect?")) return

	const target = new URL(href).searchParams.get("url")
	if (!target) return

	const uri = vscode.Uri.parse(target)
	if (
		uri.scheme !== "vscode" ||
		uri.authority.toLowerCase() !== EXTENSION_ID.toLowerCase()
	)
		return

	return resolve_route(uri.path, uri.query)
}
