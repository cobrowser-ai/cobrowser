/**
 * Keeps an agent off a page while one of its password or code fields holds
 * something the agent did not type.
 *
 * The user signs in over VNC, in the tab the agent works in. What they type
 * is left out of browser_read's outline (outline.ts), but any answer that
 * depends on the page can give some of it away. A selector that names a
 * table row by what is in it finds the row for a right guess only; so does
 * one on a field's `value` attribute where the page copies what is typed
 * into it, as React does; and a site's own "show password" button puts it
 * on the screen. So while such a field holds something, no tool reads the
 * page or acts on it: that is looked at when a call starts and again when
 * it ends. Going elsewhere still works, or an agent could be stuck on a
 * page for good.
 *
 * A call can be at work when the user's first character comes. What it
 * answers is then not given, and that alone is not enough: a wait for an
 * element that an agent named would end at the moment a guess came true,
 * and how long the call took would tell. So such a wait is given up as soon
 * as the page has a password or code in it, and what a selector found is
 * looked at once more before anything is done with it (`unlessHeld`).
 *
 * Which fields: those the screen shows as dots, and those the page marks as
 * a password or a one-time code. A field that was one stays one, and so
 * does a field with its name or id: "show password" turns the field into
 * plain text, or puts a plain one in its place.
 *
 * What the agent typed itself is nothing it must not know. So a field does
 * not count while it holds only what the agent's own keys left there: it
 * was empty or all the agent's before, and afterwards it holds that with
 * the typed text in it, or with a part taken out, and nothing else.
 *
 * All this is kept in the driver's own JavaScript world, one for each frame
 * for as long as its document lasts, which the page's scripts do not share.
 */
import type { Frame, Page } from 'patchright';

/** The driver's own world: never the page's. */
const WORLD = { isolatedContext: true };
/** How long a frame gets to answer. One that does not is loading or stuck, and nobody is typing in it. */
const ANSWER_MS = 2_000;
/** How often a page is looked at while a tool waits for something an agent named. */
const LOOK_MS = 100;
/** How long a frame keeps the next one waiting for its turn to be asked. */
const TURN_MS = 25;

const log = (msg: string) => process.stderr.write(`[cobrowser] ${msg}\n`);

type Ask = { is: 'held' } | { is: 'secret' } | { is: 'cursor' } | { is: 'typing'; clear: boolean } | { is: 'typed'; texts: string[] };
type Field = HTMLInputElement | HTMLTextAreaElement;
type Kept = {
	/** The fields that were a password or code field at some time. */
	once: WeakSet<Element>;
	/** Their names and ids. */
	names: Set<string>;
	/** What an agent's own keys left in a field. */
	own: WeakMap<Element, string>;
	/**
	 * The field an agent's keys go to now: what it held before, whether that
	 * was all the agent's, and whether it is all selected to be replaced.
	 */
	typing: { field: Field; held: string; mine: boolean; clear: boolean } | null;
};

/**
 * Runs in the page, in the driver's world, for one frame's document. Answers
 * what `ask` asks, or says what went wrong.
 */
