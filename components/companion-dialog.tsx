"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { CheckIcon, CopyIcon, RefreshCwIcon, XIcon } from "lucide-react";
import { buildCompanionPairUrl, COMPANION_DEFAULT_PORT, encodeQr, isValidCompanionPin, parseCompanionHostPort, qrToSvgPath } from "@/src/core";
import { connectAndroidToComputer, hasAndroidCompanionBridge, probeAndroidCompanion } from "@/components/companion-client";
import { useCompanion } from "@/components/companion-provider";
import { HostDialog } from "@/components/host-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

/**
 * Pairing (H8): "Connect a tablet" on the computer, with the QR code, the address and the PIN; "Connect to your computer" in
 * the Android app, with the two things to type. Opened from Settings → Sync and from the navigation (components/shell/nav.tsx).
 */

const TILE = "rounded-2xl bg-container px-4 py-3";

function Shell({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
	return (
		<>
			<div className="flex items-start justify-between gap-3">
				<h2 className="font-title text-2xl leading-tight font-bold">{title}</h2>
				<button type="button" aria-label="Close" data-testid="companion-close" onClick={onClose} className="m3-icon-button m3-target lh-press -mt-1 -mr-2 inline-flex shrink-0 items-center justify-center text-muted-foreground hover:bg-accent hover:text-foreground">
					<XIcon className="size-5" />
				</button>
			</div>
			{children}
		</>
	);
}

/** The computer's side. Exported for tests: a portal renders nothing on the server. */
export function ConnectTablet({ onClose }: { onClose: () => void }) {
	const { status, busy, error, start, stop, newPin } = useCompanion();
	const [picked, setPicked] = useState("");
	const [copied, setCopied] = useState(false);
	const addresses = status?.addresses ?? [];
	const address = addresses.includes(picked) ? picked : (addresses[0] ?? "127.0.0.1");
	const pairUrl = status?.active && status.port && status.token ? buildCompanionPairUrl(address, status.port, status.token) : null;
	const qr = useMemo(() => {
		if (!pairUrl) return null;
		try {
			const matrix = encodeQr(pairUrl);
			return { size: matrix.size, path: qrToSvgPath(matrix.modules) };
		} catch {
			return null;
		}
	}, [pairUrl]);
	const count = status?.connectedCount ?? 0;
	const copy = () => {
		if (!pairUrl) return;
		void navigator.clipboard?.writeText(pairUrl).then(() => {
			setCopied(true);
			setTimeout(() => setCopied(false), 1800);
		}, () => {});
	};
	return (
		<Shell title="Connect a tablet" onClose={onClose}>
			<p className="mt-2 text-base leading-snug text-muted-foreground">Type here and draw on your tablet, on the same problem. Both must be on the same Wi-Fi, or joined by a hotspot or a cable.</p>
			<div className={cn(TILE, "mt-5 flex items-center justify-between gap-3")}>
				<span role="status" className="flex min-w-0 items-center gap-3 text-base font-semibold">
					<span aria-hidden className={cn("size-2.5 shrink-0 rounded-full", !status?.active ? "bg-muted-foreground/40" : count > 0 ? "bg-success" : "bg-primary")} />
					{!status?.active ? "Pairing is off" : count === 0 ? "Waiting for a tablet" : count === 1 ? "Tablet connected" : `${count} tablets connected`}
				</span>
				{status?.active
					? <Button type="button" variant="secondary" disabled={busy} data-testid="companion-stop" onClick={stop}>Stop</Button>
					: <Button type="button" disabled={busy} data-testid="companion-start" onClick={start}>Start pairing</Button>}
			</div>
			{error && <p role="alert" className="mt-3 text-sm text-destructive">{error}</p>}
			{status?.active && status.port && status.pin && (
				<div className="mt-3 space-y-3" data-testid="companion-pairing-details">
					{qr && (
						// always black on white: a camera reads it in every theme
						<div className="grid justify-items-center gap-2 rounded-2xl bg-white p-4 text-neutral-700">
							<svg viewBox={`-4 -4 ${qr.size + 8} ${qr.size + 8}`} className="size-48" role="img" aria-label="Pairing code to scan" data-testid="companion-qr">
								<path d={qr.path} fill="#111111" />
							</svg>
							<span className="text-sm font-semibold">Scan with the tablet&apos;s camera</span>
						</div>
					)}
					<div className={cn(TILE, "flex items-center justify-between gap-3")}>
						<div className="min-w-0">
							<p className="text-sm text-muted-foreground">Or type the PIN</p>
							<p className="font-mono text-2xl leading-tight font-semibold tracking-[0.18em]" data-testid="companion-pin">{status.pin}</p>
						</div>
						<Button type="button" variant="secondary" disabled={busy} data-testid="companion-rotate" onClick={newPin}><RefreshCwIcon />New PIN</Button>
					</div>
					<div className={cn(TILE, "flex items-center justify-between gap-3")}>
						<div className="min-w-0">
							<p className="text-sm text-muted-foreground">Address</p>
							{addresses.length > 1 ? (
								<select aria-label="Address" value={address} onChange={(e) => setPicked(e.target.value)} className="-ml-1 h-9 max-w-full rounded-lg bg-container font-mono text-base text-foreground">
									{addresses.map((ip) => <option key={ip} value={ip}>{ip}:{status.port}</option>)}
								</select>
							) : <p className="font-mono text-base break-all" data-testid="companion-url">{address}:{status.port}</p>}
						</div>
						<Button type="button" variant="secondary" onClick={copy}>{copied ? <CheckIcon /> : <CopyIcon />}{copied ? "Copied" : "Copy link"}</Button>
					</div>
					<p className="px-1 text-sm leading-snug text-muted-foreground">If the tablet can&apos;t connect: on Windows, allow access on private networks when the firewall asks. On Linux with a firewall, allow TCP port {status.port}.</p>
				</div>
			)}
		</Shell>
	);
}

/** The Android app's side: the address and the PIN the computer shows. */
export function ConnectToComputer({ onClose }: { onClose: () => void }) {
	const [host, setHost] = useState("");
	const [pin, setPin] = useState("");
	const [error, setError] = useState<string | null>(null);
	const [connecting, setConnecting] = useState(false);
	useEffect(() => probeAndroidCompanion((state) => {
		if (state.error) {
			setConnecting(false);
			setError(state.error);
		} else if (state.lastHost) {
			setHost((typed) => typed || (state.lastPort === COMPANION_DEFAULT_PORT ? state.lastHost : `${state.lastHost}:${state.lastPort}`));
		}
	}), []);
	const connect = () => {
		const target = parseCompanionHostPort(host);
		if (!target) return setError("Type the address your computer shows, for example 192.168.1.42.");
		if (!isValidCompanionPin(pin)) return setError("Type the 6-digit PIN your computer shows.");
		setError(null);
		// on success the shell loads the computer's page in place of this one
		setConnecting(connectAndroidToComputer(target.host, target.port, pin));
	};
	return (
		<Shell title="Connect to your computer" onClose={onClose}>
			<p className="mt-2 text-base leading-snug text-muted-foreground">On the computer, open Settings, then Sync, and choose Connect a tablet. Scan the code there with the camera, or type the address and the PIN here.</p>
			<form className="mt-5 space-y-4" data-testid="companion-android-form" onSubmit={(e) => { e.preventDefault(); connect(); }}>
				<label className="block">
					<span className="mb-1.5 block text-sm font-semibold">Address</span>
					<Input value={host} onChange={(e) => setHost(e.target.value)} placeholder="192.168.1.42" inputMode="url" autoCapitalize="off" autoCorrect="off" spellCheck={false} data-testid="companion-host" className="h-12 font-mono md:text-base" />
				</label>
				<label className="block">
					<span className="mb-1.5 block text-sm font-semibold">PIN</span>
					<Input value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 6))} placeholder="000000" inputMode="numeric" autoComplete="off" data-testid="companion-pin-input" className="h-12 font-mono tracking-[0.18em] md:text-base" />
				</label>
				{error && <p role="alert" className="text-sm text-destructive">{error}</p>}
				<div className="flex justify-end gap-2">
					<Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
					<Button type="submit" disabled={connecting} data-testid="companion-connect">{connecting ? "Connecting…" : "Connect"}</Button>
				</div>
			</form>
		</Shell>
	);
}

export function CompanionDialog({ onClose }: { onClose: () => void }) {
	const [inApp] = useState(hasAndroidCompanionBridge);
	return (
		<HostDialog
			open
			onClose={() => { onClose(); return "closed"; }}
			aria-label={inApp ? "Connect to your computer" : "Connect a tablet"}
			frame={<div data-testid="companion-dialog" className="max-h-[calc(100dvh-2rem)] w-[28rem] max-w-[calc(100vw-2rem)] overflow-y-auto p-6" />}
			backdropProps={{ className: "fixed inset-0 z-50 flex items-center justify-center bg-background/80" }}
		>
			{inApp ? <ConnectToComputer onClose={onClose} /> : <ConnectTablet onClose={onClose} />}
		</HostDialog>
	);
}
