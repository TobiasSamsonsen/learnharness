import { fitWithin, PHOTO_JPEG_QUALITY, PHOTO_MAX_EDGE } from "@/components/photo-answer";

/** Above this an image is scaled down before it is sent, so several phone photos fit in one message. */
export const SHRINK_ABOVE_BYTES = 1.5 * 1024 * 1024;

/** Whether the image will be scaled down when it is sent. A GIF is not: it can be animated. */
export const willShrink = (file: File) => file.size > SHRINK_ABOVE_BYTES && file.type !== "image/gif" && typeof createImageBitmap === "function";

/** A large image as a JPEG of at most PHOTO_MAX_EDGE; the file itself when it is small, unreadable, or would not get smaller. */
export async function shrinkImage(file: File): Promise<File> {
	if (!willShrink(file)) return file;
	try {
		const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
		try {
			const { width, height } = fitWithin(bitmap.width, bitmap.height, PHOTO_MAX_EDGE);
			const canvas = document.createElement("canvas");
			canvas.width = width;
			canvas.height = height;
			const ctx = canvas.getContext("2d");
			if (!ctx) return file;
			ctx.fillStyle = "#fff"; // a JPEG has no transparency
			ctx.fillRect(0, 0, width, height);
			ctx.drawImage(bitmap, 0, 0, width, height);
			const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", PHOTO_JPEG_QUALITY));
			return blob && blob.size < file.size ? new File([blob], file.name, { type: "image/jpeg" }) : file;
		} finally {
			bitmap.close();
		}
	} catch {
		return file; // the size check on the whole submission still answers
	}
}