function fields(ask: Ask): boolean | string {
	try {
		const scope = globalThis as typeof globalThis & {
			cobrowserFields?: Kept;
			cobrowserOutline?: { value: (el: Field) => string; style: (el: Element) => CSSStyleDeclaration };
		};
		const kept = (scope.cobrowserFields ??= { once: new WeakSet(), names: new Set(), own: new WeakMap(), typing: null });
		// While outline.ts reads a page, `value` gives a note in this world and the styles asked for are counted.
		// Its guard has the real ones.
		const real = scope.cobrowserOutline;
		const valueOf = (el: Field) => (real ? real.value(el) : el.value);
		const styleOf = (el: Element) => (real ? real.style(el) : getComputedStyle(el));
		const OTHER = /^(checkbox|radio|file|hidden|button|submit|reset|image|range|color)$/;
		/** A field that holds text. */
		const isField = (el: Element | null): el is Field =>
			!!el && (el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && !OTHER.test((el as HTMLInputElement).type)));
		// Shown as dots on screen, or marked as a password or a one-time code: the test outline.ts has, to be
		// kept the same.
		const marked = (el: Element) => {
			const type = (el as HTMLInputElement).type;
			if (el.tagName === 'INPUT' && OTHER.test(type)) return false;
			if (type === 'password') return true;
			if (/(^|\s)(current-password|new-password|one-time-code)(\s|$)/i.test(el.getAttribute('autocomplete') ?? '')) return true;
			const dots = styleOf(el).getPropertyValue('-webkit-text-security');
			return dots !== '' && dots !== 'none';
		};
		// Or was one before, itself or by its name or id.
		const secret = (el: Element) => {
			const names = [`name ${el.getAttribute('name') ?? ''}`, `id ${el.id}`].filter((name) => !name.endsWith(' '));
			if (marked(el)) {
				kept.once.add(el);
				for (const name of names) kept.names.add(name);
				return true;
			}
			return kept.once.has(el) || names.some((name) => kept.names.has(name));
		};
		/** What has the focus in this document, through shadow roots. */
		const focus = () => {
			let at = document.activeElement;
			while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement;
			return at;
		};

		if (ask.is === 'held') {
			const all = (root: Document | ShadowRoot): Element[] => {
				const found = [...root.querySelectorAll('input, textarea, [contenteditable]')];
				for (const el of root.querySelectorAll('*')) if (el.shadowRoot) found.push(...all(el.shadowRoot));
				return found;
			};
			let held = false;
			// Every field is looked at, empty ones too, so that a password field of now is known as one later.
			for (const el of all(document)) {
				if (isField(el)) {
					if (secret(el) && valueOf(el) && kept.own.get(el) !== valueOf(el)) held = true;
				} else if ((el as HTMLElement).isContentEditable && secret(el) && /[^\s\u200b-\u200d\ufeff]/.test(el.textContent ?? '')) {
					held = true; // a box to write in that the screen shows as dots, with more in it than an editor's own blanks
				}
			}
			return held;
		}
		if (ask.is === 'secret') {
			const at = focus();
			return !!at && secret(at);
		}
		if (ask.is === 'cursor') {
			// A document that the keys do not go to keeps the field that had its focus last.
			const at = document.hasFocus() ? focus() : null;
			return !!at && secret(at);
		}
		if (ask.is === 'typing') {
			const at = focus();
			const held = isField(at) ? valueOf(at) : '';
			kept.typing = isField(at) ? { field: at, held, mine: held === '' || kept.own.get(at) === held, clear: ask.clear } : null;
			return true;
		}
		const typing = kept.typing;
		kept.typing = null;
		if (!typing) return true;
		const { field, held } = typing;
		const now = valueOf(field);
		if (now === held) return true; // the keys did not go to it: as it was
		// What it held with the text in it, in place of a part of it or of nothing, and not one character more.
		const fits = (text: string) => {
			let start = 0;
			while (start < held.length && start < now.length && held[start] === now[start]) start++;
			let end = 0;
			while (end < held.length && end < now.length && held[held.length - 1 - end] === now[now.length - 1 - end]) end++;
			for (let at = Math.min(start, now.length - text.length); at >= 0; at--) {
				const rest = now.length - at - text.length;
				if (rest <= end && held.length - rest >= at && now.startsWith(text, at)) return true;
			}
			return false;
		};
		// A field that held something else is the agent's own only when all of that was replaced.
		if (typing.mine ? ask.texts.some(fits) : typing.clear && ask.texts.includes(now)) kept.own.set(field, now);
		else kept.own.delete(field);
		return true;
	} catch (err) {
		return String(err);
	}
}

/**
 * What `frame`'s document answers: null when it gives no answer (it left, or
 * the frame is stuck), a text when the look at it failed.
 */
