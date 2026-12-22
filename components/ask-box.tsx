"use client";

import { uploadDraftMaterials } from "@/components/materials-client";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { SetupDialog } from "@/components/setup-dialog";
import { ComposerActions, NodePickerControl } from "@/components/composer-actions";
import { useModelSetup, selectedModelUnavailable, openModelPicker, ZeroKeysPill } from "@/components/setup-cta";
import { DictationBar, joinDictation, useDictation } from "@/components/dictation";
import { useFieldCycle } from "@/components/field-cycle";
import { useOptionalInteractionLayers } from "./interaction-layers";
import { isInteractionScopeEligible } from "./plugin-input-focus";
import { StatsBar } from "@/components/stats-bar";
import { OPENING_PROMPT_FAILURE } from "@/components/opening-prompt";
import { Composer } from "@/components/composer";
import { SessionStarter } from "@/components/start-session";
import { Segmented } from "@/components/ui/segmented";
import { cn } from "@/lib/utils";
import type { CaptureClipboardSubmission } from "./plugin-submission-adapters";
import type { TurnUsage } from "@/src/core";
import { isCoarsePointer } from "@/components/enter-submits";
import { useServerReachable } from "@/components/server-events";

/** A node picked on the graph, carried into the new session. */
export interface AskPick {
	id: string;
	name: string;
	statement: string;
}

/**
 * The ask box: type anything and a session starts. Today has it, and the Graph page has it with the picked nodes riding
 * along (the picks live beside the graph and would not survive a page change). One component, one set of rules for
 * dictation, setup, missing keys, attachments and an unreachable server.
 */
