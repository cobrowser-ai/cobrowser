/**
 * The history: what an agent did with the browser, with pictures, for the
 * user to read back on /history. One recording for each time an agent had
 * access, one entry for each action, with a picture of the page after it and
 * one before each click, with the point clicked.
 *
 * On /data, in HISTORY_DIR, a folder per recording:
 *
 *   recording.json   who, when, and why it ended
 *   actions.jsonl    a line when an action starts and one when it ends
 *   <n>.jpg          the pictures
 *
 * The browser is signed in to the user's accounts, so the pictures are
 * private: the page's password opens them, no tool does, and they go after
 * HISTORY_DAYS, or sooner when all of it takes more than HISTORY_MAX_MB.
 *
 * An action whose first line cannot be written does not run. After that
 * nothing here fails it: a picture that cannot be taken is left out, and the
 * history says so.
 */
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Page } from 'patchright';
import sharp from 'sharp';

const log = (msg: string) => process.stderr.write(`[cobrowser] ${msg}\n`);
const reason = (err: unknown) => (err instanceof Error ? err.message.split('\n')[0] : String(err));

function setting(name: string, standard: number): number {
	const given = process.env[name]?.trim();
	if (!given) return standard;
	const n = Number(given);
	if (Number.isFinite(n) && n >= 0) return n;
	log(`${name} is not a number: using ${standard}`);
	return standard;
}

const DIR = process.env.HISTORY_DIR ?? '/data/history';
/** 0 records nothing, and deletes what there is. */
export const HISTORY_DAYS = setting('HISTORY_DAYS', 7);
const MAX_BYTES = setting('HISTORY_MAX_MB', 500) * 1_000_000;
const PICTURE_MS = 3_000;

export type Status = 'ok' | 'failed' | 'stopped';

type Click = {
	what: string;
	picture: string;
	/** Where in the picture, from 0 to 1. None for a key press. */
	x?: number;
	y?: number;
};

/** What the agent gave with an action, in full: a label and the text. */
export type Details = [label: string, text: string][];
/** More than this is refused, not cut: a cut would be a place to hide something. */
export const MAX_DETAILS = 20_000;
const MAX_URL = 8_000;
/** More addresses than this are left out: who does not come through the proxy can make them up. */
const MAX_PLACES = 50;

export type Action = {
	n: number;
	at: number;
	/** The tool that did it, such as browser_click: the page shows its icon. */
	kind?: string;
	what: string;
	/** What it was for, in the agent's words. */
	why?: string;
	details?: Details;
	/** None while it runs. */
	status?: Status;
	ms?: number;
	error?: string;
	/** The page after it. */
	url?: string;
	picture?: string;
	clicks?: Click[];
	/** Why a picture is missing. */
	missing?: string;
};

type Info = {
	id: string;
	agent: string;
	/** What the agent said its task was about. */
	title?: string;
	session: string;
	started: number;
	/** What it asked for when the user allowed it. */
	asked?: string;
	/** Allowed with the user's accounts, or in a session without them. Not in recordings from before there was a choice. */
	accounts?: boolean;
	/** Where the agent's requests came from meanwhile, in the order first seen. Not in older recordings. */
	from?: string[];
	ended?: number;
	why?: string;
};

/** The recordings still going on. */
const active = new Set<string>();
/** What the history takes on disk, as of the last clean-up and what came since. */
let used = 0;
let fullUntil = 0;

/** What one agent does from Allow until its access ends. Makes nothing on disk before its first action. */
export class Recording {
	private readonly info: Info;
	private readonly dir: string;
	private made = false;
	/** A write failed, maybe halfway a line: the next one starts on a line of its own. */
	private torn = false;
	private actions = 0;
	private pictures = 0;
	private last: { digest: string; name: string } | null = null;

	constructor(agent: string, session: string, asked?: string, title?: string | null, accounts?: boolean, from?: string) {
		const started = Date.now();
		const id = `${new Date(started).toISOString().replace(/\D/g, '')}-${session}`;
		this.info = { id, agent, title: title ?? undefined, session, started, asked, accounts, from: from ? [from] : undefined };
		this.dir = join(DIR, id);
	}

	/** Its id in the history; none before its first action, or once it is deleted. */
	get id(): string | null {
		return this.made && existsSync(this.dir) ? this.info.id : null;
	}

	/** What the page lists it by, once its access ended. */
	get about(): { title: string; started: number } {
		return { title: this.info.title ?? this.info.asked ?? '', started: this.info.started };
	}

