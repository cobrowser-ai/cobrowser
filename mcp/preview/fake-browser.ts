/**
 * What the server's tools use of patchright, without a browser: tabs that
 * have an address and nothing else, and actions that take a while. Closing
 * the connection fails whatever still runs, as the real one does.
 */
import sharp from 'sharp';

type Listener = (...args: unknown[]) => void;

let tabs = 0;
/** Tabs outlive a connection, as Chrome's do. The one in front is first. */
type Tab = { id: string; url: string; scrolled: number; context: string };
const OWN = 'own';
const open: Tab[] = [{ id: `tab-${++tabs}`, url: 'about:blank', scrolled: 0, context: OWN }];

/** A made-up page, with a button where every element is (see boundingBox). */
function draw(tab: Tab, type: 'png' | 'jpeg'): Promise<Buffer> {
	const line = (y: number) => `<rect x="80" y="${y}" width="${500 + ((y * 37) % 500)}" height="14" fill="#ddd"/>`;
	const lines = Array.from({ length: 30 }, (_, i) => line(420 + i * 40 - (tab.scrolled % 370))).join('');
	const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="800"><rect width="1280" height="800" fill="#fff"/>${lines}
<rect width="1280" height="400" fill="#fff"/><rect width="1280" height="90" fill="#24507a"/>
<text x="80" y="56" font-family="sans-serif" font-size="28" fill="#fff">${tab.url.replace(/[<&]/g, '')}</text>
<rect x="400" y="300" width="160" height="40" rx="6" fill="#d97706"/></svg>`;
	return sharp(Buffer.from(svg)).toFormat(type).toBuffer();
}

function connect() {
	let connected = true;
	const waiting = new Set<(err: Error) => void>();
	const listeners: Listener[] = [];
	const gone = () => new Error('Target page, context or browser has been closed');

	const wait = (ms: number) =>
		new Promise<void>((resolve, reject) => {
			if (!connected) return reject(gone());
			const fail = (err: Error) => {
				clearTimeout(timer);
				reject(err);
			};
			const timer = setTimeout(() => {
				waiting.delete(fail);
				resolve();
			}, ms);
			waiting.add(fail);
		});

	const pages = new Map<string, ReturnType<typeof makePage>>();

	function makePage(tab: Tab) {
		const locator = () => {
			const self = {
				first: () => self,
				elementHandle: async () => self,
				dispose: async () => {},
				scrollIntoViewIfNeeded: () => wait(100),
				boundingBox: async () => ({ x: 400, y: 300, width: 160, height: 40 }),
				evaluate: async () => null,
				innerText: () => wait(300).then(() => `The preview has no page here (${tab.url}).`),
				ariaSnapshot: () => wait(300).then(() => '- document')
			};
			return self;
		};
		const frame = { evaluate: async () => null, url: () => tab.url };
		const go = async (url: string) => {
			await wait(1_200);
			tab.url = url;
			tab.scrolled = 0;
			return { status: () => 200 };
		};
		return {
			id: tab.id,
			url: () => tab.url,
			title: async () => 'Preview page',
			context: () => context,
			on: () => {},
			isClosed: () => !connected || !open.includes(tab),
			bringToFront: () => wait(50).then(() => activateTab(tab.id)),
			close: async () => {
				open.splice(open.indexOf(tab), 1);
				pages.delete(tab.id);
			},
			goto: go,
			goBack: () => go('https://example.com/'),
			waitForTimeout: wait,
			emulateMedia: async () => {},
			waitForLoadState: () => wait(200),
			waitForEvent: () => wait(500).then(() => Promise.reject(new Error('Timeout'))),
			// Where its page is on the screen (live.ts), or how high it is.
			evaluate: async (fn: unknown) => (String(fn).includes('screenX') ? { left: 0, top: 0, scale: 1, width: 1280, height: 800 } : 800),
			mainFrame: () => frame,
			frames: () => [frame],
			locator,
			screenshot: ({ type }: { type: 'png' | 'jpeg' }) => wait(300).then(() => draw(tab, type)),
			mouse: { move: () => wait(1), down: () => wait(1), up: () => wait(1), wheel: (_: number, dy: number) => wait(5).then(() => void (tab.scrolled += dy)) },
			keyboard: { type: () => wait(1), press: () => wait(1), down: () => wait(1), up: () => wait(1) }
		};
	}

	const pageOf = (tab: Tab) => {
		const page = pages.get(tab.id) ?? makePage(tab);
		pages.set(tab.id, page);
		return page;
	};

	const context = {
		pages: () => open.map(pageOf),
		newPage: async () => {
			await wait(100);
			const tab = { id: `tab-${++tabs}`, url: 'about:blank', scrolled: 0, context: OWN };
			open.push(tab);
			return pageOf(tab);
		},
		on: () => {},
		newCDPSession: async (page: { id: string; url: () => string }) => ({
			on: () => {},
			detach: async () => {},
			send: async () => ({
				targetInfo: { targetId: page.id, browserContextId: open.find((t) => t.id === page.id)?.context },
				frameTree: { frame: { url: page.url(), domainAndRegistry: new URL(page.url()).hostname.split('.').slice(-2).join('.') } }
			})
		})
	};

	return {
		isConnected: () => connected,
		contexts: () => [context],
		on: (_: string, fn: Listener) => void listeners.push(fn),
		close: async () => {
			connected = false;
			for (const fail of waiting) fail(gone());
			waiting.clear();
			for (const fn of listeners) fn();
		}
	};
}

export const listTabs = async () => open.map(({ id, url }) => ({ id, url }));

export const listTabsByWindow = listTabs;

export async function activateTab(id: string) {
	const at = open.findIndex((t) => t.id === id);
	if (at < 0) throw new Error(`no tab ${id}`);
	open.unshift(...open.splice(at, 1));
}

let contexts = 0;
export const newContext = async () => `context-${++contexts}`;
export async function closeContext(context: string) {
	for (const t of open.filter((t) => t.context === context)) open.splice(open.indexOf(t), 1);
}
export async function openTab(context: string | null) {
	const tab = { id: `tab-${++tabs}`, url: 'about:blank', scrolled: 0, context: context ?? OWN };
	open.unshift(tab);
	return tab.id;
}
export const tabContexts = async () => new Map(open.map((t) => [t.id, t.context]));

export const chromium = { connectOverCDP: async () => connect() };
