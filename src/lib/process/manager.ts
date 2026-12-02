import { AnyProcess, ManagedProcess } from "."
import { EventEmitter } from "node:events"
import { get_logger } from "../log"

const logger = get_logger()

interface ProcessManagerEvents {
	attach: [process: AnyProcess]
	exit: [process: AnyProcess]
}

export class ProcessManager {
	/** keyed by pid */
	private processes = new Map<number, AnyProcess>()

	private emitter = new EventEmitter<ProcessManagerEvents>()
	private emit = this.emitter.emit.bind(this.emitter)
	on = this.emitter.on.bind(this.emitter)
	off = this.emitter.off.bind(this.emitter)
	once = this.emitter.once.bind(this.emitter)

	constructor() {}

	[Symbol.iterator]() {
		return this.processes.values()
	}

	get length() {
		return this.processes.size
	}

	add(process: AnyProcess): void {
		this.processes.set(process.pid, process)

		this.emit("attach", process)

		process.once("exit", () => {
			if (this.processes.get(process.pid) === process) {
				this.processes.delete(process.pid)
			}

			this.emit("exit", process)
		})
	}

	find_by_pid(pid: number): AnyProcess | undefined {
		return this.processes.get(pid)
	}

	find_by_nonce(nonce: number): ManagedProcess | undefined {
		for (const process of this) {
			if (process instanceof ManagedProcess && process.nonce === nonce) {
				return process
			}
		}

		return undefined
	}

	find_by_debug_session(session_id: string): AnyProcess | undefined {
		for (const process of this) {
			if (process.debug_session_id === session_id) return process
		}

		return undefined
	}

	newest(
		predicate: (process: AnyProcess) => boolean = () => true
	): AnyProcess | undefined {
		let newest: AnyProcess | undefined

		// a map iterates in insertion order
		for (const process of this) {
			if (predicate(process)) newest = process
		}

		return newest
	}

	async kill_all() {
		await Promise.all(Array.from(this).map((process) => process.kill()))
	}

	disconnect_all() {
		for (const process of Array.from(this)) {
			if (process instanceof ManagedProcess) {
				process.socket?.close()
			} else {
				process.detach()
			}
		}
	}

	dispose() {
		for (const process of this) {
			if (process instanceof ManagedProcess) {
				process.kill().catch((error) => {
					logger.error(`failed to kill process ${process.pid}:`, error)
				})
			} else {
				process.dispose()
			}
		}
	}
}
