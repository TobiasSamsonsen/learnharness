import { ComposerModelDisplay } from "@/components/model-picker";
import { PageMotion } from "@/components/motion/pages";
import { ScheduleScreen } from "@/components/schedule-page";
import { slotsConfigured } from "@/src/core";
import { firstComposerModel, readSettingsRecord, todayOverviewAsync } from "@/src/server";

// Dynamic: the day's plan and the configured state are server-rendered into the page, and every navigation re-reads both.
export const dynamic = "force-dynamic";

/** The start screen (owner, 2026-12-22): Schedule, with the tabs Today and This week. */
export default async function HomePage() {
	const record = readSettingsRecord();
	return (
		<PageMotion><ComposerModelDisplay seed={firstComposerModel(record?.models)}>
			<ScheduleScreen initial={await todayOverviewAsync()} initialConfigured={slotsConfigured(record?.models)} />
		</ComposerModelDisplay></PageMotion>
	);
}
