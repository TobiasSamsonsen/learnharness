import * as fs from "node:fs";
import * as path from "node:path";
import { PATHS } from "../../config.ts";
import { unsafePythonReason } from "../core/answer-check.ts";
import { activeProblemOf } from "../core/native-messages.ts";
import { resolveRoleSpec } from "../core/settings-resolution.ts";
import { judgeSolutionRun, solutionCheckOf, solutionDoubtSection, type SolutionCheck } from "../core/solution-check.ts";
import { piEngineForSpec } from "../agent/models.ts";
import type { PosedProblem, SolutionVerifier } from "../agent/solution-verify.ts";
import { checkSolution } from "../agent/subagents/solution-checker.ts";
import { writeFileAtomicSync } from "../store/atomic-write.ts";
import { runPython } from "./python-run.ts";
import { stores } from "./stores.ts";

/**
 * The real check of a practice problem's model solution (docs/student-tools.md 6), installed by chat-handler. Fails open, like
 * the question check: no Python, no checker model or a failed run never blocks a problem. LH_ANSWER_CHECK=0 turns it off.
 *
 * What a second model found is kept in solution-checks/<chat id>.json until the problem is concluded, where it is written into
 * the record. The file is a cache of this device: never synced.
 */

const LIMIT_MS = 4 * 60_000;
const running = new Map<string, Promise<SolutionCheck | null>>();
const keyOf = (chatId: string, callId: string) => `${chatId}|${callId}`;
const fileOf = (chatId: string) => {
	if (!/^[A-Za-z0-9_-]+$/.test(chatId)) throw new Error(`invalid chat id: ${chatId}`);
	return path.join(/* turbopackIgnore: true */ PATHS.solutionChecks, `${chatId}.json`);
};

function readAll(chatId: string): Record<string, SolutionCheck> {
	try {
		return JSON.parse(fs.readFileSync(/* turbopackIgnore: true */ fileOf(chatId), "utf8")) as Record<string, SolutionCheck>;
	} catch {
		return {};
	}
}

/** One session poses one problem at a time: only the newest is kept. */
function keep(chatId: string, callId: string, check: SolutionCheck) {
	fs.mkdirSync(/* turbopackIgnore: true */ PATHS.solutionChecks, { recursive: true });
	writeFileAtomicSync(fileOf(chatId), JSON.stringify({ [callId]: check }));
}

const kept = (chatId: string, callId: string) => solutionCheckOf({ solutionCheck: readAll(chatId)[callId] });

export const solutionVerifierImpl: SolutionVerifier = {
	async verify(program, signal) {
		if (process.env.LH_ANSWER_CHECK === "0") return null;
		const unsafe = unsafePythonReason(program);
		if (unsafe) return [`Your \`verify\` program ${unsafe}. It only computes and prints: no files, processes, network or dynamic code.`];
		const run = await runPython(program, signal);
		if (!run) return null;
		const verdict = judgeSolutionRun(run);
		return verdict.verified ? [] : [verdict.problem];
	},
	watch(problem: PosedProblem) {
		if (process.env.LH_ANSWER_CHECK === "0") return;
		const settings = stores.settingsStore.readSettings();
		if (settings?.general?.secondModelCheck === false) return;
		const spec = resolveRoleSpec("checker", settings);
		if (!spec) return;
		const key = keyOf(problem.chatId, problem.callId);
		const run = checkSolution(problem, { engine: piEngineForSpec(spec), signal: AbortSignal.timeout(LIMIT_MS) })
			.then((check) => {
				keep(problem.chatId, problem.callId, check);
				return check;
			})
			.catch((err: unknown) => {
				console.warn(`[solution-check] not checked: ${err instanceof Error ? err.message : String(err)}`);
				return null;
			})
			.finally(() => running.delete(key));
		running.set(key, run);
	},
	async found(chatId, callId, waitMs, signal) {
		const pending = running.get(keyOf(chatId, callId));
		if (!pending) return kept(chatId, callId) ?? posedCheck(chatId, callId);
		return new Promise((resolve) => {
			const timer = setTimeout(() => resolve(null), waitMs);
			const stop = () => resolve(null);
			signal?.addEventListener("abort", stop, { once: true });
			void pending.then(resolve).finally(() => {
				clearTimeout(timer);
				signal?.removeEventListener("abort", stop);
			});
		});
	},
};

/** A program's word rides on the pose's own result. */
function posedCheck(chatId: string, callId: string): SolutionCheck | null {
	const posed = stores.chatStore.getChat(chatId)?.messages.find((m) => m.role === "toolResult" && (m as { toolCallId?: string }).toolCallId === callId);
	return solutionCheckOf((posed as { details?: unknown } | undefined)?.details);
}

/** The tutor's warning for a turn on an open problem whose solution is in doubt. */
export function solutionDoubtForTurn(chatId: string): string | undefined {
	const record = stores.chatStore.getChat(chatId);
	const active = record ? activeProblemOf(record.messages) : null;
	return active ? solutionDoubtSection(kept(chatId, active.toolCallId)) : undefined;
}

export function forgetSolutionChecks(chatId: string): void {
	try {
		fs.rmSync(/* turbopackIgnore: true */ fileOf(chatId), { force: true });
	} catch {
		// nothing kept
	}
}
