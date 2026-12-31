/**
 * What has the focus: selecting what is already in a field, so that typing
 * replaces it and Backspace deletes it, and saying where the focus is.
 */
import type { ElementHandle, Page } from 'patchright';

import { focusIsSecret } from './hold.ts';

/**
 * Runs in the page: the element with the focus, from the document or shadow
 * root of `el` down, through shadow roots and frames of the same site. From
 * its document when the page has taken `el` out meanwhile.
 */
function deepFocus(el: Element | null): Element | null {
	let at = ((el?.isConnected ? el.getRootNode() : (el?.ownerDocument ?? document)) as Document | ShadowRoot).activeElement;
	for (;;) {
		let inner: Element | null | undefined = at?.shadowRoot?.activeElement;
		if (!inner && at?.tagName === 'IFRAME') inner = (at as HTMLIFrameElement).contentDocument?.activeElement;
		if (!inner) return at;
		at = inner;
	}
}

/**
 * Selects `piece` in the field that has the focus after a click on `field`,
 * or all of the field when it is null. A form field or a rich text editor;
 * the focus may be on something inside the element that was clicked. A piece
 * is not looked for in a password or code field: that is refused.
 */
export async function selectInField(page: Page, field: ElementHandle<SVGElement | HTMLElement>, piece: string | null) {
	const focus = await field.evaluateHandle(deepFocus);
	// A password or code field, or one that was (hold.ts). browser_read does not give what such a field holds,
	// and whether a piece is in it would give it away, a guess at a time. So it is not looked at, whatever it
	// holds.
	const frame = piece === null ? null : await focus.asElement()?.ownerFrame();
	const secret = piece !== null && (!frame || (await focusIsSecret(frame)));
	const problem = await focus.evaluate((at, { piece, secret }) => {
		const input = at && /^(INPUT|TEXTAREA)$/.test(at.tagName) ? (at as HTMLInputElement) : null;
		const doc = at?.ownerDocument;
		if (!at || !doc || !(input || (at as HTMLElement).isContentEditable || doc.designMode === 'on')) {
			return 'the click did not put the cursor in a field with text';
		}
		if (input?.readOnly) return 'the field is read-only';
		if (piece === null) return null; // Ctrl+A does the rest

		if (secret) return 'replace does not work in a password or code field, where it would tell what the field holds: use clear instead';

		// Where the piece is, if it is there exactly once.
		const find = (all: string, piece: string) => {
			const start = all.indexOf(piece);
			if (start < 0) return 'the field does not hold that text';
			if (all.indexOf(piece, start + 1) >= 0) return 'that text is in the field more than once: give more of the text around it';
			return start;
		};
		if (input) {
			const start = find(input.value, piece);
			if (typeof start === 'string') return start;
			try {
				input.setSelectionRange(start, start + piece.length);
			} catch {
				return 'this kind of field cannot have a part of it selected: use clear instead';
			}
			return null;
		}
		const walker = doc.createTreeWalker(at, NodeFilter.SHOW_TEXT);
		const nodes: Text[] = [];
		while (walker.nextNode()) nodes.push(walker.currentNode as Text);
		// Editors keep some spaces as non-breaking ones; the agent reads them as spaces.
		const plain = (t: string) => t.replace(/\u00a0/g, ' ');
		const start = find(plain(nodes.map((n) => n.data).join('')), plain(piece));
		if (typeof start === 'string') {
			return piece.includes('\n') ? `${start} (in this editor, take one paragraph at a time)` : start;
		}
		const range = doc.createRange();
		let from = 0;
		for (const node of nodes) {
			const to = from + node.length;
			if (start >= from && start < to) range.setStart(node, start - from);
			if (start + piece.length > from && start + piece.length <= to) range.setEnd(node, start + piece.length - from);
			from = to;
		}
		const selection = doc.getSelection();
		selection?.removeAllRanges();
		selection?.addRange(range);
		range.startContainer.parentElement?.scrollIntoView({ block: 'nearest' });
		return null;
	}, { piece, secret });
	if (problem) throw new Error(`Nothing was changed: ${problem}.`);
	if (piece !== null) return;
	await page.keyboard.press('Control+a');
	await page.waitForTimeout(150);
	// Some editors take only the paragraph for it: select the rest too.
	await focus.evaluate((at) => {
		if (!at || /^(INPUT|TEXTAREA)$/.test(at.tagName)) return;
		const selection = at.ownerDocument.getSelection();
		const size = (t: string) => t.replace(/\s+/g, '').length;
		if (selection && size(selection.toString()) < size((at as HTMLElement).innerText)) selection.selectAllChildren(at);
	});
}

/** What has the focus, in a few words: its kind and its label, never what is typed in it. */
export async function describeFocus(page: Page): Promise<string> {
	const focus = await page.evaluateHandle(deepFocus, null);
	return focus.evaluate((at) => {
		if (!at || at === at.ownerDocument.body) return 'nothing in particular';
		// A list that is walked with the arrow keys often leaves the focus in its field.
		const active = at.getAttribute('aria-activedescendant');
		const option = active ? at.ownerDocument.getElementById(active) : null;
		const name = (e: Element) => {
			const field = /^(INPUT|TEXTAREA|SELECT)$/.test(e.tagName) || (e as HTMLElement).isContentEditable;
			const label =
				e.getAttribute('aria-label') ||
				(field
					? (e as HTMLInputElement).labels?.[0]?.innerText || e.getAttribute('placeholder') || e.getAttribute('name')
					: (e as HTMLElement).innerText || e.getAttribute('title')) ||
				'';
			const words = label.replace(/\s+/g, ' ').trim();
			const kind = e.getAttribute('role') || (e.tagName === 'A' ? 'link' : e.tagName.toLowerCase());
			return words ? `${kind} "${words.slice(0, 80)}"` : kind;
		};
		return option ? `${name(option)}, in ${name(at)}` : name(at);
	});
}