	/** For a title that comes after the user allowed it. */
	setTitle(title: string | null) {
		this.info.title = title ?? undefined;
		this.changed();
	}

	/** Another address the agent's requests come from. */
	cameFrom(place: string) {
		const from = (this.info.from ??= []);
		if (from.includes(place) || from.length >= MAX_PLACES) return;
		from.push(place);
		this.changed();
	}

	private changed() {
		if (!this.id) return;
		try {
			this.saveInfo();
		} catch (err) {
			log(`history: ${reason(err)}`);
		}
	}

	/** Throws when it cannot be written: the action must not run then. */
	begin(what: string, details?: Details, why?: string, kind?: string): Entry {
		const action: Action = { n: ++this.actions, at: Date.now(), kind, what, why, details };
		if (!this.made) {
			mkdirSync(this.dir, { recursive: true, mode: 0o700 });
			this.saveInfo();
			this.made = true;
			active.add(this.info.id);
		}
		this.write(action);
		return new Entry(this, action);
	}

	end(why: string) {
		active.delete(this.info.id);
		if (!this.made || this.info.ended) return;
		this.info.ended = Date.now();
		this.info.why = why;
		try {
			this.saveInfo();
		} catch (err) {
			log(`history: ${reason(err)}`);
		}
	}

	private saveInfo() {
		writeFileSync(join(this.dir, 'recording.json'), JSON.stringify(this.info), { mode: 0o600 });
	}

	write(action: Action) {
		const line = `${this.torn ? '\n' : ''}${JSON.stringify(action)}\n`;
		this.torn = true;
		appendFileSync(join(this.dir, 'actions.jsonl'), line, { mode: 0o600 });
		this.torn = false;
		used += Buffer.byteLength(line);
	}

	/** Saves what the tab shows. The same picture as the one before is not saved twice. */
	async picture(page: Page): Promise<{ name: string; width: number; height: number }> {
		if (!this.made) throw new Error('the history could not be written');
		// `caret`: Playwright would otherwise add a style to the page to hide it.
		const jpeg = await page.screenshot({ type: 'jpeg', quality: 60, scale: 'css', caret: 'initial', timeout: PICTURE_MS });
		const { width, height } = await sharp(jpeg).metadata();
		const digest = createHash('sha256').update(jpeg).digest('hex');
		if (this.last?.digest === digest) return { name: this.last.name, width, height };
		if (!(await roomFor(jpeg.length))) throw new Error('the history is full (HISTORY_MAX_MB)');
		const name = `${++this.pictures}.jpg`;
		await writeFile(join(this.dir, name), jpeg, { mode: 0o600 });
		used += jpeg.length;
		this.last = { digest, name };
		return { name, width, height };
	}
}

/** One action, while it runs. */
export class Entry {
	private readonly recording: Recording;
	private readonly action: Action;

	constructor(recording: Recording, action: Action) {
		this.recording = recording;
		this.action = action;
	}

	/** What it turned out to be, once the element it is on was found. Written when it is over. */
	called(what: string) {
		this.action.what = what;
	}

	/** Just before a click at `point`, or before a key press, without one. */
	async before(page: Page, what: string, point?: { x: number; y: number }) {
		await this.take(async () => {
			const { name, width, height } = await this.recording.picture(page);
			(this.action.clicks ??= []).push({ what, picture: name, ...(point && { x: point.x / width, y: point.y / height }) });
		});
	}

	/** The page as the action left it. */
	async after(page: Page) {
		await this.take(async () => {
			const url = page.url();
			this.action.url = url.length > MAX_URL ? `${url.slice(0, MAX_URL)}… (${url.length - MAX_URL} more characters)` : url;
			this.action.picture = (await this.recording.picture(page)).name;
		});
	}

	finish(status: Status, error?: string) {
		try {
			this.recording.write({ ...this.action, status, error, ms: Date.now() - this.action.at });
		} catch (err) {
			// Its first line is there: it reads back as not finished.
			log(`history: ${reason(err)}`);
		}
	}

	private async take(fn: () => Promise<void>) {
		try {
			await fn();
		} catch (err) {
			this.action.missing = reason(err).slice(0, 200);
		}
	}
}

// Reading back. An id or a picture's name comes from the page's address, so
// neither is used in a path before it has been checked.
const ID = /^\d{17}-[0-9a-f]{8}$/;
const PICTURE = /^\d{1,6}\.jpg$/;

