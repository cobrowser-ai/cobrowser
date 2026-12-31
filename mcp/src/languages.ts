/**
 * The languages the browser uses, chosen on the user's page (/browser): the
 * one they want first, then the app's own (BROWSER_LANGUAGES) without it, so
 * English first on a Dutch default is en-US,en,nl-NL,nl. They are Chrome's own
 * language, of its menus and messages, and what sites are told the user
 * prefers. The list goes to LANGUAGES_WANTED; start.sh, as root, checks it and
 * hands it to the launcher, which takes it at each launch, and restarts
 * Chrome. No file: the app's own.
 */
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';

const FILE = process.env.LANGUAGES_WANTED ?? '/data/languages/wanted';
/** The app's own, as start.sh gives them: en-US,en by default. */
export const DEFAULT_LANGUAGES = (process.env.BROWSER_LANGUAGES_DEFAULT ?? '').split(',').filter(Boolean);

const TAG = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;

/** The choices on the page, each in its own language, with the tags it puts first. */
export const CHOICES: { key: string; name: string; tags: string[] }[] = [
	{ key: 'en-US', name: 'English (US)', tags: ['en-US', 'en'] },
	{ key: 'en-GB', name: 'English (UK)', tags: ['en-GB', 'en'] },
	{ key: 'nl-NL', name: 'Nederlands', tags: ['nl-NL', 'nl'] },
	{ key: 'de-DE', name: 'Deutsch', tags: ['de-DE', 'de'] },
	{ key: 'fr-FR', name: 'Français', tags: ['fr-FR', 'fr'] },
	{ key: 'es-ES', name: 'Español', tags: ['es-ES', 'es'] },
	{ key: 'it-IT', name: 'Italiano', tags: ['it-IT', 'it'] },
	{ key: 'pt-PT', name: 'Português', tags: ['pt-PT', 'pt'] },
	{ key: 'pt-BR', name: 'Português (Brasil)', tags: ['pt-BR', 'pt'] },
	{ key: 'pl-PL', name: 'Polski', tags: ['pl-PL', 'pl'] },
	{ key: 'sv-SE', name: 'Svenska', tags: ['sv-SE', 'sv'] },
	{ key: 'da-DK', name: 'Dansk', tags: ['da-DK', 'da'] },
	{ key: 'nb-NO', name: 'Norsk', tags: ['nb-NO', 'nb'] },
	{ key: 'fi-FI', name: 'Suomi', tags: ['fi-FI', 'fi'] },
	{ key: 'tr-TR', name: 'Türkçe', tags: ['tr-TR', 'tr'] }
];

const log = (msg: string) => process.stderr.write(`[cobrowser] ${msg}\n`);

const primary = (tag: string) => tag.split('-')[0].toLowerCase();

/** The chosen list, or null when the app's own holds. */
export function chosenLanguages(): string[] | null {
	try {
		const list = readFileSync(FILE, 'utf8').trim().split(',');
		return list.every((t) => TAG.test(t)) ? list : null;
	} catch (err) {
		if ((err as NodeJS.ErrnoException).code !== 'ENOENT') log(`reading ${FILE}: ${err}`);
		return null;
	}
}

/** The languages in use, by name and once each: "English, Dutch". */
export function languageNames(list: string[]): string {
	const names = new Intl.DisplayNames(['en'], { type: 'language' });
	const seen = [...new Set(list.map(primary))];
	return seen.map((l) => names.of(l) ?? l).join(', ');
}

/** The tags a language code typed by the user puts first: pt-BR gives pt-BR,pt. */
function tagsOf(code: string): string[] | null {
	const tag = code.trim().replace(/_/g, '-');
	if (!TAG.test(tag) || tag.length > 20) return null;
	const [lang, ...rest] = tag.split('-');
	const canonical = [lang.toLowerCase(), ...rest.map((r) => (r.length === 2 ? r.toUpperCase() : r))].join('-');
	return rest.length ? [canonical, lang.toLowerCase()] : [canonical];
}

export type ChooseResult = { list: string[] | null } | { error: string };

/**
 * The user's choice: `first`, a key of CHOICES or "default", or `code`, a
 * language code, which wins when given.
 */
export function chooseLanguages(first: string, code: string): ChooseResult {
	let tags: string[] | null;
	if (code.trim()) {
		tags = tagsOf(code);
		if (!tags) return { error: 'That is not a language code like pt-BR or ja.' };
	} else if (first === 'default') {
		rmSync(FILE, { force: true });
		return { list: null };
	} else {
		tags = CHOICES.find((c) => c.key === first)?.tags ?? null;
		if (!tags) return { error: 'Choose a language.' };
	}
	const lang = primary(tags[0]);
	const list = [...tags, ...DEFAULT_LANGUAGES.filter((t) => primary(t) !== lang)];
	writeFileSync(`${FILE}.new`, list.join(',') + '\n', { mode: 0o600 });
	renameSync(`${FILE}.new`, FILE);
	return { list };
}
