"use client";

import { useEffect, useMemo, useState } from "react";
import { CheckIcon, CopyIcon, RefreshCwIcon, TabletIcon, WifiIcon, XIcon } from "lucide-react";
import {
	buildCompanionPairUrl,
	COMPANION_DEFAULT_PORT,
	encodeQr,
	isValidCompanionPin,
	parseCompanionHostPort,
	qrToSvgPath,
	type CompanionAndroidState,
	type CompanionStatus,
} from "@/src/core";
import {
	connectAndroidToPc,
	hasAndroidCompanionBridge,
	isCompanionTablet,
	probeAndroidCompanion,
	useCompanionStatus,
} from "@/components/companion-client";
import { cn } from "@/lib/utils";

const BTN =
	"lh-press inline-flex h-9 items-center justify-center gap-1.5 rounded-full border border-border/60 bg-background/70 px-3.5 text-xs font-medium text-foreground hover:bg-accent disabled:pointer-events-none disabled:opacity-50";
const BTN_PRIMARY =
	"lh-press inline-flex h-9 items-center justify-center gap-1.5 rounded-full bg-primary px-4 text-xs font-medium text-primary-foreground shadow-sm hover:bg-primary/90 disabled:pointer-events-none disabled:opacity-50";

export function CompanionDialog({
	open,
	onClose,
	initialStatus = null,
}: {
	open: boolean;
	onClose: () => void;
	initialStatus?: CompanionStatus | null;
}) {
	const { status, busy, start, stop, rotate } = useCompanionStatus(initialStatus);
	const [selectedIp, setSelectedIp] = useState<string>("");
	const [copied, setCopied] = useState(false);

	// Android standalone "Connect to PC" form state
	const androidShell = hasAndroidCompanionBridge() && !isCompanionTablet();
	const [androidState, setAndroidState] = useState<CompanionAndroidState | null>(null);
	const [pcHost, setPcHost] = useState("");
	const [pcPin, setPcPin] = useState("");
	const [pcError, setPcError] = useState<string | null>(null);

	useEffect(() => {
		if (!open) return;
		const onKey = (e: KeyboardEvent) => {
			if (e.key === "Escape") onClose();
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [open, onClose]);

	useEffect(() => {
		if (!open || !androidShell) return;
		return probeAndroidCompanion((st) => {
			setAndroidState(st);
			if (st.lastHost && !pcHost) {
				setPcHost(st.lastPort === COMPANION_DEFAULT_PORT ? st.lastHost : `${st.lastHost}:${st.lastPort}`);
			}
			if (st.error) setPcError(st.error);
		});
	}, [open, androidShell, pcHost]);

	const activeIp = useMemo(() => {
		const addrs = status?.addresses ?? [];
		if (selectedIp && addrs.includes(selectedIp)) return selectedIp;
		return addrs[0] ?? "127.0.0.1";
	}, [selectedIp, status?.addresses]);

	const pairUrl = useMemo(() => {
		if (!status?.active || !status.port || !status.token) return null;
		return buildCompanionPairUrl(activeIp, status.port, status.token);
	}, [status?.active, status?.port, status?.token, activeIp]);

	const qr = useMemo(() => {
		if (!pairUrl) return null;
		try {
			const matrix = encodeQr(pairUrl);
			return { size: matrix.size, path: qrToSvgPath(matrix.modules) };
		} catch {
			return null;
		}
	}, [pairUrl]);

	if (!open) return null;

	const copyUrl = () => {
		if (!pairUrl || typeof navigator === "undefined" || !navigator.clipboard) return;
		void navigator.clipboard.writeText(pairUrl).then(() => {
			setCopied(true);
			setTimeout(() => setCopied(false), 1800);
		});
	};

	const submitAndroidConnect = () => {
		setPcError(null);
		const parsed = parseCompanionHostPort(pcHost);
		if (!parsed) {
			setPcError("Enter your laptop's IP address (for example 192.168.1.42).");
			return;
		}
		if (!isValidCompanionPin(pcPin)) {
			setPcError("Enter the 6-digit PIN shown on your laptop.");
			return;
		}
		connectAndroidToPc(parsed.host, parsed.port, pcPin.trim());
	};

	return (
		<div
			role="dialog"
			aria-modal="true"
			aria-labelledby="companion-dialog-title"
			data-testid="companion-dialog"
			className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-4 backdrop-blur-xs"
			onClick={(e) => {
				if (e.target === e.currentTarget) onClose();
			}}
		>
			<div className="w-full max-w-md space-y-4 rounded-2xl border border-border/60 bg-card p-5 text-foreground shadow-xl">
				<div className="flex items-start justify-between gap-3">
					<div className="flex items-center gap-2">
						<TabletIcon className="size-4 text-primary" />
						<h2 id="companion-dialog-title" className="font-prose text-base font-semibold">
							{androidShell ? "Connect to PC" : "PC ↔ Tablet Sync"}
						</h2>
					</div>
					<button
						type="button"
						aria-label="Close"
						onClick={onClose}
						className="rounded-lg p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
					>
						<XIcon className="size-4" />
					</button>
				</div>

				{androidShell ? (
					<div className="space-y-3" data-testid="companion-android-form">
						<p className="font-prose text-xs text-muted-foreground">
							Pair this tablet with LearnHarness on your laptop so you can type on your keyboard and draw with your S-Pen on the same question.
						</p>
						<div className="space-y-2">
							<label className="block space-y-1">
								<span className="text-xs font-medium text-muted-foreground">Laptop IP address</span>
								<input
									type="text"
									value={pcHost}
									onChange={(e) => setPcHost(e.target.value)}
									placeholder="192.168.1.42"
									className="h-9 w-full rounded-lg border border-border bg-background px-3 font-mono text-xs text-foreground outline-none focus:border-primary"
								/>
							</label>
							<label className="block space-y-1">
								<span className="text-xs font-medium text-muted-foreground">6-digit PIN</span>
								<input
									type="text"
									inputMode="numeric"
									maxLength={6}
									value={pcPin}
									onChange={(e) => setPcPin(e.target.value.replace(/\D/g, "").slice(0, 6))}
									placeholder="000000"
									className="h-9 w-full rounded-lg border border-border bg-background px-3 font-mono text-sm tracking-widest text-foreground outline-none focus:border-primary"
								/>
							</label>
						</div>
						{pcError && <p className="text-xs text-destructive">{pcError}</p>}
						{androidState?.lastHost && (
							<p className="text-[11px] text-muted-foreground">Last laptop: {androidState.lastHost}:{androidState.lastPort}</p>
						)}
						<div className="flex justify-end gap-2 pt-1">
							<button type="button" className={BTN} onClick={onClose}>Cancel</button>
							<button type="button" className={BTN_PRIMARY} onClick={submitAndroidConnect}>Connect</button>
						</div>
					</div>
				) : (
					<div className="space-y-4">
						<p className="font-prose text-xs text-muted-foreground">
							Type on your laptop and draw on your tablet on the same live question over local Wi-Fi, hotspot, or USB tethering.
						</p>

						<div className="flex items-center justify-between gap-3 rounded-xl border border-border/50 bg-background/60 px-3.5 py-2.5">
							<div className="flex items-center gap-2 text-xs">
								<span className={cn("size-2 rounded-full", status?.active ? (status.connectedCount > 0 ? "bg-success" : "bg-primary") : "bg-muted-foreground/40")} />
								<span className="font-medium">
									{!status?.active
										? "Companion Mode off"
										: status.connectedCount > 0
											? `${status.connectedCount} tablet${status.connectedCount === 1 ? "" : "s"} connected`
											: "Waiting for tablet…"}
								</span>
							</div>
							{status?.active ? (
								<button type="button" className={BTN} disabled={busy} data-testid="companion-stop" onClick={() => void stop()}>
									Stop
								</button>
							) : (
								<button type="button" className={BTN_PRIMARY} disabled={busy} data-testid="companion-start" onClick={() => void start()}>
									<WifiIcon className="size-3.5" />
									Start pairing
								</button>
							)}
						</div>

						{status?.active && status.port && status.pin && (
							<div className="space-y-3" data-testid="companion-pairing-details">
								{qr && (
									<div className="flex flex-col items-center gap-2 rounded-xl border border-border/50 bg-white p-4">
										<svg
											viewBox={`-4 -4 ${qr.size + 8} ${qr.size + 8}`}
											className="size-44"
											role="img"
											aria-label="Tablet pairing QR code"
											data-testid="companion-qr"
										>
											<rect x={-4} y={-4} width={qr.size + 8} height={qr.size + 8} fill="#ffffff" />
											<path d={qr.path} fill="#111111" />
										</svg>
										<span className="text-[11px] font-medium text-neutral-600">Scan with your tablet camera</span>
									</div>
								)}

								<div className="flex items-center justify-between gap-2 rounded-xl border border-border/50 bg-background/60 px-3.5 py-2.5">
									<div>
										<div className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">6-digit PIN</div>
										<div className="font-mono text-lg font-semibold tracking-[0.22em] text-foreground" data-testid="companion-pin">
											{status.pin}
										</div>
									</div>
									<button type="button" className={BTN} disabled={busy} data-testid="companion-rotate" onClick={() => void rotate()}>
										<RefreshCwIcon className="size-3" />
										New PIN
									</button>
								</div>

								<div className="space-y-1.5">
									{status.addresses.length > 1 && (
										<select
											aria-label="Network address"
											value={activeIp}
											onChange={(e) => setSelectedIp(e.target.value)}
											className="h-8 w-full rounded-lg border border-border bg-background px-2.5 font-mono text-xs text-foreground"
										>
											{status.addresses.map((ip) => (
												<option key={ip} value={ip}>{ip}:{status.port}</option>
											))}
										</select>
									)}
									{pairUrl && (
										<div className="flex items-center gap-1.5">
											<code className="min-w-0 flex-1 truncate rounded-lg border border-border/50 bg-background/70 px-2.5 py-1.5 font-mono text-[11px] text-muted-foreground" data-testid="companion-url">
												{activeIp}:{status.port}
											</code>
											<button type="button" className={BTN} onClick={copyUrl}>
												{copied ? <CheckIcon className="size-3 text-success" /> : <CopyIcon className="size-3" />}
												{copied ? "Copied" : "Copy link"}
											</button>
										</div>
									)}
								</div>

								<p className="font-prose text-[11px] text-muted-foreground">
									Windows 11: allow Private network access if Firewall prompts. Arch Linux: allow TCP port {status.port} if using ufw/firewalld.
								</p>
							</div>
						)}
					</div>
				)}
			</div>
		</div>
	);
}
