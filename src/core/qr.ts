/**
 * qr — pure, zero-dependency ISO/IEC 18004 Byte-mode QR Code encoder (Versions 1–6, EC Level L).
 *
 * Capacities (UTF-8 bytes): V1=17, V2=32, V3=53, V4=78, V5=106, V6=134.
 * Used by the Companion pairing dialog to render a crisp inline SVG QR code for LAN URLs.
 */

interface VersionSpec {
	version: number;
	size: number;
	dataBytes: number;
	ecBytes: number;
	alignments: readonly number[];
}

// Single-block EC Level L parameters for QR Versions 1..6 (ISO/IEC 18004 Table 9).
// V6-L has 2 blocks of (68 data + 18 EC) = 136 data, 36 EC; V1..V5 have 1 block each.
const SPECS: readonly (VersionSpec & { blocks: number })[] = [
	{ version: 1, size: 21, dataBytes: 19, ecBytes: 7, blocks: 1, alignments: [] },
	{ version: 2, size: 25, dataBytes: 34, ecBytes: 10, blocks: 1, alignments: [6, 18] },
	{ version: 3, size: 29, dataBytes: 55, ecBytes: 15, blocks: 1, alignments: [6, 22] },
	{ version: 4, size: 33, dataBytes: 80, ecBytes: 20, blocks: 1, alignments: [6, 26] },
	{ version: 5, size: 37, dataBytes: 108, ecBytes: 26, blocks: 1, alignments: [6, 30] },
	{ version: 6, size: 41, dataBytes: 136, ecBytes: 36, blocks: 2, alignments: [6, 34] },
];

// GF(256) tables with primitive polynomial 0x11d (x^8 + x^4 + x^3 + x^2 + 1).
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
{
	let x = 1;
	for (let i = 0; i < 255; i++) {
		GF_EXP[i] = x;
		GF_LOG[x] = i;
		x <<= 1;
		if (x & 0x100) x ^= 0x11d;
	}
	for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255]!;
}

function gfMul(a: number, b: number): number {
	if (a === 0 || b === 0) return 0;
	return GF_EXP[(GF_LOG[a]! + GF_LOG[b]!) % 255]!;
}

function rsGenerator(degree: number): Uint8Array {
	let poly = new Uint8Array([1]);
	for (let i = 0; i < degree; i++) {
		const next = new Uint8Array(poly.length + 1);
		const factor = GF_EXP[i]!;
		for (let j = 0; j < poly.length; j++) {
			next[j] = (next[j]! ^ poly[j]!) & 0xff;
			next[j + 1] = (next[j + 1]! ^ gfMul(poly[j]!, factor)) & 0xff;
		}
		poly = next;
	}
	return poly;
}

function rsRemainder(data: Uint8Array, ecCount: number): Uint8Array {
	const gen = rsGenerator(ecCount);
	const rem = new Uint8Array(ecCount);
	for (let i = 0; i < data.length; i++) {
		const factor = data[i]! ^ rem[0]!;
		rem.copyWithin(0, 1);
		rem[ecCount - 1] = 0;
		for (let j = 0; j < ecCount; j++) {
			rem[j] = (rem[j]! ^ gfMul(gen[j + 1]!, factor)) & 0xff;
		}
	}
	return rem;
}

function formatBits(mask: number): number {
	// EC Level L = 01 (2 bits), mask = 3 bits
	const data = (0b01 << 3) | (mask & 0b111);
	let rem = data << 10;
	const poly = 0x537;
	for (let i = 14; i >= 10; i--) {
		if ((rem >> i) & 1) rem ^= poly << (i - 10);
	}
	return ((data << 10) | rem) ^ 0x5412;
}

function maskBit(mask: number, r: number, c: number): boolean {
	switch (mask) {
		case 0: return (r + c) % 2 === 0;
		case 1: return r % 2 === 0;
		case 2: return c % 3 === 0;
		case 3: return (r + c) % 3 === 0;
		case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
		case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
		case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
		default: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
	}
}

