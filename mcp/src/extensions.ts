/**
 * The extensions the user added on their page (/browser), from the Chrome Web
 * Store. Chrome installs them itself and keeps them: start.sh, as root, turns
 * this file into a policy that names them, and restarts Chrome when the file
 * changes. The base's policy refuses every other extension, so nothing else
 * can be installed, from the keyboard or by a page. No tool reads or changes
 * the list: only the page does, behind its own login.
 *
 * The file is this server's, a line each: the extension's ID, a space and its
 * name from the Web Store. start.sh takes only the 32 letters at the start of
 * a line from it, and at most MAX_EXTENSIONS of them.
 */
import { readFileSync, renameSync, writeFileSync } from 'node:fs';

export type Extension = { id: string; name: string };

const FILE = process.env.EXTENSIONS_FILE ?? '/data/extensions/wanted';
export const MAX_EXTENSIONS = 20;
const ID = /^[a-p]{32}$/;
const STORE = 'https://chromewebstore.google.com/detail/';

const log = (msg: string) => process.stderr.write(`[cobrowser] ${msg}\n`);

export function extensions(): Extension[] {
	let text = '';
	try {
		text = readFileSync(FILE, 'utf8');
	} catch (err) {
		if ((err as NodeJS.ErrnoException).code !== 'ENOENT') log(`reading ${FILE}: ${err}`);
	}
	const list: Extension[] = [];
	for (const line of text.split('\n')) {
		const id = line.slice(0, 32);
		if (ID.test(id) && !list.some((e) => e.id === id)) list.push({ id, name: line.slice(33).trim() || id });
	}
	return list;
}

function store(list: Extension[]) {
	const tmp = `${FILE}.new`;
	writeFileSync(tmp, list.map((e) => `${e.id} ${e.name}\n`).join(''), { mode: 0o600 });
	renameSync(tmp, FILE);
}

/** The ID in what the user pasted: a Web Store link or the ID itself. */
export function idIn(input: string): string | null {
	const text = input.trim();
	if (ID.test(text)) return text;
	try {
		const url = new URL(text);
		if (url.hostname !== 'chromewebstore.google.com' && url.hostname !== 'chrome.google.com') return null;
		const id = url.pathname.split('/').find((part) => ID.test(part));
		return id ?? null;
	} catch {
		return null;
	}
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

/**
 * The name the Web Store gives the extension, or null when it has none by
 * that ID: its page is then titled "Chrome Web Store" alone. Throws when the
 * store does not answer.
 */
export async function storeName(id: string): Promise<string | null> {
	const res = await fetch(STORE + id, { signal: AbortSignal.timeout(10_000) });
	if (!res.ok) throw new Error(`the Web Store answered ${res.status}`);
	const html = (await res.text()).slice(0, 5_000_000);
	const title = /<title>([^<]*)<\/title>/i.exec(html)?.[1] ?? '';
	const name = / - Chrome Web Store$/.exec(title) ? title.slice(0, -' - Chrome Web Store'.length) : '';
	const decoded = name
		.replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
		.replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCodePoint(parseInt(n, 16)))
		.replace(/&(\w+);/g, (all, n: string) => ENTITIES[n] ?? all);
	// One line, printable, not too long.
	const clean = decoded.replace(/[\p{C}]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
	return clean || null;
}

export type AddResult = { added: Extension } | { error: string };

export async function addExtension(input: string): Promise<AddResult> {
	const id = idIn(input);
	if (!id) return { error: 'That is not a link to an extension in the Chrome Web Store, nor its ID (32 letters a to p).' };
	const list = extensions();
	const there = list.find((e) => e.id === id);
	if (there) return { error: `${there.name} is there already.` };
	if (list.length >= MAX_EXTENSIONS) return { error: `There are ${MAX_EXTENSIONS} already, the most there can be. Remove one first.` };
	let name: string | null;
	try {
		name = await storeName(id);
	} catch (err) {
		log(`extension ${id}: the Web Store: ${err instanceof Error ? err.message : err}`);
		return { error: 'The Chrome Web Store did not answer, so nothing was added. Try again in a moment.' };
	}
	if (!name) return { error: `The Chrome Web Store has no extension ${id}.` };
	const added = { id, name };
	store([...list, added]);
	return { added };
}

/** The extension that was removed, or null when it was not there. */
export function removeExtension(id: string): Extension | null {
	const list = extensions();
	const gone = list.find((e) => e.id === id);
	if (!gone) return null;
	store(list.filter((e) => e !== gone));
	return gone;
}
