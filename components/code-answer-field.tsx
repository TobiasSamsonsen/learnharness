"use client";

import { useEffect, useRef } from "react";
import { Compartment, EditorState } from "@codemirror/state";
import { drawSelection, EditorView, keymap, lineNumbers, placeholder as placeholderExt } from "@codemirror/view";
import { history, historyKeymap, indentLess, indentMore, insertNewlineAndIndent, standardKeymap } from "@codemirror/commands";
import { bracketMatching, defaultHighlightStyle, indentUnit, LanguageDescription, syntaxHighlighting } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { oneDarkHighlightStyle } from "@codemirror/theme-one-dark";

/** The code language a recall answer is written in: the tutor's `code` field, else the first fenced block's language in the
 *  question or its details (a question that shows a ```python example), else "" (plain text). */
export function codeLanguageOf(code: string | undefined, ...texts: Array<string | undefined>): string {
	if (code?.trim()) return code.trim();
	for (const text of texts) {
		const fence = text?.match(/^\s*(`{3,}|~{3,})[ \t]*([\w+#.-]+)/m);
		if (fence?.[2]) return fence[2];
	}
	return "";
}

/** The answer as the tutor and the grader see it: a fenced block in its language, so every space of the indentation is kept.
 *  The fence is longer than any backtick run inside the code. */
export function fencedCodeAnswer(code: string, language: string): string {
	const body = code.replace(/\r\n?/g, "\n").replace(/\s+$/, "");
	if (!body) return "";
	const longest = Math.max(2, ...(body.match(/`+/g) ?? []).map(run => run.length));
	const fence = "`".repeat(longest + 1);
	return `${fence}${language}\n${body}\n${fence}`;
}

/** A recall answer written as code (owner, 2026-12-13): CodeMirror with the plugin editor's packages. Enter is a newline that
 *  keeps the indentation, Tab / Shift+Tab indent and dedent by four spaces, Ctrl/⌘+Enter submits; Escape then Tab leaves the
 *  field (CodeMirror's own way out). `data-code-answer` tells the dock's key handlers the keys are this field's. */
export function CodeAnswerField({ value, onChange, onSubmit, language, disabled = false, autoFocus = false, ariaLabel = "Code answer" }: {
	value: string;
	onChange: (value: string) => void;
	onSubmit: () => void;
	language: string;
	disabled?: boolean;
	autoFocus?: boolean;
	ariaLabel?: string;
}) {
	const hostRef = useRef<HTMLDivElement>(null);
	const viewRef = useRef<EditorView | null>(null);
	const editable = useRef(new Compartment());
	const languageSupport = useRef(new Compartment());
	const latest = useRef({ onChange, onSubmit });
	latest.current = { onChange, onSubmit };
	const syncing = useRef(false);

	useEffect(() => {
		const host = hostRef.current;
		if (!host) return;
		const dark = host.ownerDocument.documentElement.classList.contains("dark");
		const view = new EditorView({
			parent: host,
			state: EditorState.create({
				doc: value,
				extensions: [
					lineNumbers(),
					history(),
					drawSelection(),
					bracketMatching(),
					EditorState.tabSize.of(4),
					indentUnit.of("    "),
					syntaxHighlighting(dark ? oneDarkHighlightStyle : defaultHighlightStyle),
					placeholderExt("Write your code…"),
					EditorView.lineWrapping,
					EditorView.contentAttributes.of({ "aria-label": ariaLabel, autocapitalize: "off", autocorrect: "off", spellcheck: "false" }),
					editable.current.of([EditorState.readOnly.of(disabled), EditorView.editable.of(!disabled)]),
					languageSupport.current.of([]),
					keymap.of([
						{ key: "Mod-Enter", run: () => { latest.current.onSubmit(); return true; } },
						{ key: "Enter", run: insertNewlineAndIndent },
						{ key: "Tab", run: indentMore },
						{ key: "Shift-Tab", run: indentLess },
						...historyKeymap,
						...standardKeymap,
					]),
					EditorView.updateListener.of(update => {
						if (update.docChanged && !syncing.current) latest.current.onChange(update.state.doc.toString());
					}),
					EditorView.theme({
						"&": { fontSize: "13px", maxHeight: "24rem", backgroundColor: "transparent" },
						"&.cm-focused": { outline: "none" },
						".cm-scroller": { fontFamily: "var(--font-mono, ui-monospace, monospace)", overflow: "auto" },
						".cm-content": { minHeight: "6rem", padding: "6px 0" },
						".cm-gutters": { backgroundColor: "transparent", border: "none", color: "var(--muted-foreground)" },
					}, { dark }),
				],
			}),
		});
		viewRef.current = view;
		if (autoFocus) view.focus();
		return () => { view.destroy(); viewRef.current = null; };
		// one editor per mount; value, disabled and language are synced below
	}, []);

	// The value can change from outside (dictation finals, a restored draft): replace the document, cursor at the end.
	useEffect(() => {
		const view = viewRef.current;
		if (!view || view.state.doc.toString() === value) return;
		syncing.current = true;
		try { view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: value }, selection: { anchor: value.length } }); }
		finally { syncing.current = false; }
	}, [value]);

	useEffect(() => {
		viewRef.current?.dispatch({ effects: editable.current.reconfigure([EditorState.readOnly.of(disabled), EditorView.editable.of(!disabled)]) });
	}, [disabled]);

	useEffect(() => {
		const description = language ? LanguageDescription.matchLanguageName(languages, language, true) : null;
		let live = true;
		if (!description) { viewRef.current?.dispatch({ effects: languageSupport.current.reconfigure([]) }); return; }
		// only the parser: catalog extras (completion keymaps, tag insertion) would take keys the field promises
		void description.load().then(support => {
			if (live) viewRef.current?.dispatch({ effects: languageSupport.current.reconfigure(support.language) });
		}).catch(() => {});
		return () => { live = false; };
	}, [language]);

	return <div ref={hostRef} data-code-answer="" data-testid="code-answer-field" className="px-1 pb-1" />;
}
