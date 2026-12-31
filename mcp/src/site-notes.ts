/**
 * Notes on sites the agent uses often: how to search them well, which
 * filters to set. A tool result carries a site's notes the first time a
 * session's tab lands there; after that the agent has them.
 *
 * Two sources:
 *
 * - SITE_NOTES in the app's settings, the user's own, one per line,
 *   `domain: note` (`#` starts a comment). Read-only here.
 * - Notes an agent wrote with site_note_add, when the user asked for one. A
 *   page may have steered it, and what a note says is followed as the
 *   user's. So it waits, in a file of its own, until the user allows it on
 *   their page, where they see all of it. No tool gives a note that waits to
 *   any agent, only how many there are. Once allowed it is in
 *   SITE_NOTES_FILE on /data, until site_note_remove. (Notes from before
 *   there was this step are there too, without `allowed`.)
 *
 * A note holds for its domain and every name under it. One an agent wrote
 * holds no wider than one site: the name a site is registered under
 * (example.co.uk for shop.example.co.uk, x.github.io for x.github.io), which
 * Chrome knows from its public suffix list and the tools ask it for. What is
 * above that name, co.uk or github.io, is other people's sites.
 */
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export type Note = {
	/** Agent notes only: what site_note_remove takes. */
	id?: number;
	domain: string;
	text: string;
	/** Agent notes only: when it was written (YYYY-MM-DD). */
	added?: string;
	/** Agent notes only: when the user allowed it. */
	allowed?: string;
};

/** A note that waits for the user's OK. */
export type WaitingNote = {
	/** The number it keeps. */
	id: number;
	/** What the page's buttons send. No other note ever gets it, as one can get a number that came free: a click is for the text that was shown. */
	key: string;
	domain: string;
	text: string;
	/** The agent that wrote it, as the page calls that one. */
	by: string;
	at: number;
};

const FILE = process.env.SITE_NOTES_FILE ?? '/data/notes/site-notes.json';
/** Apart from the others: a version from before there was this step gives agents all that is in FILE. */
const WAITING_FILE = join(dirname(FILE), 'waiting.json');
export const MAX_NOTE_LENGTH = 1_000;
const MAX_AGENT_NOTES = 200;
const MAX_WAITING = 10;

const log = (msg: string) => process.stderr.write(`[cobrowser] ${msg}\n`);

const OWN: Note[] = [];
for (const raw of (process.env.SITE_NOTES ?? '').split('\n')) {
	const line = raw.trim();
	if (!line || line.startsWith('#')) continue;
	const m = /^([a-z0-9.-]+\.[a-z]{2,})\s*:\s*(.+)$/i.exec(line);
	if (!m) {
		log(`SITE_NOTES: skipping a line that is not "domain: note": ${line.slice(0, 60)}`);
		continue;
	}
	OWN.push({ domain: m[1].toLowerCase().replace(/^\.+|\.+$/g, ''), text: m[2] });
}

function read<T>(file: string): T[] {
	try {
		return JSON.parse(readFileSync(file, 'utf8')) as T[];
	} catch (err) {
		if ((err as NodeJS.ErrnoException).code !== 'ENOENT') log(`reading ${file}: ${err}`);
		return [];
	}
}

/** Throws when it cannot be written, and gives back what now is in the file. */
function write<T>(file: string, notes: T[]): T[] {
	mkdirSync(dirname(file), { recursive: true });
	const tmp = `${file}.tmp`;
	writeFileSync(tmp, JSON.stringify(notes, null, 2));
	renameSync(tmp, file);
	return notes;
}

let saved = read<Note>(FILE);
let waiting = read<WaitingNote>(WAITING_FILE);

/** One higher than any in use or waiting. */
const nextId = () => Math.max(0, ...[...saved, ...waiting].map((n) => n.id ?? 0)) + 1;
const same = (a: Note, b: Note) => a.id === b.id && a.domain === b.domain && a.text === b.text;

// A version from before there was this step, run in between, does not see the
// ones that wait, and may have given the number of one to another note.
for (const n of waiting) if (saved.some((s) => s.id === n.id && !same(s, n))) n.id = nextId();

const clean = (name: string) => name.toLowerCase().replace(/\.+$/, '');