function placeFormat(modules: boolean[][], size: number, mask: number): void {
	const bits = formatBits(mask);
	for (let i = 0; i < 15; i++) {
		const dark = ((bits >> i) & 1) === 1;
		// Around top-left finder
		if (i < 6) modules[i]![8] = dark;
		else if (i < 8) modules[i + 1]![8] = dark;
		else modules[size - 15 + i]![8] = dark;

		if (i < 8) modules[8]![size - 1 - i] = dark;
		else if (i < 9) modules[8]![15 - i] = dark;
		else modules[8]![14 - i] = dark;
	}
}

function penalty(modules: boolean[][], size: number): number {
	let score = 0;
	// Rule 1: 5+ same-color runs in rows & cols
	for (let r = 0; r < size; r++) {
		let run = 1;
		for (let c = 1; c < size; c++) {
			if (modules[r]![c] === modules[r]![c - 1]) {
				run++;
				if (run === 5) score += 3;
				else if (run > 5) score += 1;
			} else run = 1;
		}
	}
	for (let c = 0; c < size; c++) {
		let run = 1;
		for (let r = 1; r < size; r++) {
			if (modules[r]![c] === modules[r - 1]![c]) {
				run++;
				if (run === 5) score += 3;
				else if (run > 5) score += 1;
			} else run = 1;
		}
	}
	// Rule 2: 2x2 blocks
	for (let r = 0; r < size - 1; r++) {
		for (let c = 0; c < size - 1; c++) {
			const v = modules[r]![c];
			if (v === modules[r]![c + 1] && v === modules[r + 1]![c] && v === modules[r + 1]![c + 1]) score += 3;
		}
	}
	// Rule 4: dark/light balance
	let dark = 0;
	for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) if (modules[r]![c]) dark++;
	const pct = (dark * 100) / (size * size);
	score += Math.floor(Math.abs(pct - 50) / 5) * 10;
	return score;
}

export interface QrMatrix {
	version: number;
	size: number;
	modules: boolean[][];
}

