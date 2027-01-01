/**
 * Chrome's tabs, for the user's page: which there are, which is in front, and
 * bringing one there. And the separate sessions of agents that work without
 * the user's accounts: making one, opening a tab in it, closing it.
 *
 * Plain requests to Chrome's own port, and for the sessions a connection that
 * closes after each question: not the connection the tools drive it over, so
 * they work while no agent has access and give none. Patchright cannot make
 * the sessions: one of its own is gone as soon as it disconnects, which it
 * does at every Stop (tried). The preview has a stand-in for this file
 * (preview/fake-browser.ts).
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

import { WebSocket } from 'ws';

const JSON_URL = `${process.env.COBROWSER_CDP ?? 'http://127.0.0.1:9222'}/json`;
const ask = (path: string) => fetch(`${JSON_URL}${path}`, { signal: AbortSignal.timeout(2_000) });
const COMMAND_MS = 10_000;

export type Tab = { id: string; url: string };

/** The open tabs. With one window, Chrome lists the one in front first, also when the user switched by hand. */
export async function listTabs(): Promise<Tab[]> {
	const all = (await (await ask('/list')).json()) as (Tab & { type: string })[];
	return all.filter((t) => t.type === 'page').map(({ id, url }) => ({ id, url }));
}

export async function activateTab(id: string) {
	const res = await ask(`/activate/${encodeURIComponent(id)}`);
	if (!res.ok) throw new Error(`Chrome has no tab ${id}`);
}

type Send = <T>(method: string, params?: object, sessionId?: string, ms?: number) => Promise<T>;

/** A connection to Chrome itself, not to a page, for as long as `fn` takes. */
async function connected<T>(fn: (send: Send) => Promise<T>): Promise<T> {
	const { webSocketDebuggerUrl } = (await (await ask('/version')).json()) as { webSocketDebuggerUrl: string };
	const ws = new WebSocket(webSocketDebuggerUrl, { handshakeTimeout: COMMAND_MS });
	const open = new Map<number, { resolve: (result: never) => void; reject: (err: Error) => void }>();
	const lost = (err: Error) => {
		for (const { reject } of open.values()) reject(err);
		open.clear();
	};
	ws.on('message', (data) => {
		const answer = JSON.parse(String(data)) as { id?: number; result: never; error?: { message: string } };
		const asked = open.get(answer.id ?? 0);
		if (!asked) return;
		if (answer.error) asked.reject(new Error(answer.error.message));
		else asked.resolve(answer.result);
	});
	ws.on('close', () => lost(new Error('Chrome closed the connection')));
	let last = 0;
	const send: Send = (method, params = {}, sessionId, ms = COMMAND_MS) => {
		const id = ++last;
		let timer: NodeJS.Timeout;
		return new Promise<never>((resolve, reject) => {
			open.set(id, { resolve, reject });
			timer = setTimeout(() => reject(new Error(`Chrome did not answer ${method}`)), ms);
			if (ws.readyState !== WebSocket.OPEN) return reject(new Error('Chrome closed the connection'));
			ws.send(JSON.stringify({ id, method, params, sessionId }));
		}).finally(() => {
			clearTimeout(timer);
			open.delete(id);
		});
	};
	try {
		await new Promise<void>((resolve, reject) => {
			ws.on('open', resolve);
			// Stays, since an error that nobody listens for stops the server.
			ws.on('error', (err) => {
				reject(err);
				lost(err);
			});
		});
		return await fn(send);
	} finally {
		ws.close();
	}
}

const command = <T>(method: string, params: object = {}) => connected((send) => send<T>(method, params));

type Bounds = { left: number; top: number; width: number; height: number };
const sizeOf = (b: Bounds) => `${b.width}x${b.height}`;

/** The sizes of the windows on the screen, the one on top first: Chrome's menus and bubbles are among them. */
async function stacked(): Promise<string[]> {
	const { stdout } = await promisify(execFile)('xwininfo', ['-root', '-children'], { timeout: 2_000, env: { PATH: process.env.PATH, DISPLAY: process.env.DISPLAY || ':99' } });
	// From the end of the line: before it is the window's title, which is the page's.
	return stdout.split('\n').flatMap((line) => /^ +0x[0-9a-f]+ .* (\d+x\d+)[+-]-?\d+[+-]-?\d+ +[+-]-?\d+[+-]-?\d+$/.exec(line)?.[1] ?? []);
}

/**
 * The same, for when there is more than one window. Chrome's list then tells
 * which tab was last chosen in each, not which window is in front (tried), and
 * the page cannot be asked: patchright has every page say that it has the
 * focus. The screen knows which is on top, and Chrome which tabs are in which
 * window; a window is known in both by its size. So no two have the same one:
 * what opened later is made a pixel or more taller. The screen has room for it.
 */
export async function listTabsByWindow(): Promise<Tab[]> {
	const tabs = await listTabs();
	return connected(async (send) => {
		/** The tab that shows in each window, by the window's size. */
		const shown = new Map<string, Tab>();
		const ids = new Set<number>();
		const found = await Promise.all(tabs.map((tab) => send<{ windowId: number; bounds: Bounds }>('Browser.getWindowForTarget', { targetId: tab.id }).then((w) => ({ ...w, tab }), () => null)));
		const windows = found.filter((w) => w !== null && !ids.has(w.windowId) && !!ids.add(w.windowId)) as { windowId: number; bounds: Bounds; tab: Tab }[];
		for (const { windowId, bounds, tab } of windows.sort((a, b) => a.windowId - b.windowId)) {
			const given = sizeOf(bounds);
			while (shown.has(sizeOf(bounds))) bounds.height++;
			if (sizeOf(bounds) !== given) await send('Browser.setWindowBounds', { windowId, bounds: { height: bounds.height } });
			shown.set(sizeOf(bounds), tab);
		}
		if (shown.size < 2) return tabs;
		const size = (await stacked()).find((s) => shown.has(s));
		if (!size) throw new Error('none of the windows on the screen is one that Chrome has');
		const front = shown.get(size)!;
		return [front, ...tabs.filter((t) => t !== front)];
	});
}

/**
 * A browser session of its own, as Chrome's incognito windows have: none of
 * the profile's cookies, sign-ins or stored data, and nothing of it is kept.
 * It stays until closeContext, or until Chrome restarts. Its requests go
 * through the same egress proxy, which Chrome was started with.
 */
export const newContext = async () => (await command<{ browserContextId: string }>('Target.createBrowserContext', { disposeOnDetach: false })).browserContextId;

/** Closes a session with every tab in it, and wipes what sites stored there. */
export const closeContext = (context: string) => command('Target.disposeBrowserContext', { browserContextId: context });

/** Opens an empty tab: in that session, in a window of its own, or in the user's own profile. Its id. */
export const openTab = async (context: string | null) =>
	(await command<{ targetId: string }>('Target.createTarget', { url: 'about:blank', ...(context && { browserContextId: context, newWindow: true }) })).targetId;

/** Which session each open tab is in, the user's own profile included, by the tab's id. */
export async function tabContexts(): Promise<Map<string, string>> {
	const { targetInfos } = await command<{ targetInfos: { targetId: string; type: string; browserContextId?: string }[] }>('Target.getTargets');
	return new Map(targetInfos.filter((t) => t.type === 'page').map((t) => [t.targetId, t.browserContextId ?? '']));
}
