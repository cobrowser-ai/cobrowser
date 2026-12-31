/**
 * Chrome's tabs, for the user's page: which there are, which is in front, and
 * bringing one there. Plain requests to Chrome's own port, not the connection
 * the tools drive it over, so they work while no agent has access and give
 * none. The preview has a stand-in for this file (preview/fake-browser.ts).
 */
const JSON_URL = `${process.env.COBROWSER_CDP ?? 'http://127.0.0.1:9222'}/json`;
const ask = (path: string) => fetch(`${JSON_URL}${path}`, { signal: AbortSignal.timeout(2_000) });

export type Tab = { id: string; url: string };

/** The open tabs. Chrome lists the one last in front first, also when the user switched by hand. */
export async function listTabs(): Promise<Tab[]> {
	const all = (await (await ask('/list')).json()) as (Tab & { type: string })[];
	return all.filter((t) => t.type === 'page').map(({ id, url }) => ({ id, url }));
}

export async function activateTab(id: string) {
	const res = await ask(`/activate/${encodeURIComponent(id)}`);
	if (!res.ok) throw new Error(`Chrome has no tab ${id}`);
}
