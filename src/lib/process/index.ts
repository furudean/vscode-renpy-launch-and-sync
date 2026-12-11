import * as vscode from "vscode"
import child_process, { ChildProcess } from "node:child_process"
import { get_logger } from "../log"
import { ProcessManager } from "./manager"
import { EventEmitter } from "node:events"
import {
	AnySocketMessage,
	CurrentLineSocketMessage,
	SocketMessage
} from "../socket"
import { process_finished } from "../sh"
import { createInterface } from "node:readline"
import { is_system_label } from "../label"
import { WarpConnection } from "../socket/connection"

export const logger = get_logger()

const BACKLOG_LINES = 1000

export type ExitReason = "exited" | "detached"

interface ProcessEvents {
	exit: [reason: ExitReason]
	socketMessage: [message: AnySocketMessage]
	cursorChange: []
	canStepChange: [can_step: boolean]
	warped: []
	output: [line: string]
}

interface UnmanagedProcessOptions {
	pid: number
	project_root: string
	socket?: WarpConnection
	monitor?: boolean
}

export class UnmanagedProcess {
	pid: number
	project_root: string
	socket?: WarpConnection
	dead: boolean = false
	labels: string[] | undefined = undefined
	last_cursor?: CurrentLineSocketMessage = undefined
	current_label?: string = undefined
	debug_session_id?: string = undefined
	can_step: boolean = false

	warp_pending: boolean = false
	private warps_sent = 0
	private warp_generation = 0

	private emitter = new EventEmitter<ProcessEvents>()
	emit = this.emitter.emit.bind(this.emitter)
	on = this.emitter.on.bind(this.emitter)
	off = this.emitter.off.bind(this.emitter)
	once = this.emitter.once.bind(this.emitter)

	private check_alive_interval?: NodeJS.Timeout

	constructor({ pid, project_root, socket, monitor }: UnmanagedProcessOptions) {
		monitor = monitor ?? true

		this.pid = pid
		this.project_root = project_root
		this.socket = socket

		if (monitor) {
			const exited = () => {
				if (this.dead) return
				this.dead = true
				clearInterval(this.check_alive_interval)
				this.emit("exit", "exited")
			}

			this.on("socketMessage", (message) => {
				if (message.type === "close" && !message.reconnect) exited()
			})

			this.check_alive_interval = setInterval(async () => {
				if (await process_finished(this.pid)) exited()
			}, 1000)
		}

		this.on("socketMessage", (message) => {
			if (message.type === "list_labels") {
				this.labels = message.labels
			}
			if (message.type === "current_line" && !this.is_late(message)) {
				this.last_cursor = message
				this.warp_pending = false
				this.emit("cursorChange")
			}
			if (message.type === "current_label") {
				if (!is_system_label(message.label)) {
					this.current_label = message.label
				}

				const is_plumbing = is_system_label(message.label)
				// _return fires when context is released to the regular game flow
				const is_gameplay = !is_plumbing || message.label === "_return"
				this.set_can_step(is_gameplay)
			} else if (message.type !== "console_result") {
				this.set_can_step(true)
			}
		})

		this.on("warped", () => this.set_can_step(true))

		this.on("exit", () => {
			logger.debug(`process ${this.pid} got exit event`)
		})
	}

	private set_can_step(can_step: boolean): void {
		if (can_step === this.can_step) return
		this.can_step = can_step
		this.emit("canStepChange", can_step)
	}

	dispose() {
		this.socket?.close()
		clearInterval(this.check_alive_interval)
		this.emitter.removeAllListeners()
	}

	async kill(): Promise<void> {
		try {
			// SIGKILL bypasses "are you sure" dialog
			process.kill(this.pid, "SIGKILL")
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error
		}

		if (this.dead) return
		this.dead = true
		this.emit("exit", "exited")
		this.dispose()
	}

	detach(): void {
		if (this.dead) return

		this.emit("exit", "detached")
		this.dispose()
	}

	get socket_ready(): boolean {
		return this.socket?.open ?? false
	}

	private wait_until(
		predicate: () => boolean,
		{ timeout_ms, what }: { timeout_ms: number; what: string }
	): Promise<void> {
		return new Promise((resolve, reject) => {
			const finish = (error?: Error) => {
				clearTimeout(timeout)
				clearInterval(interval)

				if (error) {
					reject(error)
				} else {
					resolve()
				}
			}

			const timeout = setTimeout(
				() => finish(new Error(`timed out waiting for ${what}`)),
				timeout_ms
			)

			const interval = setInterval(() => {
				if (predicate()) {
					finish()
				} else if (this.dead) {
					finish(new Error(`process died before ${what}`))
				}
			}, 50)
		})
	}

	async wait_for_socket(timeout_ms: number): Promise<void> {
		if (this.socket_ready) return

		logger.info("waiting for socket connection from renpy window...")

		return vscode.window.withProgress(
			{
				title: "Waiting for connection to Ren'Py process...",
				location: vscode.ProgressLocation.Notification,
				cancellable: false
			},
			() =>
				this.wait_until(() => this.socket_ready, {
					timeout_ms,
					what: "socket connection"
				})
		)
	}

	async wait_for_labels(timeout_ms: number): Promise<void> {
		if (this.labels) return

		logger.info("waiting for labels from renpy window...")

		return this.wait_until(() => this.labels !== undefined, {
			timeout_ms,
			what: "labels"
		})
	}

