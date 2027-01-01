/**
 * How to bring an element on the screen with the wheel, as a person does: how
 * far to turn it, and where the mouse has to be, since a wheel scrolls what is
 * under the mouse. Calculations in the page only; tools.ts turns the wheel.
 */
export type Turn = {
	/** In pixels, positive is down. */
	dy: number;
	/** The height of what scrolls, as far as it is on the screen. */
	height: number;
	/** Where to put the mouse first, when it is not over what has to scroll. */
	to: { x: number; y: number } | null;
};

/**
 * Runs in the page. What to scroll next for `node` to be in view, from the
 * page inwards to the list it may be in; null when it is in view, or the wheel
 * does not bring it there. `centre`: also when it is in view, but near an edge.
 */
export function nextTurn(node: Node, { x, y, centre, share }: { x: number; y: number; centre: boolean; share: number }): Turn | null {
	const el = node as Element;
	const page = document.scrollingElement ?? document.documentElement;
	const parent = (e: Element): Element | null => {
		if (e.parentElement) return e.parentElement;
		const root = e.getRootNode();
		return root instanceof ShadowRoot ? root.host : null;
	};
	const scrolls = (e: Element) => {
		if (e === page || e === document.documentElement) return false; // the page itself: added at the end
		// The body's own setting is the page's, unless the page has one too.
		if (e === document.body && getComputedStyle(document.documentElement).overflowY === 'visible') return false;
		return e.scrollHeight > e.clientHeight + 1 && /^(auto|scroll|overlay)$/.test(getComputedStyle(e).overflowY);
	};
	const room = (e: Element, dy: number) => (dy > 0 ? e.scrollHeight - e.clientHeight - e.scrollTop : e.scrollTop);

	// What it is in, the innermost last.
	const around: Element[] = [];
	let fixed = false;
	for (let e: Element | null = el; e; e = parent(e)) {
		if (e !== el && scrolls(e)) around.unshift(e);
		if (getComputedStyle(e).position === 'fixed') {
			fixed = true; // the page scrolls under it
			break;
		}
	}
	if (!fixed) around.unshift(page);

	let [left, top, right, bottom] = [0, 0, innerWidth, innerHeight];
	for (const [i, box] of around.entries()) {
		if (box !== page) {
			const r = box.getBoundingClientRect();
			[left, top, right, bottom] = [Math.max(left, r.left), Math.max(top, r.top), Math.min(right, r.right), Math.min(bottom, r.bottom)];
		}
		const height = bottom - top;
		if (height < 20 || right - left < 20) return null;
		const inner = around[i + 1];
		const r = (inner ?? el).getBoundingClientRect();
		const seen = Math.min(bottom, r.bottom) - Math.max(top, r.top);
		// Of a list it is enough to see a good part.
		const inView = inner ? seen >= Math.min(r.height, height) * 0.6 : seen >= Math.min(r.height, height) - 1;
		const middle = (r.top + r.bottom) / 2;
		if (inView && !(centre && !inner && (middle < top + height * 0.25 || middle > top + height * 0.75))) continue;
		let dy = middle - (top + height * share);
		dy = Math.sign(dy) * Math.min(Math.abs(dy), room(box, dy));
		if (Math.abs(dy) < 2) continue;

		/** Whether a wheel turned at this point scrolls `box`. */
		const over = (px: number, py: number) => {
			if (px < left || px >= right || py < top || py >= bottom) return false;
			let hit = document.elementFromPoint(px, py);
			while (hit?.shadowRoot) {
				const deeper = hit.shadowRoot.elementFromPoint(px, py);
				if (!deeper || deeper === hit) break;
				hit = deeper;
			}
			if (!hit || /^I?FRAME$/.test(hit.tagName)) return false;
			for (let e: Element | null = hit; e; e = parent(e)) {
				if (e === box) return true;
				if (scrolls(e) && room(e, dy) > 1) return false;
			}
			return box === page;
		};
		if (over(x, y)) return { dy, height, to: null };
		for (let n = 0; n < 20; n++) {
			const to = { x: Math.round(left + (right - left) * (0.2 + Math.random() * 0.6)), y: Math.round(top + height * (0.2 + Math.random() * 0.6)) };
			if (over(to.x, to.y)) return { dy, height, to };
		}
		return null;
	}
	return null;
}