async function ids(): Promise<string[]> {
	const names = await readdir(DIR).catch((err: NodeJS.ErrnoException) => {
		if (err.code !== 'ENOENT') log(`history: ${reason(err)}`);
		return [];
	});
	return names.filter((n) => ID.test(n)).sort();
}

export type Read = Info & { running: boolean; actions: Action[] };

export async function readRecording(id: string): Promise<Read | null> {
	if (!ID.test(id)) return null;
	const dir = join(DIR, id);
	try {
		const info = JSON.parse(await readFile(join(dir, 'recording.json'), 'utf8')) as Info;
		const actions = new Map<number, Action>();
		for (const line of (await readFile(join(dir, 'actions.jsonl'), 'utf8')).split('\n')) {
			try {
				const a = JSON.parse(line) as Action;
				actions.set(a.n, a);
			} catch {
				// the empty last line, or one cut short when the app went down
			}
		}
		const running = active.has(id);
		const all = [...actions.values()];
		if (!running) {
			for (const a of all) a.status ??= 'stopped';
			if (!info.ended) {
				info.ended = (await stat(join(dir, 'actions.jsonl'))).mtimeMs;
				info.why = 'restart';
			}
		}
		return { ...info, running, actions: all };
	} catch (err) {
		if ((err as NodeJS.ErrnoException).code !== 'ENOENT') log(`history: ${id}: ${reason(err)}`);
		return null;
	}
}

/** Every recording, the newest first, without its actions. */
export async function listRecordings() {
	const all = await Promise.all((await ids()).reverse().map(readRecording));
	return all
		.filter((r) => r !== null)
		.map(({ actions, ...info }) => ({
			...info,
			actions: actions.length,
			failed: actions.filter((a) => a.status === 'failed').length,
			sites: [...new Set(actions.map((a) => (a.url && URL.canParse(a.url) ? new URL(a.url).hostname : '')))].filter(Boolean)
		}));
}

export async function readPicture(id: string, name: string): Promise<Buffer | null> {
	if (!ID.test(id) || !PICTURE.test(name)) return null;
	return readFile(join(DIR, id, name)).catch(() => null);
}

/** Deletes one recording; false for one that is still going on. */
export async function deleteRecording(id: string): Promise<boolean> {
	if (!ID.test(id) || active.has(id)) return false;
	await rm(join(DIR, id), { recursive: true, force: true });
	return true;
}

/** Deletes every recording but those still going on. */
export async function deleteAllRecordings() {
	for (const id of await ids()) await deleteRecording(id);
}

async function roomFor(bytes: number): Promise<boolean> {
	if (used + bytes <= MAX_BYTES) return true;
	if (Date.now() < fullUntil) return false;
	await cleanHistory();
	if (used + bytes <= MAX_BYTES) return true;
	// Only recordings still going on are left: no use looking again for every picture.
	fullUntil = Date.now() + 60_000;
	return false;
}

let cleaning: Promise<void> | null = null;

/** Deletes what is too old, then the oldest while it takes too much. Never one still going on. */
export function cleanHistory(): Promise<void> {
	cleaning ??= clean()
		.catch((err) => log(`history: cleaning up: ${reason(err)}`))
		.then(() => {
			cleaning = null;
		});
	return cleaning;
}

async function clean() {
	const oldest = Date.now() - HISTORY_DAYS * 24 * 60 * 60_000;
	const kept: { id: string; size: number }[] = [];
	let deleted = 0;
	for (const id of await ids()) {
		const dir = join(DIR, id);
		const files = await Promise.all((await readdir(dir)).map((f) => stat(join(dir, f)).catch(() => null)));
		const last = Math.max(0, ...files.map((f) => f?.mtimeMs ?? 0));
		if (last <= oldest && (await deleteRecording(id))) deleted++;
		else kept.push({ id, size: files.reduce((sum, f) => sum + (f?.size ?? 0), 0) });
	}
	let total = kept.reduce((sum, k) => sum + k.size, 0);
	// To somewhat under the limit, so there is room again for more than one picture.
	for (const { id, size } of kept) {
		if (total <= MAX_BYTES * 0.9) break;
		if (!(await deleteRecording(id))) continue;
		total -= size;
		deleted++;
	}
	used = total;
	if (deleted) log(`history: ${deleted} old recording${deleted === 1 ? '' : 's'} deleted`);
}