export function AskBox({ initialConfigured, picks = [], onOpenPicker, onClearPicks, autoFocus = false, floating = false }: {
	initialConfigured: boolean;
	picks?: readonly AskPick[];
	onOpenPicker?: () => void;
	onClearPicks?: () => void;
	autoFocus?: boolean;
	/** Over the graph: the box needs a shadow to lift off it. */
	floating?: boolean;
}) {
	const controller = useOptionalInteractionLayers();
	const router = useRouter();
	const [topic, setTopic] = useState("");
	/* The topic MIRROR ("nothing gets lost" round, 2026-10-01 — same
	 * mechanics as the chat composer, owner's consistency ruling): a
	 * dictation flush lands via setState, invisible to a closure that
	 * waited through `await finish()`. Kept current at every write. */
	const topicRef = useRef("");
	// First-run gate (model-slots wave, owner 2026-09-20): chats cannot
	// start until the user has picked all three slots — no defaults for
	// 33 providers. Submitting a topic opens the setup dialog, and the
	// message goes out by itself once setup is saved (2026-12-22: the
	// learner asked once; asking twice was the first thing they met).
	const { catalog, configured, zeroKeys } = useModelSetup(initialConfigured);
	const [setupOpen, setSetupOpen] = useState(false);
	const sendAfterSetup = useRef(false);
	// Voice dictation (STT wave, 2026-09-17): finals append at the end of the topic draft.
	const dictation = useDictation({
		// Ref-first: the join reads the mirror so the send resuming after
		// `await finish()` sees the dictated tail.
		append: (t, withdraw) => {
			const v = joinDictation(topicRef.current, t, withdraw);
			topicRef.current = v;
			setTopic(v);
		},
	});
	const [busy, setBusy] = useState(false);
	const startingRef = useRef<AbortController | null>(null);
	useLayoutEffect(() => () => startingRef.current?.abort(), []);
	const starterRef = useRef(new SessionStarter());
	const [startError, setStartError] = useState(false);
	/* Run end focuses the topic input (owner, 2026-10-01): the hands are on
	 * the keyboard from the stop. Falling edge only; this surface's only
	 * dictation target IS this textarea, so no case-split is needed. */
	const topicInputRef = useRef<HTMLDivElement>(null);
	const cycleTopicField = useCallback(
		(): readonly HTMLElement[] => (topicInputRef.current ? [topicInputRef.current] : []),
		[],
	);
	useFieldCycle(cycleTopicField);
	const dictationWasActiveRef = useRef(false);
	useEffect(() => {
		if (dictation.active) {
			dictationWasActiveRef.current = true;
		} else if (dictationWasActiveRef.current) {
			dictationWasActiveRef.current = false;
			if (isInteractionScopeEligible(topicInputRef.current, controller)) topicInputRef.current!.focus();
		}
	}, [dictation.active, controller]);

	const [mode, setMode] = useState<"teach" | "practice">("teach");

	/* FINISH DICTATION FIRST (owner, 2026-10-01): Enter may arrive while a
	 * run is live with the topic still deferred in the run's buffer — stop
	 * the run, let the last finals land, THEN read the REF mirror (not the
	 * state closure) and run. Applies before the setup/key guards too, so
	 * an intercepted draft is the complete one. */
	// Starting a session waits while the server is not reachable (the Android app rested it and it is starting again); the topic can be typed meanwhile.
	const reachable = useServerReachable();
	const start = (captureImages?: CaptureClipboardSubmission) => {
		if (!reachable) return;
		if (!dictation.active) {
			void begin(captureImages);
			return;
		}
		// The recorder displays its error; do not start a session with a partial draft.
		void dictation.finish().then(() => begin(captureImages), () => {});
	};
	const begin = async (captureImages?: CaptureClipboardSubmission) => {
		if (startingRef.current) return;
		const t = topicRef.current.trim();
		const files = captureImages?.().files ?? [];
		if (!t && !files.length) return;
		// Not set up, or no provider at all: into the setup flow, with the draft kept. The pre-send KEY guards (owner
		// interlude, no-orphan-chats) guard BEFORE creation: a refused first send would otherwise leave an orphan
		// error-shell chat (the 503 lands only after POST /api/chats already created the record).
		if (!configured || zeroKeys) {
			sendAfterSetup.current = files.length === 0;
			setSetupOpen(true);
			return;
		}
		const strong = catalog?.slots.strong?.model;
		if (selectedModelUnavailable(catalog, strong ? `${strong.provider}:${strong.id}` : undefined)) {
			openModelPicker();
			return; // Preserve the draft and never create an orphan session.
		}
		const run = new AbortController();
		startingRef.current = run;
		setBusy(true);
		setStartError(false);
		try {
			// The map context (owner, 2026-10-04): picks in EITHER mode ride
			// the CREATION as graphContext — the server writes a
			// graph-context marker as message[0] (a separate custom message
			// before the learner's first user message, propositions + the
			// chains among them); the prompt stays the learner's own words.
			const target = await starterRef.current.start({
				title: t,
				...(mode === "practice" ? { kind: "practice" } : {}),
				...(picks.length > 0 ? { graphContext: { propositions: [...picks] } } : {}),
			}, fetch, JSON.stringify(catalog?.slots.strong), files, run.signal);
			run.signal.throwIfAborted();
			// The draft's source material rides in right after creation (fork
			// addition); the chat page holds the first message until it is read.
			await uploadDraftMaterials(target.slice("/chat/".length));
			run.signal.throwIfAborted();
			router.push(target);
		} catch {
			startingRef.current = null;
			setBusy(false);
			if (!run.signal.aborted) setStartError(true);
		}
	};
	// The question asked before setup goes out once setup is done and the catalog says so.
	const beginRef = useRef(begin);
	beginRef.current = begin;
	useEffect(() => {
		if (setupOpen || !configured || zeroKeys || !sendAfterSetup.current) return;
		sendAfterSetup.current = false;
		void beginRef.current();
	}, [setupOpen, configured, zeroKeys]);

	return (
		<>
			<ComposerActions
				picker={onOpenPicker && (picks.length > 0 || mode === "practice") && (
					<NodePickerControl count={picks.length} onOpen={onOpenPicker} onClear={onClearPicks} />
				)}
				setup={zeroKeys ? (
					<ZeroKeysPill inline onOpen={() => setSetupOpen(true)} />
				) : (
					!configured && (
						<button
							type="button"
							data-testid="setup-cta"
							onClick={() => setSetupOpen(true)}
							className="m3-chip m3-label m3-target cursor-pointer bg-primary-container px-4 text-on-primary-container"
						>
							Set up your models
						</button>
					)
				)}
			/>
			{startError && <p role="alert" className="mb-2 text-sm text-destructive">{OPENING_PROMPT_FAILURE}</p>}
			<div data-attachment-composer="" className={cn("rounded-xxl bg-container", floating && "shadow-[0_6px_24px_rgb(0_0_0/0.3)]")}>
				<Composer
					inputRef={topicInputRef}
					value={topic}
					onChange={(value) => {
						topicRef.current = value;
						setTopic(value);
					}}
					onSend={start}
					onStop={() => {}}
					busy={false}
					sendAllowed={reachable}
					starting={busy}
					canSend={!!topic.trim() || dictation.active}
					sendLabel="Start session"
					onEscape={dictation.active ? dictation.cancel : undefined}
					placeholder={!reachable ? "Starting the server…" : mode === "practice" ? "What do you want to practice?" : "What do you want to learn?"}
					// not on a touch screen (owner, 2026-11-10): the keyboard would open by itself and cover half the tablet
					autoFocus={autoFocus && !isCoarsePointer()}
					edge={{ mic: <DictationBar dictation={dictation} compact disabled={busy} /> }}
				/>
			</div>
			<StatsBar
				turns={[] as TurnUsage[]}
				leadingSlot={
					<Segmented
						testid="home-mode"
						label="What kind of session"
						value={mode}
						onChange={setMode}
						options={[{ value: "teach", label: "Teach me" }, { value: "practice", label: "Practice" }]}
					/>
				}
			/>
			{/* First-run setup: the CTA's target and the send interception's landing surface. */}
			<SetupDialog
				open={setupOpen}
				onClose={() => {
					sendAfterSetup.current = false;
					setSetupOpen(false);
				}}
				onDone={() => setSetupOpen(false)}
			/>
		</>
	);
}
