"use client";

import * as React from "react";
import { usePathname } from "next/navigation";
import { arrivePage, goBack, leavePage, noteAppStands, notePress } from "./page-turn.ts";

interface ViewTransitionProps { enter?: string; exit?: string; default?: string; children: React.ReactNode }

/** Next brings its own React, which has it; the installed one (tests) does not, and there nothing moves. */
const ViewTransition = (React as unknown as { ViewTransition?: React.ComponentType<ViewTransitionProps> }).ViewTransition
	?? (({ children }: ViewTransitionProps) => <>{children}</>);

/** Around everything a page shows, in its page.tsx. The outer box moves between the main places; the inner one is what grows
 *  from a card (page-turn.ts), so the two never fight over one name. */
export function PageMotion({ children }: { children: React.ReactNode }) {
	return (
		<ViewTransition enter="lh-page" exit="lh-page" default="none">
			<div className="h-full"><div data-page="" className="h-full">{children}</div></div>
		</ViewTransition>
	);
}

/** The navigation, which steps aside when a session opens. */
export function NavMotion({ kind, children }: { kind: "rail" | "bar"; children: React.ReactNode }) {
	return <ViewTransition enter={`lh-${kind}`} exit={`lh-${kind}`} default="none">{children}</ViewTransition>;
}

/** A class, because only a class is asked right before React changes the page. */
class Turner extends React.Component<{ path: string }> {
	override getSnapshotBeforeUpdate(prev: { path: string }): null {
		if (prev.path !== this.props.path) leavePage(prev.path, this.props.path);
		return null;
	}
	override componentDidUpdate(prev: { path: string }): void {
		if (prev.path !== this.props.path) arrivePage(prev.path, this.props.path);
	}
	override render() { return null; }
}

/** Once, in the app's frame. */
export function PageTurns() {
	const path = usePathname() ?? "/";
	const shown = React.useRef(path);
	React.useLayoutEffect(() => { shown.current = path; }, [path]);
	React.useEffect(() => {
		const onBack = (e: Event) => goBack(e, shown.current);
		window.addEventListener("popstate", onBack, true);
		return () => window.removeEventListener("popstate", onBack, true);
	}, []);
	React.useEffect(noteAppStands, []);
	React.useEffect(() => {
		const onClick = (e: MouseEvent) => notePress(e.target);
		document.addEventListener("click", onClick, true);
		return () => document.removeEventListener("click", onClick, true);
	}, []);
	return <Turner path={path} />;
}
