import { ComposerModelDisplay } from "@/components/model-picker";
import { TodayScreen } from "@/components/today-page";
import { slotsConfigured } from "@/src/core";
import { firstComposerModel, readSettingsRecord, todayOverview } from "@/src/server";

// Dynamic: the day's plan and the configured state are server-rendered into the page, and every navigation re-reads both.
export const dynamic = "force-dynamic";

/** The start screen (owner, 2026-12-22): Today. */
export default function HomePage() {
	const record = readSettingsRecord();
	return (
		<ComposerModelDisplay seed={firstComposerModel(record?.models)}>
			<TodayScreen initial={todayOverview()} initialConfigured={slotsConfigured(record?.models)} />
		</ComposerModelDisplay>
	);
}
