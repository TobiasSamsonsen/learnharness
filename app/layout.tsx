import type { Metadata, Viewport } from "next";
import { JetBrains_Mono, Source_Sans_3 } from "next/font/google";
import { connection } from "next/server";
import "katex/dist/katex.min.css";
import "./globals.css";
import { AppShell, SidebarProvider } from "@/components/sidebar";
import { ActivityProvider } from "@/components/activity-dock";
import { StudyReminder } from "@/components/study-reminder";
import { ServerEventsProvider } from "@/components/server-events";
import { AppearanceProvider } from "@/components/settings/appearance";
import UpdateBanner from "@/components/update-banner";
import AndroidUpdateCard from "@/components/android-update-card";
import { SyncNotice } from "@/components/sync/sync-notice";
import UpstreamBanner from "@/components/upstream-banner";
import { PluginsProvider } from "@/components/plugins";
import { KeyboardNavMark } from "@/components/keyboard-nav-mark";
import { readThemeBoot } from "@/src/server";

// Chrome = JetBrains Mono, teaching prose = Source Sans 3, titles = CMU
// Serif (the bundled lh-cmu @font-face in globals.css — no CDN).
const ui = JetBrains_Mono({ subsets: ["latin"], variable: "--font-jetbrains" });
const prose = Source_Sans_3({ subsets: ["latin"], variable: "--font-sans3" });

export const metadata: Metadata = {
	title: "Learning Harness",
	description: "A teacher agent with a memory — sessions, quizzes, and a knowledge graph of what you know.",
};

// viewport-fit=cover (M5): the page runs edge to edge and pads by the
// --lh-safe-* insets itself. No maximumScale — page zoom stays available.
export const viewport: Viewport = {
	width: "device-width",
	initialScale: 1,
	viewportFit: "cover",
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
	// The theme is server-rendered — its class AND its color variables —
	// so no first frame ever shows the wrong theme. connection(): the
	// record and the theme files are per-machine disk state — without it a
	// prerendered route (settings) would bake the BUILD machine's record.
	await connection();
	const { appearance, theme, vars } = readThemeBoot();
	// suppressHydrationWarning on <html>: the Android shell injects its safe-area CSS variables onto it (an inline
	// style) before React hydrates, and the server HTML cannot know them. Only this element's own attributes are exempt.
	return (
		<html
			lang="en"
			className={`${theme.mode} ${ui.variable} ${prose.variable}`}
			style={vars as React.CSSProperties}
			suppressHydrationWarning
		>
			<body className="min-h-dvh antialiased">
			<KeyboardNavMark />
			{/* The notification channel rides OUTSIDE everything: sidebar, dock,
				 and pages all subscribe as the polls retire (push S3, 2026-10-02). */}
			<ServerEventsProvider>
				<PluginsProvider>
					<AppearanceProvider initialAppearance={appearance} initialTheme={theme}>
						<SidebarProvider>
							<ActivityProvider>
								<AppShell>{children}</AppShell>
								<StudyReminder />
							</ActivityProvider>
						</SidebarProvider>
					</AppearanceProvider>
				</PluginsProvider>
			</ServerEventsProvider>
			{/* The bottom-right notice stack: the auto-update banner (Wave C,
			    Electron-only pushes) and the fork's upstream release notice
			    (fork addition) and, in the Android app only, the fork's own update
			    card — stacked, never overlapping. */}
			<div className="lh-notices pointer-events-none fixed right-[calc(1rem+var(--lh-safe-right))] bottom-[calc(1rem+var(--lh-safe-bottom))] z-50 flex flex-col items-end gap-2">
				<SyncNotice />
				<UpstreamBanner />
				<AndroidUpdateCard />
				<UpdateBanner />
			</div>
		</body>
		</html>
	);
}