async function ask(frame: Frame, what: Ask): Promise<boolean | string | null> {
	let timer: NodeJS.Timeout;
	const late = new Promise<null>((resolve) => {
		timer = setTimeout(() => resolve(null), ANSWER_MS);
	});
	const answer = frame.evaluate(fields, what, WORLD).catch(() => null);
	return Promise.race([answer, late]).finally(() => clearTimeout(timer));
}

/**
 * What each frame of `page` answers. They are asked one after another:
 * answers to calls that go to the browser together come some 40 ms late
 * over its debugging port. A frame that takes its time does not keep the
 * others waiting, though.
 */
async function askAll(page: Page, what: Ask): Promise<(boolean | string | null)[]> {
	const answers: Promise<boolean | string | null>[] = [];
	for (const frame of page.frames()) {
		const answer = ask(frame, what);
		answers.push(answer);
		let timer: NodeJS.Timeout;
		const turn = new Promise<void>((resolve) => {
			timer = setTimeout(resolve, TURN_MS);
		});
		await Promise.race([answer, turn]).finally(() => clearTimeout(timer));
	}
	return Promise.all(answers);
}

/**
 * Whether a password or code field in `page`, in any of its frames, holds
 * something an agent did not type. A document that is there and could not be
 * looked at counts as yes.
 */
export async function userSecretIn(page: Page): Promise<boolean> {
	const answers = await askAll(page, { is: 'held' });
	for (const said of answers) {
		if (typeof said === 'string') log(`hold: a page's fields could not be looked at (${said}), so it counts as held`);
	}
	return answers.some((said) => said === true || typeof said === 'string');
}

/** Whether what has the focus in `frame` is a password or code field, or was one. Yes when that cannot be told. */
export async function focusIsSecret(frame: Frame): Promise<boolean> {
	return (await ask(frame, { is: 'secret' })) !== false;
}

/**
 * Whether the cursor in `page` is in a password or code field, or one that
 * was: in the frame that the keys go to. A document that is there and could
 * not be looked at counts as yes.
 */
export async function cursorInSecret(page: Page): Promise<boolean> {
	const answers = await askAll(page, { is: 'cursor' });
	for (const said of answers) {
		if (typeof said === 'string') log(`hold: a page's cursor could not be looked at (${said}), so it counts as in a password field`);
	}
	return answers.some((said) => said === true || typeof said === 'string');
}

/** Before an agent's keys go to what has the focus in `page`. `clear`: all that is in it is selected, to be replaced. */
export async function typingStarts(page: Page, clear = false): Promise<void> {
	await askAll(page, { is: 'typing', clear });
}

/**
 * After them: what the field holds is the agent's own when the keys can have
 * left it so. `texts` is what they can have put in: the text typed, or
 * nothing for keys that only delete or move.
 */
export async function typingDone(page: Page, texts: string[]): Promise<void> {
	await askAll(page, { is: 'typed', texts });
}

/** A password or code came into the page while a tool was at work there. */
export class Held extends Error {
	constructor() {
		super('The user began to fill in a password or code on the page meanwhile.');
	}
}

/**
 * `work`, which waits for what an agent's selector names, given up with
 * Held once a password or code is in the page. It is looked for all the
 * while, and once more when the wait is over, before what was found is used:
 * `drop` gets that when it is not.
 */
export async function unlessHeld<T>(page: Page, work: Promise<T>, drop?: (found: T) => unknown): Promise<T> {
	let over = false;
	const watch = (async () => {
		while (!over) {
			await new Promise((resolve) => setTimeout(resolve, LOOK_MS));
			if (!over && (await userSecretIn(page).catch(() => false))) throw new Held();
		}
	})();
	try {
		await Promise.race([work, watch]);
	} catch (err) {
		// The wait goes on in the page for a while, and nobody uses what it finds.
		if (err instanceof Held) work.then(drop).catch(() => {});
		throw err;
	} finally {
		over = true;
		watch.catch(() => {});
	}
	const found = await work;
	if (await userSecretIn(page)) {
		await Promise.resolve(drop?.(found)).catch(() => {});
		throw new Held();
	}
	return found;
}
