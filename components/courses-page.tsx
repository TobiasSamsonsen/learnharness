"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { PlusIcon, SearchIcon, XIcon } from "lucide-react";
import { CoursesSection } from "@/components/courses-section";
import { PlacePage } from "@/components/shell/page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { courseMatches, type CourseSummary } from "@/src/core";

/** Every course, with its folders and the archive. The search appears once there is more than one. */
export function CoursesPage() {
	const router = useRouter();
	const [query, setQuery] = useState("");
	const [courses, setCourses] = useState<CourseSummary[]>([]);
	return (
		<PlacePage title="Courses" testid="courses-page" action={<Button asChild variant="secondary" size="lg"><Link href="/course/new" data-testid="new-course"><PlusIcon />New course</Link></Button>}>
			{(courses.length > 1 || query !== "") && (
				<span className="relative mb-4 block">
					<Input value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => {
						if (e.nativeEvent.isComposing) return;
						const first = query.trim() === "" ? undefined : courses.find((c) => courseMatches(c, query));
						if (e.key === "Enter" && first) router.push(`/course/${first.id}`);
						else if (e.key === "Escape" && query !== "") { e.stopPropagation(); setQuery(""); }
					}} placeholder="Search courses" aria-label="Search courses" className="h-14 rounded-full border-transparent bg-container pr-14 pl-12 text-base md:text-base" />
					<SearchIcon className="pointer-events-none absolute top-1/2 left-4 size-5 -translate-y-1/2 text-muted-foreground" />
					{query !== "" && (
						<button type="button" aria-label="Clear search" onClick={() => setQuery("")} className="m3-target absolute top-1/2 right-3 flex size-9 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground">
							<XIcon className="size-4" />
						</button>
					)}
				</span>
			)}
			<CoursesSection onCourses={setCourses} query={query} />
		</PlacePage>
	);
}
