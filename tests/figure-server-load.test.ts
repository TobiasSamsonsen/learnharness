import assert from "node:assert/strict";
import { it } from "node:test";

/** Every page loads the figures. Reading a PDF defines a global `self` on the server (pdf.js's worker), and elkjs then takes the
 *  server for a web worker and cannot start: before, a PDF read before the first page left every page broken until a restart. */
it("the figure modules load on a server where a PDF was read first", async () => {
	await import("pdfjs-dist/legacy/build/pdf.worker.mjs" as string);
	assert.ok("self" in globalThis, "pdf.js no longer defines it: this test can go");
	await import("../components/figures/blocks-svg.ts");
	await import("../components/figures/logic-svg.ts");
});
