import assert from "node:assert/strict";
import { it } from "node:test";
import type { Agent, AgentEvent } from "@earendil-works/pi-agent-core";
import { sseEvents } from "../components/session-core.ts";
import { runPiTurn, TURN_KEEPALIVE, TURN_KEEPALIVE_MS } from "../src/server/pi/ui-stream.ts";

const streamFrame = (event: object) => `data: ${JSON.stringify(event)}\n\n`;

function controlledAgent(run: (emit: (event: AgentEvent) => void) => Promise<void>) {
	let emit: (event: AgentEvent) => void = () => {};
	return {
		state: { messages: [] },
		subscribe(listener: typeof emit) { emit = listener; },
		continue: () => run(emit),
		abort() {},
	} as unknown as Agent;
}

it("writes keepalives immediately and only during idle time, including on reattach", async t => {
	t.mock.timers.enable({ apis: ["setTimeout"] });
	const first = Promise.withResolvers<void>();
	const next = Promise.withResolvers<void>();
	const done = Promise.withResolvers<void>();
	const handle = runPiTurn({ agent: controlledAgent(async emit => {
		await first.promise;
		emit({ type: "agent_start" });
		await next.promise;
		emit({ type: "turn_start" });
		await done.promise;
		emit({ type: "agent_end", messages: [] });
	}), onFinish() {} });
	const view = handle.subscribe().getReader();
	const read = async (reader = view) => new TextDecoder().decode((await reader.read()).value);
	assert.equal(await read(), TURN_KEEPALIVE);
	first.resolve();
	assert.match(await read(), /agent_start/);
	t.mock.timers.tick(TURN_KEEPALIVE_MS - 1);
	next.resolve();
	assert.match(await read(), /turn_start/);
	const reattached = handle.subscribe().getReader();
	assert.equal(await read(reattached), TURN_KEEPALIVE);
	assert.match(await read(reattached), /agent_start/);
	assert.match(await read(reattached), /turn_start/);

	let pinged = false;
	const nextPing = read().then(frame => { pinged = true; return frame; });
	t.mock.timers.tick(1); // the previous deadline, before the newest write
	await Promise.resolve();
	assert.equal(pinged, false);
	t.mock.timers.tick(TURN_KEEPALIVE_MS - 1);
	assert.equal(await nextPing, TURN_KEEPALIVE);
	assert.equal(await read(reattached), TURN_KEEPALIVE);
	done.resolve();
	const parsed = sseEvents(reattached);
	assert.deepEqual(await parsed.next(), { done: false, value: { type: "agent_end", messages: [] } });
	assert.match(await read(view), /agent_end/);
	assert.deepEqual(await parsed.next(), { done: true, value: true });
	t.mock.timers.tick(TURN_KEEPALIVE_MS * 2);
	assert.equal((await reattached.read()).done, true);
	assert.equal(await read(view), "data: [DONE]\n\n");
	assert.equal((await view.read()).done, true);

	const onlyData = sseEvents(new Response(TURN_KEEPALIVE + streamFrame({ type: "agent_start" }) + TURN_KEEPALIVE + "data: [DONE]\n\n").body!.getReader());
	assert.deepEqual(await onlyData.next(), { done: false, value: { type: "agent_start" } });
	assert.deepEqual(await onlyData.next(), { done: true, value: true });
});
