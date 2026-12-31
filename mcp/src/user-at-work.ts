/**
 * The user's hands come before an agent's.
 *
 * The user and the agents share one browser: one screen, one tab in front,
 * and in it one cursor that the keys go to. An agent's click moves that
 * cursor, and its tools put its own tab in front. Done while the user types,
 * that sends the rest of what they type somewhere else: a password into a
 * plain field, where an agent reads it. hold.ts keeps agents off a page once
 * a password or code is in one of its fields; this keeps the user's typing
 * where the user put it.
 *
 * So agents wait for the user. Every key and click of the user's comes
 * through this server on its way to the browser (viewer-input.ts), and is
 * noted here before it goes on. From then on, and for a few seconds after
 * the last one, nothing of an agent's is clicked, typed, scrolled or opened,
 * and no tab is put in front of the user's. A tool that is at work when the
 * user begins is cut short at its next click or key. And where the user left
 * the cursor in a password or code field, agents wait longer: that is where
 * someone goes to look up the password (tools.ts looks at the cursor).
 *
 * What it cannot do: tell that the user is about to type. Someone whose very
 * first key is a password, typed without a look at where the cursor is, can
 * still have it land where an agent's click put it a moment before.
 */
import type { Page } from 'patchright';

/** How long after the user's last key or click agents still wait, in ms. */
export const QUIET_MS = 5_000;
/** How long a cursor that the user left in a password or code field keeps agents waiting, in ms. */
export const PARKED_MS = 3 * 60_000;

// On a clock that does not jump when the time of day is set.
/** When the user last typed or clicked. */
let userAt = -Infinity;
/** When an agent last did something that can move the cursor or change the tab in front. */
let agentAt = -Infinity;
/** When the user's page last put an agent's tab in front. */
let shownAt = -Infinity;
/** When the tool that runs now began, and whether the user was at work then: such a run only looks. */
let runAt = Infinity;
let runLooks = false;

/** A key or click of the user's is on its way to the browser. */
export function userDid() {
	userAt = performance.now();
}

/** Whether the user typed or clicked in the last few seconds. */
export function userAtWork(): boolean {
	return performance.now() - userAt < QUIET_MS;
}

/**
 * Whether the cursor is where the user left it: no agent has done anything
 * since the user's last key or click, which is not too long ago.
 */
export function userWasLast(): boolean {
	return userAt > agentAt && performance.now() - userAt < PARKED_MS;
}

/** A tool begins. `looks`: the user is at work, so nothing in this run may act. */
export function runBegins(looks: boolean) {
	runAt = performance.now();
	runLooks = looks;
}

/** Whether the tool that runs may click, type, scroll or go elsewhere now: not once the user has begun. */
export function agentMayAct(): boolean {
	return !runLooks && userAt < runAt && !userAtWork();
}

/** An agent did something that can move the cursor or change the tab in front. */
export function agentDid() {
	agentAt = performance.now();
}

/**
 * An agent's tab came in front by a click on the user's page: the cursor is now
 * where that agent left it. Apart from agentDid, since it is no reason for
 * agents to stop waiting for a user whose cursor is in a password field there.
 */
export function tabShown() {
	shownAt = performance.now();
}

/** How long ago the cursor last went where the user may not expect it, by either of those, in ms, or null when it never did. For a paste of the user's (nas/paste.js). */
export function agentAgo(): number | null {
	const at = Math.max(agentAt, shownAt);
	return at === -Infinity ? null : Math.round(performance.now() - at);
}

/** The user began to type or click while a tool was at work. */
export class UserAtWork extends Error {
	constructor() {
		super('The user began to type or click in the browser meanwhile.');
	}
}

/** Before each click, key, turn of the wheel or change of page of an agent's: fails with UserAtWork once the user has begun. */
export function agentActs() {
	if (!agentMayAct()) throw new UserAtWork();
	agentDid();
}

const guarded = new WeakSet<Page>();

/**
 * Puts agentActs before everything the tools send to `page` with its mouse
 * and keyboard. Here and not at each call, so that no tool, and none written
 * later, can leave it out.
 *
 * Letting go is never held back: a button or key that is down comes up
 * again, also when the user began in between.
 */
export function guardInput(page: Page) {
	if (guarded.has(page)) return;
	guarded.add(page);
	const guard = (device: object, names: string[]) => {
		const its = device as Record<string, unknown>;
		for (const name of names) {
			const real = its[name];
			if (typeof real !== 'function') continue;
			its[name] = async (...args: unknown[]) => {
				agentActs();
				return real.apply(device, args);
			};
		}
	};
	guard(page.mouse, ['move', 'down', 'click', 'dblclick', 'wheel']);
	guard(page.keyboard, ['down', 'press', 'type', 'insertText']);
}
