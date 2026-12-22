import { companionStatus, rotateCompanionCredentials, startCompanion, stopCompanion } from "@/src/server";

export const dynamic = "force-dynamic";

function inferUpstreamPort(req: Request): number {
	const envPort = Number(process.env.PORT);
	if (Number.isInteger(envPort) && envPort > 0 && envPort <= 65535) return envPort;
	try {
		const url = new URL(req.url);
		if (url.port) {
			const p = Number(url.port);
			if (Number.isInteger(p) && p > 0 && p <= 65535) return p;
		}
	} catch {
		// fall through
	}
	const host = req.headers.get("host") ?? "";
	const m = /:(\d+)$/.exec(host.trim());
	if (m) {
		const p = Number(m[1]);
		if (Number.isInteger(p) && p > 0 && p <= 65535) return p;
	}
	return 3000;
}

export async function GET() {
	return Response.json(companionStatus(), { headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: Request) {
	let body: { action?: unknown; port?: unknown };
	try {
		body = (await req.json()) as { action?: unknown; port?: unknown };
	} catch {
		return Response.json({ error: "Invalid JSON body" }, { status: 400 });
	}
	const action = body.action;
	if (action === "start") {
		const preferred = typeof body.port === "number" && Number.isInteger(body.port) && body.port >= 0 && body.port <= 65535 ? body.port : undefined;
		const status = await startCompanion(inferUpstreamPort(req), preferred);
		return Response.json(status, { headers: { "Cache-Control": "no-store" } });
	}
	if (action === "stop") {
		const status = await stopCompanion();
		return Response.json(status, { headers: { "Cache-Control": "no-store" } });
	}
	if (action === "rotate") {
		const status = rotateCompanionCredentials();
		return Response.json(status, { headers: { "Cache-Control": "no-store" } });
	}
	return Response.json({ error: "Unknown action" }, { status: 400 });
}
