/** Old exam papers per course (docs/student-tools.md 1). */
export interface PapersLeft { left: Array<{ id: string; title: string; minutes: number }>; today: boolean }
export const papersLeftOf = (_courseId: string, _today: string): PapersLeft => ({ left: [], today: false });
