/** The winding line of the course path, shared by the path and by the page that stands in for it while it loads. */

export const ROW = 104;
export const OFFSETS = [0, 40, 68, 40] as const;
export const offsetOf = (i: number) => OFFSETS[i % OFFSETS.length]!;
/** Every disc is centred on the line, whatever its size. */
export const CENTER = 44;
