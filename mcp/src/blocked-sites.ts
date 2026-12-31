/**
 * Sites Cobrowser never opens: email, banks and payments, government
 * and password managers (blocked-sites.json). Whoever holds someone's email
 * can reset every other account, and the rest hold money or identity. An
 * agent that a page has steered cannot reach them, whatever it is told.
 *
 * This is the early check, for a clear error; the egress proxy
 * (nas/egress-proxy.mjs) holds the same list for every request Chrome makes.
 */
import { readFileSync } from 'node:fs';

const lists = JSON.parse(readFileSync(new URL('./blocked-sites.json', import.meta.url), 'utf8')) as Record<
	string,
	string | string[]
>;

const BLOCKED = new Set(
	[
		...Object.values(lists).filter(Array.isArray).flat(),
		...(process.env.BLOCKED_SITES ?? '').split(',')
	]
		.map((d) => d.trim().toLowerCase().replace(/^\.+|\.+$/g, ''))
		.filter(Boolean)
);

/** The blocked domain `host` is, or is under; undefined when it is not blocked. */
export function blockedSite(host: string): string | undefined {
	let h = host.toLowerCase().replace(/\.+$/, '');
	for (;;) {
		if (BLOCKED.has(h)) return h;
		const dot = h.indexOf('.');
		if (dot < 0) return undefined;
		h = h.slice(dot + 1);
	}
}
