"use client";

import { useState } from "react";
import Link from "next/link";
import { PlusIcon, SearchIcon } from "lucide-react";
import { CoursesSection } from "@/components/courses-section";
import { PlacePage } from "@/components/shell/page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { CourseSummary } from "@/src/core";

/** Every course, with its folders and the archive. The search appears once there are enough to search. */
export function CoursesPage() {
	const [query, setQuery] = useState("");
	const [courses, setCourses] = useState<CourseSummary[]>([]);
	return (
		<PlacePage title="Courses" testid="courses-page" action={<Button asChild variant="secondary" size="lg"><Link href="/course/new" data-testid="new-course"><PlusIcon />New course</Link></Button>}>
			{courses.length > 6 && (
				<span className="relative mb-4 block">
					<Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search courses" aria-label="Search courses" className="h-14 rounded-full border-transparent bg-container pl-12 text-base md:text-base" />
					<SearchIcon className="pointer-events-none absolute top-1/2 left-4 size-5 -translate-y-1/2 text-muted-foreground" />
				</span>
			)}
			<CoursesSection onCourses={setCourses} query={query} page />
		</PlacePage>
	);
}