/** Encode a UTF-8 string (up to 134 bytes) into a QR Code matrix (Versions 1–6, EC Level L). */
export function encodeQr(text: string): QrMatrix {
	const bytes = new TextEncoder().encode(text);
	const spec = SPECS.find((s) => bytes.length + 2 <= s.dataBytes);
	if (!spec) throw new Error(`QR payload too long (${bytes.length} bytes; max 134)`);

	// Build bit stream: Mode 0100 (Byte) + 8-bit length + payload + terminator + padding
	const bits: number[] = [];
	const pushBits = (val: number, len: number) => {
		for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
	};
	pushBits(0b0100, 4);
	pushBits(bytes.length, 8);
	for (const b of bytes) pushBits(b, 8);
	const maxBits = spec.dataBytes * 8;
	pushBits(0, Math.min(4, maxBits - bits.length));
	while (bits.length % 8 !== 0) bits.push(0);

	const data = new Uint8Array(spec.dataBytes);
	for (let i = 0; i < bits.length / 8; i++) {
		let byte = 0;
		for (let j = 0; j < 8; j++) byte = (byte << 1) | bits[i * 8 + j]!;
		data[i] = byte;
	}
	let padToggle = 0;
	for (let i = bits.length / 8; i < spec.dataBytes; i++) {
		data[i] = padToggle === 0 ? 0xec : 0x11;
		padToggle ^= 1;
	}

	// Split into blocks and interleave data + EC codewords
	const blockDataLen = spec.dataBytes / spec.blocks;
	const blockEcLen = spec.ecBytes / spec.blocks;
	const dataBlocks: Uint8Array[] = [];
	const ecBlocks: Uint8Array[] = [];
	for (let b = 0; b < spec.blocks; b++) {
		const slice = data.subarray(b * blockDataLen, (b + 1) * blockDataLen);
		dataBlocks.push(slice);
		ecBlocks.push(rsRemainder(slice, blockEcLen));
	}
	const codewords: number[] = [];
	for (let i = 0; i < blockDataLen; i++) for (const blk of dataBlocks) codewords.push(blk[i]!);
	for (let i = 0; i < blockEcLen; i++) for (const blk of ecBlocks) codewords.push(blk[i]!);

	const { size } = spec;
	const base: boolean[][] = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
	const reserved: boolean[][] = Array.from({ length: size }, () => Array<boolean>(size).fill(false));

	const setFunc = (r: number, c: number, dark: boolean) => {
		if (r < 0 || r >= size || c < 0 || c >= size) return;
		base[r]![c] = dark;
		reserved[r]![c] = true;
	};

	// Finder patterns + separators
	const drawFinder = (top: number, left: number) => {
		for (let dr = -1; dr <= 7; dr++) {
			for (let dc = -1; dc <= 7; dc++) {
				const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
				const dark =
					inOuter &&
					(dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
				setFunc(top + dr, left + dc, dark);
			}
		}
	};
	drawFinder(0, 0);
	drawFinder(0, size - 7);
	drawFinder(size - 7, 0);

	// Timing patterns
	for (let i = 8; i < size - 8; i++) {
		setFunc(6, i, i % 2 === 0);
		setFunc(i, 6, i % 2 === 0);
	}

	// Alignment patterns (skip corners overlapping finders)
	for (const ar of spec.alignments) {
		for (const ac of spec.alignments) {
			if (reserved[ar]![ac]) continue;
			for (let dr = -2; dr <= 2; dr++) {
				for (let dc = -2; dc <= 2; dc++) {
					const dark = Math.abs(dr) === 2 || Math.abs(dc) === 2 || (dr === 0 && dc === 0);
					setFunc(ar + dr, ac + dc, dark);
				}
			}
		}
	}

	// Dark module + reserve format info areas
	setFunc(4 * spec.version + 9, 8, true);
	for (let i = 0; i < 9; i++) {
		if (!reserved[8]![i]) setFunc(8, i, false);
		if (!reserved[i]![8]) setFunc(i, 8, false);
	}
	for (let i = 0; i < 8; i++) {
		if (!reserved[8]![size - 1 - i]) setFunc(8, size - 1 - i, false);
		if (!reserved[size - 1 - i]![8]) setFunc(size - 1 - i, 8, false);
	}

	// Place codeword bits in zigzag columns
	let bitIdx = 0;
	const totalBits = codewords.length * 8;
	let upward = true;
	for (let right = size - 1; right >= 1; right -= 2) {
		if (right === 6) right = 5;
		for (let step = 0; step < size; step++) {
			const r = upward ? size - 1 - step : step;
			for (let dx = 0; dx < 2; dx++) {
				const c = right - dx;
				if (reserved[r]![c]) continue;
				const dark = bitIdx < totalBits ? (((codewords[bitIdx >> 3]! >> (7 - (bitIdx & 7))) & 1) === 1) : false;
				base[r]![c] = dark;
				bitIdx++;
			}
		}
		upward = !upward;
	}

	// Evaluate all 8 masks and pick the lowest penalty
	let bestMask = 0;
	let bestScore = Infinity;
	let bestModules: boolean[][] = base;
	for (let m = 0; m < 8; m++) {
		const cand = base.map((row, r) => row.map((v, c) => (reserved[r]![c] ? v : maskBit(m, r, c) ? !v : v)));
		placeFormat(cand, size, m);
		const s = penalty(cand, size);
		if (s < bestScore) {
			bestScore = s;
			bestMask = m;
			bestModules = cand;
		}
	}
	void bestMask;
	return { version: spec.version, size, modules: bestModules };
}

/** Convert QR boolean matrix into a compact SVG `<path d="...">` string (unit square per dark module). */
export function qrToSvgPath(modules: readonly (readonly boolean[])[]): string {
	const parts: string[] = [];
	for (let r = 0; r < modules.length; r++) {
		const row = modules[r];
		if (!row) continue;
		for (let c = 0; c < row.length; c++) {
			if (row[c]) parts.push(`M${c} ${r}h1v1h-1z`);
		}
	}
	return parts.join("");
}
