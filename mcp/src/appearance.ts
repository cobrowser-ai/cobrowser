/**
 * Chrome's own Mode, light or dark, as the device the user watches on: their
 * page says which it has when it opens, when it comes to the front, and when
 * the device switches. A change goes to COLOR_SCHEME_WANTED only while no
 * agent has access, since Chrome restarts on it and an agent at work would
 * lose its page: start.sh, as root, copies it to where the launcher reads it
 * at each launch, and restarts Chrome. The page says when one waits.
 *
 * No file is light, as Chrome is without one, so a light device restarts
 * nothing.
 */
import { readFileSync, renameSync, writeFileSync } from 'node:fs';

export type Scheme = 'light' | 'dark';

const FILE = process.env.COLOR_SCHEME_WANTED ?? '/data/appearance/color-scheme';

const log = (msg: string) => process.stderr.write(`[cobrowser] ${msg}\n`);

const isScheme = (s: unknown): s is Scheme => s === 'light' || s === 'dark';

let written: Scheme = 'light';
try {
	const s = readFileSync(FILE, 'utf8').trim();
	if (isScheme(s)) written = s;
} catch (err) {
	if ((err as NodeJS.ErrnoException).code !== 'ENOENT') log(`reading ${FILE}: ${err}`);
}
let wanted: Scheme = written;

/** What the user's device has now. False when it is not light or dark. */
export function want(scheme: unknown): boolean {
	if (!isScheme(scheme)) return false;
	wanted = scheme;
	return true;
}

/** Writes the wanted scheme, unless agents are at work: then it waits. */
export function applyScheme(agentsAtWork: boolean) {
	if (wanted === written || agentsAtWork) return;
	try {
		writeFileSync(`${FILE}.new`, wanted + '\n', { mode: 0o600 });
		renameSync(`${FILE}.new`, FILE);
		written = wanted;
		log(`color scheme ${wanted}, as the user's device: Chrome restarts`);
	} catch (err) {
		log(`writing ${FILE}: ${err instanceof Error ? err.message : err}`);
	}
}

/** The scheme Chrome switches to once no agent has access, or null. */
export const schemeWaiting = (): Scheme | null => (wanted === written ? null : wanted);
