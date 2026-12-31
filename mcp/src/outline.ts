/**
 * A page's outline for browser_read: its accessibility tree, without what a
 * password field holds.
 *
 * The tree has what every form field holds, which is how an agent checks
 * what it typed. The user types passwords and codes into the same page over
 * VNC, and an agent that reads the page meanwhile, to see whether they are
 * done, would get them in its tool result. So where the screen shows dots,
 * or the page marks a field as a password or a one-time code, the tree has a
 * note in place of what the field holds: in the field's own line, and in the
 * name of a table cell or anything else that is named after what is in it.
 *
 * What the field holds never leaves the page. The code that makes the tree
 * runs in a JavaScript world of the driver's own, which the page's scripts
 * do not share, and it reads a field through `value`. For the time of one
 * read, `value` in that world gives the note for such a field. Whether a
 * field is one is decided at the moment it is read, so nothing races with
 * the user's typing, and the page's own scripts keep reading the real thing.
 *
 * A tree is given only when that world made it with the guard on all the
 * while: the same world before and after, which saw a tree being made in
 * between, and no other read that turned the guard on or off meanwhile.
 * Otherwise the read is done again, and refused when that keeps failing.
 */
import type { Locator } from 'patchright';

const NOT_SHOWN = '(filled in, not shown)';
/** The driver's own world, where the tree is made: never the page's. */
const WORLD = { isolatedContext: true };
const TRIES = 3;

const log = (msg: string) => process.stderr.write(`[cobrowser] ${msg}\n`);

type Field = HTMLInputElement | HTMLTextAreaElement;
type Guard = {
	world: string;
	on: boolean;
	note: string;
	seen: number;
	turn: number;
	/** What a field really holds, and an element's styles without it counting as seen: for hold.ts, which looks at fields in this world too. */
	value: (el: Field) => string;
	style: (el: Element) => CSSStyleDeclaration;
};

/**
 * Runs in the page, in the driver's world. With a note: from now on, a field
 * that holds a secret reads as that note there. With null: no longer.
 * Answers which world this is, how often styles were asked for in it while
 * the guard was on, which making a tree always does, and how many calls this
 * world has had, so that a read can tell that no other came between its two;
 * null when this world has no guard to turn off (the page is a new one).
 */
function guard(note: string | null): { world: string; seen: number; turn: number } | null {
	const scope = globalThis as typeof globalThis & { cobrowserOutline?: Guard };
	if (!scope.cobrowserOutline) {
		if (note === null) return null;
		const styleOf = window.getComputedStyle;
		const attribute = Element.prototype.getAttribute;
		const values = new Map<object, (this: Field) => string>();
		const made: Guard = {
			world: `${Date.now()}-${Math.random()}`,
			on: false,
			note,
			seen: 0,
			turn: 0,
			value: (el) => values.get(el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype)!.call(el),
			style: (el) => styleOf.call(window, el)
		};
		const isField = (el: Element) => el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement;
		// Shown as dots on screen, or marked as a password or a one-time code. hold.ts has the same test, for
		// keeping an agent off the page meanwhile: keep the two the same.
		const secret = (el: Element) => {
			const type = (el as HTMLInputElement).type;
			if (el instanceof HTMLInputElement && /^(checkbox|radio|file|hidden|button|submit|reset|image|range|color)$/.test(type)) return false;
			if (type === 'password') return true;
			if (/(^|\s)(current-password|new-password|one-time-code)(\s|$)/i.test(attribute.call(el, 'autocomplete') ?? '')) return true;
			const dots = styleOf.call(window, el).getPropertyValue('-webkit-text-security');
			return dots !== '' && dots !== 'none';
		};
		for (const proto of [HTMLInputElement.prototype, HTMLTextAreaElement.prototype]) {
			const own = Object.getOwnPropertyDescriptor(proto, 'value')!;
			values.set(proto, own.get!);
			Object.defineProperty(proto, 'value', {
				...own,
				get(this: Field) {
					const value: string = own.get!.call(this);
					return made.on && value && secret(this) ? made.note : value;
				}
			});
		}
		// Some pages copy what is typed into the field's attribute, which a name can be made from.
		Element.prototype.getAttribute = function (name: string) {
			const value = attribute.call(this, name);
			return made.on && value && String(name).toLowerCase() === 'value' && isField(this) && secret(this) ? made.note : value;
		};
		window.getComputedStyle = function (...args: Parameters<typeof getComputedStyle>) {
			if (made.on) made.seen++;
			return styleOf.apply(window, args);
		};
		scope.cobrowserOutline = made;
	}
	const g = scope.cobrowserOutline;
	g.on = note !== null;
	if (note !== null) g.note = note;
	return { world: g.world, seen: g.seen, turn: ++g.turn };
}

/** `work`, or an error when it takes longer than `ms`. */
function within<T>(work: Promise<T>, ms: number): Promise<T> {
	let timer: NodeJS.Timeout;
	const late = new Promise<never>((_, reject) => {
		timer = setTimeout(() => reject(new Error(`Timeout ${ms}ms exceeded.`)), ms);
	});
	return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/** The accessibility tree of what `loc` finds, for an agent to read. */
export async function outline(loc: Locator, timeout: number): Promise<string> {
	const until = Date.now() + timeout;
	const left = () => Math.max(1, until - Date.now());
	for (let tries = 1; ; tries++) {
		// The frame the element is in: a selector can step into one by itself.
		const element = await loc.elementHandle({ timeout: left() });
		const frame = await within(element.ownerFrame(), left())
			.catch(() => null) // the page went elsewhere meanwhile
			.finally(() => element.dispose().catch(() => {}));
		const ask = async (note: string | null) => (frame ? within(frame.evaluate(guard, note, WORLD), left()).catch(() => null) : null);
		const before = await ask(NOT_SHOWN);
		let tree: string | null = null;
		let after: Awaited<ReturnType<typeof guard>> = null;
		if (before) {
			try {
				tree = await loc.ariaSnapshot({ timeout: left() });
			} finally {
				after = await ask(null);
			}
		}
		// Whether the guard saw this tree being made. Null when that cannot be told: the world is another by now, or
		// another read's call came between this one's two, so the guard may have been off for a while.
		const guarded = before && after && after.world === before.world && after.turn === before.turn + 1 ? after.seen > before.seen : null;
		if (tree !== null && guarded) return tree;
		if (Date.now() >= until) throw new Error(`Timeout ${timeout}ms exceeded.`);
		if (tries < TRIES) continue;
		if (tree !== null && guarded === false) {
			log('outline: the tree was not made where the guard for password fields is, so it is not given. Has patchright changed?');
			throw new Error(
				'The outline is not given: this server could not make sure that it leaves out what password fields hold. Read the page as text or take a screenshot, and tell the user that the outline does not work.'
			);
		}
		throw new Error('The page kept changing while it was read. Read it again.');
	}
}
