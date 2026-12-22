"use client";

import Link from "next/link";
import { PlusIcon } from "lucide-react";
import { SessionList } from "@/components/sessions/session-list";
import { PlacePage } from "@/components/shell/page";
import { Button } from "@/components/ui/button";

/** Every session: lessons, practice and free questions, the ones in use first. */
export function SessionsPage() {
	return (
		<PlacePage title="Sessions" testid="sessions-page" action={<Button asChild variant="secondary" size="lg"><Link href="/chat/new"><PlusIcon />New session</Link></Button>}>
			<SessionList page />
		</PlacePage>
	);
}
