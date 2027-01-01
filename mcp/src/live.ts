/**
 * What an agent does, as it happens, for who watches the browser: where its
 * mouse is, when it clicks, and the action it is at. noVNC's page draws it
 * over the picture (nas/agents-live.js), since an agent's mouse is one that
 * Chrome is told of and the screen is not, so the picture has no pointer for it.
 *
 * Nothing of this is put in the website's page, where the site could see it.
 * It goes to a logged-in user's page only, and never has the text an agent types.
 */
import type http from 'node:http';

import type { Page } from 'patchright';

/** A point of the screen, and the size of the screen. */
export type Spot = { x: number; y: number; width: number; height: number };
/** Where a page is on the screen, and how many of the screen's pixels one of its own is. */
type Place = { left: number; top: number; scale: number; width: number; height: number };

/** The agent that is shown, and what it does. */
export type View = {
	/** The agent whose tab is in front, by its session's id: only its pointer is drawn. */
	front: string | null;
	agent: { name: string; what: string; why?: string; kind: string; running: boolean; need: string | null } | null;
	/** What to call each agent with access at its pointer, by its session's id. */
	names: Record<string, string>;
};

const TICK_MS = 1_000;
const SIGN_MS = 20_000;
/** A viewer that takes nothing in any more is let go; it comes back by itself. */
const MAX_BEHIND = 256 * 1024;

const viewers = new Set<http.ServerResponse>();
/** Where each agent's pointer was last, by its session's id. */
const spots = new Map<string, Spot>();
/** The last one that moved, and when. */
let moved = { id: '', at: -Infinity };
let look: () => Promise<View> = async () => ({ front: null, agent: null, names: {} });
let sent = '';

function send(event: string, data: string) {
	for (const res of viewers) {
		if (res.writableLength > MAX_BEHIND) res.destroy();
		else res.write(`event: ${event}\ndata: ${data}\n\n`);
	}
}

/** How to look up what is shown (server.ts). */
export function lookWith(fn: () => Promise<View>) {
	look = fn;
}

/** Streams to a logged-in viewer until they leave. */
export function addViewer(res: http.ServerResponse, headers: http.OutgoingHttpHeaders) {
	// x-accel-buffering: nginx would keep it back until it has a few kilobytes.
	res.writeHead(200, { ...headers, 'content-type': 'text/event-stream', 'x-accel-buffering': 'no' });
	res.on('error', () => res.destroy());
	res.on('close', () => viewers.delete(res));
	viewers.add(res);
	sent = ''; // the new one has nothing yet
	changed();
}

let looking = false;
let again = false;
/** Something may be different now: who is in front, or what an agent does. */
export function changed() {
	if (!viewers.size) return;
	again = true;
	if (!looking) void tell();
}

async function tell() {
	looking = true;
	while (again) {
		again = false;
		const began = performance.now();
		const view = await look().catch(() => null);
		if (!view) continue; // Chrome is restarting: the next time
		// One that moved meanwhile has its tab in front since.
		const front = moved.at > began ? moved.id : view.front;
		for (const id of spots.keys()) if (!(id in view.names)) spots.delete(id);
		const spot = front && front in view.names ? spots.get(front) : undefined;
		const data = JSON.stringify({ ...view, front, pointer: spot ?? null });
		if (data === sent) continue;
		sent = data;
		send('view', data);
	}
	looking = false;
}

// The user may switch tabs, which nothing here hears of.
setInterval(changed, TICK_MS).unref();
// Proxies close a connection that says nothing for a minute.
setInterval(() => viewers.forEach((res) => res.write(':\n\n')), SIGN_MS).unref();

/** Runs in the page, in patchright's own world: the site does not see it, nor changes what it gives. */
function placeOf(): Place {
	// Zoomed in by the user, a page's pixel is more than one of the screen's; the window's own sizes are the screen's.
	const scale = window.devicePixelRatio || 1;
	return {
		left: window.screenX + Math.max(0, window.outerWidth - window.innerWidth * scale) / 2,
		// All that Chrome draws around a page that is not the same on both sides is above it.
		top: window.screenY + Math.max(0, window.outerHeight - window.innerHeight * scale),
		scale,
		width: window.screen.width,
		height: window.screen.height
	};
}

/**
 * For a move of `id`'s mouse in `page`: what tells the viewers of each point
 * on its way. With nobody watching, or a page that does not say where it is,
 * nothing is told, and the pointer is not shown where it no longer is.
 */
export async function following(id: string, page: Page): Promise<(x: number, y: number) => void> {
	const place = viewers.size ? await Promise.race([page.evaluate(placeOf).catch(() => null), new Promise<null>((r) => setTimeout(r, 300, null).unref())]) : null;
	if (!place) {
		spots.delete(id);
		return () => {};
	}
	const { left, top, scale, width, height } = place;
	return (x, y) => {
		const spot = { x: Math.round(left + x * scale), y: Math.round(top + y * scale), width, height };
		spots.set(id, spot);
		moved = { id, at: performance.now() };
		send('move', JSON.stringify({ id, ...spot }));
	};
}

/** `id` pressed its mouse's button, where its pointer is. */
export function pressed(id: string) {
	if (spots.has(id)) send('press', JSON.stringify({ id }));
}
