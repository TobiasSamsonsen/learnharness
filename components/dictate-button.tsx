"use client";

import { useEffect, useState } from "react";
import { MicIcon, SquareIcon } from "lucide-react";
import { isDictationActive } from "@/components/dictation";
import { cn } from "@/lib/utils";

/** The microphone on the problem page: the app's own dictation toggle (⌘D), no new claim; the words land in the answer
 *  exactly as with the key. `named` writes its name beside it (in a menu). */
export function DictateButton({ named = false, testid = "page-mic", className }: { named?: boolean; testid?: string; className?: string }) {
	const [live, setLive] = useState(isDictationActive());
	useEffect(() => {
		const t = window.setInterval(() => setLive(isDictationActive()), 250);
		return () => window.clearInterval(t);
	}, []);
	const label = live ? "Stop dictation" : "Start dictation";
	return (
		<button
			type="button"
			data-testid={testid}
			aria-label={label}
			title={label}
			aria-pressed={live}
			onClick={() => window.dispatchEvent(new CustomEvent("lh:kbd-toggle-dictation"))}
			className={cn(className, live && "bg-error-container text-on-error-container hover:bg-error-container")}
		>
			{live && !named ? <SquareIcon className="size-4 fill-current" /> : <MicIcon className={named ? "size-4" : "size-[18px]"} />}
			{named && (live ? "Stop dictation" : "Dictate")}
		</button>
	);
}
