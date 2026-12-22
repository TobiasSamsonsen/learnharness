import { PluginViewScreen } from "@/components/plugin-view";
import { PageMotion } from "@/components/motion/pages";

export default async function PluginPage({ params }: { params: Promise<{ pluginId: string; viewId: string }> }) {
	const { pluginId, viewId } = await params;
	return <PageMotion><PluginViewScreen pluginId={pluginId} viewId={viewId} /></PageMotion>;
}
