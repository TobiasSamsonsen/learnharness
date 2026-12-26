import React, { act } from "react";
(globalThis as Record<string, unknown>).React = React;

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { parseHTML } from "linkedom";
import { LazyRichLine, LazyRichTitle, needsRichText } from "../components/rich-text-lazy.tsx";

describe("needsRichText", () => {
	it("treats ordinary plain titles as plain text", () => {
		for (const plain of ["Chain rule", "Linear algebra 101", "Review 3 skills", "Newton's 2nd law (F = ma)", "Intro: vectors & matrices"]) {
			assert.equal(needsRichText(plain), false, plain);
		}
	});

	it("detects math, Markdown, HTML, entities, and line breaks", () => {
		for (const rich of [
			"Euler's formula $e^{ix}$",
			"Integral \\int_0^1 x\\,dx",
			"Lists `[]`",
			"*Important* rule",
			"snake_case_name",
			"[Link](https://example.invalid)",
			"Line 1\nLine 2",
			"A &amp; B",
			"a < b",
		]) {
			assert.equal(needsRichText(rich), true, rich);
		}
	});
});

describe("LazyRichLine and LazyRichTitle", () => {
	it("renders plain titles synchronously without loading Streamdown", () => {
		const lineHtml = renderToStaticMarkup(<LazyRichLine className="text-base">Chain rule</LazyRichLine>);
		const { document } = parseHTML(lineHtml);
		assert.ok(document.querySelector("[data-rich-line]")?.classList.contains("text-base"));
		assert.equal(document.querySelector("span.truncate")?.textContent, "Chain rule");
		assert.equal(document.querySelector(".lh-prose"), null);

		const titleHtml = renderToStaticMarkup(<LazyRichTitle>Integration by parts</LazyRichTitle>);
		assert.equal(titleHtml, "Integration by parts");

		const nonString = renderToStaticMarkup(<LazyRichLine className="flex-1">{17}</LazyRichLine>);
		assert.equal(parseHTML(nonString).document.querySelector("span.truncate")?.textContent, "17");
	});

	it("loads full rich-text math rendering when syntax is present", async () => {
		const { window, document } = parseHTML("<html><body></body></html>");
		const saved = Object.getOwnPropertyDescriptors(globalThis);
		const keys = ["window", "document", "Element", "HTMLElement", "IS_REACT_ACT_ENVIRONMENT"];
		Object.assign(globalThis, { window, document, Element: window.Element, HTMLElement: window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true });
		const host = document.createElement("div");
		document.body.append(host);
		const root = createRoot(host);
		try {
			await act(async () => {
				root.render(
					<div>
						<LazyRichTitle>{"Euler $e^{ix}$"}</LazyRichTitle>
						<LazyRichLine>{"Find $\\frac{dy}{dx}$"}</LazyRichLine>
					</div>,
				);
				await new Promise((resolve) => setTimeout(resolve, 50));
			});
			assert.ok(host.querySelectorAll(".katex").length >= 2, "expected KaTeX output after lazy chunk resolves");
		} finally {
			await act(async () => root.unmount());
			host.remove();
			for (const key of keys) {
				if (saved[key]) Object.defineProperty(globalThis, key, saved[key]!);
				else Reflect.deleteProperty(globalThis, key);
			}
		}
	});
});

describe("Schedule and settings static import guards", () => {
	it("keeps shiki, streamdown, host-markdown, and rich-text out of static GET / client imports", () => {
		const root = path.resolve(import.meta.dirname, "..");
		const checks: Array<[string, RegExp]> = [
			["components/today-tab.tsx", /components\/rich-text["']/],
			["components/week-tab.tsx", /components\/rich-text["']/],
			["components/time-now.tsx", /components\/rich-text["']/],
			["components/settings/prompt-text.tsx", /components\/host-markdown["']/],
			["components/settings/agent-section.tsx", /^\s*import\s+(?!type\b).*prompt-segment-dialog/m],
			["components/ai-elements/message.tsx", /^\s*import\s+(?!type\b).*@streamdown\/code/m],
		];
		for (const [rel, forbidden] of checks) {
			const src = fs.readFileSync(path.join(root, rel), "utf8");
			assert.doesNotMatch(src, forbidden, `${rel} must not statically import heavy Markdown/Shiki code`);
		}
	});
});