/** Whether `host` is `domain` or a name under it. */
const under = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`);

/**
 * `host` and each domain it is under, as far as `site`: the name its site is
 * registered under. Only the host when it has none (an address in numbers,
 * a name without a dot, a suffix such as github.io itself).
 */
export function domainsOf(host: string, site: string): string[] {
	let h = clean(host);
	const top = clean(site);
	const out = [h];
	if (!top || !h.endsWith(`.${top}`)) return out;
	while (h !== top) {
		h = h.slice(h.indexOf('.') + 1);
		out.push(h);
	}
	return out;
}

/** Whether any note may be for `host`: a quick look, before it is known where its site ends. */
export const mayHaveNotes = (host: string) => allNotes().some((n) => under(clean(host), n.domain));

/**
 * Every note for `host`, whose site is registered as `site`. The user's own
 * hold for their domain and every name under it, as they wrote it; one an
 * agent wrote only when it is for the host or a domain of its own site.
 */
export function siteNotes(host: string, site: string): Note[] {
	const within = new Set(domainsOf(host, site));
	return [...OWN.filter((n) => under(clean(host), n.domain)), ...saved.filter((n) => within.has(n.domain))];
}

/** Every note that agents get. */
export function allNotes(): Note[] {
	return [...OWN, ...saved];
}

/** Those that wait for the user's OK, the oldest first. What they say is for the user's page only. */
export const waitingNotes = (): readonly WaitingNote[] => waiting;

/**
 * On one line and without what does not show on the page: control characters,
 * those without a width, those that turn text around. A note could say
 * something in them to an agent that the user who allows it never saw. (The
 * two that have a code here are a blank in Braille and a stand-in for an object.)
 */
const asShown = (t: string) =>
	t
		.replace(/[\s\u2800]+/g, ' ')
		.replace(/[\p{C}\p{Default_Ignorable_Code_Point}\ufffc]/gu, '')
		.replace(/ +/g, ' ')
		.trim();

const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** An agent's note, for the user to decide on. */
export function addNote(domain: string, given: string, by: string): WaitingNote {
	const text = asShown(given);
	if (!text) throw new Error('Nothing was saved: there is no text in that note.');
	if (waiting.length >= MAX_WAITING) {
		throw new Error(`Nothing was saved: ${waiting.length} notes wait for the user's OK already, the most there can be. Ask them to decide on those first, on their page.`);
	}
	if (saved.length + waiting.length >= MAX_AGENT_NOTES) {
		throw new Error(`There are ${saved.length + waiting.length} saved notes, the most this keeps: remove some first.`);
	}
	const note: WaitingNote = { id: nextId(), key: randomUUID(), domain, text, by, at: Date.now() };
	waiting = write(WAITING_FILE, [...waiting, note]);
	log(`note ${note.id} for ${domain} waits for the user's OK`);
	return note;
}

/** Only ever called for a click by the user on their page. Undefined when that note no longer waits. */
export function decideNote(key: string, allow: boolean): WaitingNote | undefined {
	const note = waiting.find((n) => n.key === key);
	if (!note) return undefined;
	const { id, domain, text, at } = note;
	// It is among them already when an earlier OK got no further than the first of the two files.
	const others = saved.filter((n) => !same(n, note));
	if (allow) saved = write(FILE, [...others, { id, domain, text, added: day(at), allowed: day(Date.now()) }]);
	else if (others.length < saved.length) saved = write(FILE, others);
	waiting = write(WAITING_FILE, waiting.filter((n) => n !== note));
	log(`note ${id} for ${domain} ${allow ? 'allowed' : 'discarded'} by the user`);
	return note;
}

export function removeNote(id: number): Note | undefined {
	const note = saved.find((n) => n.id === id);
	if (!note) return undefined;
	saved = write(FILE, saved.filter((n) => n !== note));
	log(`note ${id} for ${note.domain} removed`);
	return note;
}

/** For an agent that wants to write it again. */
export function takeBack(id: number): WaitingNote | undefined {
	const note = waiting.find((n) => n.id === id);
	if (!note) return undefined;
	waiting = write(WAITING_FILE, waiting.filter((n) => n !== note));
	log(`note ${id} for ${note.domain} taken back`);
	return note;
}

/** How a note reads in a tool result. */
export function describe(n: Note): string {
	if (n.id === undefined) return `- ${n.text} [set by the user in the app's settings]`;
	return `- ${n.text} [#${n.id}, ${n.allowed ? `written by an agent, allowed by the user on ${n.allowed}` : `saved by an agent at the user's request on ${n.added}`}]`;
}

export const siteNotesCount = () => new Set(allNotes().map((n) => n.domain)).size;
