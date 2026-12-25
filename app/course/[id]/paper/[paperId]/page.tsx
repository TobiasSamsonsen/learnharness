import { notFound } from "next/navigation";
import { ExamPage } from "@/components/exam-page";
import { PageMotion } from "@/components/motion/pages";
import { parseSessionMinutes } from "@/src/core";
import { paperView } from "@/src/server";

export const dynamic = "force-dynamic";

/** One old exam or exercise sheet (docs/student-tools.md 1). ?minutes= starts with a part that fits in that time. */
export default async function PaperRoute({ params, searchParams }: { params: Promise<{ id: string; paperId: string }>; searchParams: Promise<{ minutes?: string }> }) {
	const { id, paperId } = await params;
	const view = paperView(id, paperId);
	if (!view) notFound();
	const minutes = parseSessionMinutes(Number((await searchParams).minutes));
	return <PageMotion><ExamPage key={paperId} courseId={id} initial={view} minutes={minutes ?? undefined} /></PageMotion>;
}
