import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { MessageResponse } from "../components/ai-elements/message.tsx";

const F = "```";
const TEXTS = [
	"Plain **bold** text\nwith a break, and a [link](https://example.com/a?b=1).",
	"Inline $e^{i\\pi}$, $x$. And\n\n$$\n\\int_0^1 x\\,dx\n$$\n\ndone",
	"# Head\n\n| a | b |\n|---|---|\n| 1 | $y$ |\n\n- [ ] one\n- two",
	`Code:\n\n${F}python title="x"\nprint("hi")\n${F}\n\n<b>raw</b> ![x](https://host/?d=1)`,
	"",
];
const html = (text: string) => renderToStaticMarkup(<MessageResponse>{text}</MessageResponse>).replace(/_R_\w+|«\w+»/g, "id");

test("a text shown again draws exactly what it drew the first time", () => {
	const first = TEXTS.map(html);
	assert.ok(first[1]!.includes("katex") && first[2]!.includes("<table") && first[3]!.includes("Image blocked"));
	for (let again = 0; again < 2; again++) assert.deepEqual(TEXTS.map(html), first);
});

test("other plugins for the same text get their own result", () => {
	const text = "A [link](https://example.com) here";
	const normal = html(text);
	const mark = () => (tree: { children: unknown[] }) => { tree.children.push({ type: "text", value: "MARK" }); };
	const other = renderToStaticMarkup(<MessageResponse rehypePlugins={[mark as never]}>{text}</MessageResponse>);
	assert.ok(other.includes("MARK"));
	assert.equal(html(text), normal);
});

test("settled and streaming text draw the same content", () => {
	const words = (markup: string) => markup.replace(/<[^>]+>/g, "");
	for (const text of TEXTS) assert.equal(words(renderToStaticMarkup(<MessageResponse streaming parseIncompleteMarkdown={false}>{text}</MessageResponse>)).replace(/\s+/g, ""), words(html(text)).replace(/\s+/g, ""));
});