	/** Send a message to the Ren'Py process over its socket */
	private async ipc(message: SocketMessage): Promise<void> {
		if (this.dead) throw new Error(`process ${this.pid} is not running`)

		await this.wait_for_socket(5000).catch((e) => {
			logger.error("failed to connect to socket:", e)
			throw e
		})

		let timeout: NodeJS.Timeout | undefined

		try {
			await Promise.race([
				this.socket!.send(message),
				new Promise((_, reject) => {
					timeout = setTimeout(() => reject(new Error("ipc timed out")), 1000)
				})
			])
			logger.debug("socket >", JSON.stringify(message))
		} finally {
			clearTimeout(timeout)
		}
	}

	/**
	 * @param line
	 * 1-indexed line number
	 */
	async warp_to_line(file: string, line: number) {
		const generation = ++this.warps_sent

		await this.ipc({
			type: "warp_to_line",
			file,
			line,
			generation
		})

		if (generation > this.warp_generation) {
			this.warp_generation = generation
			this.warp_pending = true
		}

		this.emit("warped")
	}

	is_late(message: CurrentLineSocketMessage): boolean {
		return (
			message.warp_generation !== undefined &&
			message.warp_generation !== this.warp_generation
		)
	}

	/**
	 * await this promise to ensure the process has reloaded and is ready to
	 * receive IPC
	 */
	async set_autoreload() {
		return this.ipc({
			type: "set_autoreload"
		})
	}

	/** ends the current interaction, so the game moves on to its next statement */
	async advance() {
		return this.ipc({
			type: "advance"
		})
	}

	async rollback() {
		return this.ipc({
			type: "rollback"
		})
	}

	async next_checkpoint() {
		return this.ipc({
			type: "next_checkpoint"
		})
	}

	async jump_to_label(label: string) {
		return this.ipc({
			type: "jump_to_label",
			label
		})
	}

	async focus_window() {
		return this.ipc({
			type: "focus_window"
		})
	}

	private console_nonce = 0

	async console(code: string): Promise<{ text: string; is_error: boolean }> {
		const nonce = ++this.console_nonce

		await this.ipc({ type: "console", nonce, code })

		return new Promise<{ text: string; is_error: boolean }>(
			(resolve, reject) => {
				const timeout = setTimeout(() => {
					this.off("socketMessage", on_message)
					reject(new Error("timed out waiting for console result"))
				}, 5000)

				const on_message = (message: AnySocketMessage) => {
					if (message.type !== "console_result" || message.nonce !== nonce)
						return

					clearTimeout(timeout)
					this.off("socketMessage", on_message)
					resolve({ text: message.text, is_error: message.is_error })
				}

				this.on("socketMessage", on_message)
			}
		)
	}
}

interface ManagedProcessOptions {
	process: ChildProcess
	project_root: string
	nonce: number
}

export class ManagedProcess extends UnmanagedProcess {
	private process: child_process.ChildProcess
	readonly nonce: number
	exit_code?: number | null

	private output_backlog: string[] = []

	constructor({ process, project_root, nonce }: ManagedProcessOptions) {
		if (!process.pid) {
			throw new Error("process must have a pid")
		}

		super({
			pid: process.pid,
			project_root,
			monitor: false
		})

		this.process = process
		this.nonce = nonce

		const on_line = (line: string) => {
			// the debug console is the only place process output goes, so hold
			// on to whatever arrives before a session binds
			if (this.emit("output", line)) return

			if (this.output_backlog.length < BACKLOG_LINES) {
				this.output_backlog.push(line)
			}

			logger.debug(`process ${this.pid} >`, line)
		}

		if (this.process.stdout)
			createInterface({ input: this.process.stdout }).on("line", on_line)
		if (this.process.stderr)
			createInterface({ input: this.process.stderr }).on("line", on_line)

		this.process.on("close", (code) => {
			this.dead = true
			this.exit_code = code
			logger.info(`process ${this.pid} exited with code ${code}`)

			this.emit("exit", "exited")
		})
	}

	// asks the game to quit, then forces it after 5 seconds
	async kill(): Promise<void> {
		const exited = this.wait_for_exit()
		this.request_close()

		const force = setTimeout(() => this.process.kill("SIGKILL"), 5000)
		await exited
		clearTimeout(force)

		this.dispose()
	}

	// asks the game to quit the way closing its window would
	private request_close(): void {
		// windows reuses pids, so an exited game's pid may belong to another
		// program
		if (this.process.exitCode !== null || this.process.signalCode !== null) {
			return
		}

		if (process.platform !== "win32") {
			this.process.kill()
			return
		}

		child_process.execFile("taskkill", ["/PID", String(this.pid)], (error) => {
			// taskkill refuses a process with no window to close
			if (error) this.process.kill()
		})
	}

	wait_for_exit(): Promise<number | null> {
		if (this.dead) return Promise.resolve(this.exit_code ?? null)

		return new Promise((resolve) => {
			this.once("exit", () => resolve(this.exit_code ?? null))
		})
	}

	take_output_backlog(): string[] {
		const backlog = this.output_backlog
		this.output_backlog = []

		return backlog
	}

	dispose(): void {
		super.dispose()
		this.process.unref()
	}
}

export type AnyProcess = ManagedProcess | UnmanagedProcess

export { ProcessManager }
export {
	focused_process,
	target_process,
	active_target_process
} from "./target"
