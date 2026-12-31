/**
 * What sits over a page: cookie banners, consent walls and other popups.
 *
 * The agent reads a page's text, which comes through a popup as if it were
 * not there, while the user watching over VNC sees the popup and little
 * else. So every tool result says when one is showing, and which buttons it
 * has; a cookie banner with a button that refuses is closed with that.
 * Nothing refuses to work while one shows: a popup that will not close must
 * not stop the agent.
 *
 * Found by asking the page what is on top at a grid of points, as a person
 * sees it, rather than by a list of consent tools: what is hit and sits in a
 * fixed layer is over the page. Consent tools that draw in a frame of their
 * own (Sourcepoint, some TCF ones) are read in that frame.
 */
import type { Page } from 'patchright';

export type OverlayButton = { label: string; x: number; y: number; link: boolean };
export type Overlay = { cookie: boolean; buttons: OverlayButton[] };

type Scan = {
	cookie: boolean;
	buttons: OverlayButton[];
	/** Frames inside the popup, as rectangles of this frame's viewport. */
	frames: { x: number; y: number; w: number; h: number }[];
} | null;

/**
 * Runs in a frame. whole: the frame is itself the popup (a consent tool's
 * frame), so all of it is read. Self-contained: it is sent to the page.
 */
function scan(whole: boolean): Scan {
	const vw = innerWidth;
	const vh = innerHeight;
	const COOKIE =
		/cookie|consent|toestemming|gdpr|avg\b|datenschutz|privacy|personal data|persoonsgegevens|partners|tracking|einwilligung|consentement|données/i;
	const BUTTONS = 'button, [role=button], a[href], input[type=button], input[type=submit]';
	const parent = (el: Element): Element | null => {
		if (el.parentElement) return el.parentElement;
		const root = el.getRootNode();
		return root instanceof ShadowRoot ? root.host : null;
	};
	const within = (a: Element, b: Element) => {
		for (let e: Element | null = a; e; e = parent(e)) if (e === b) return true;
		return false;
	};
	const deepHit = (x: number, y: number) => {
		let el = document.elementFromPoint(x, y);
		while (el?.shadowRoot) {
			const inner = el.shadowRoot.elementFromPoint(x, y);
			if (!inner || inner === el) break;
			el = inner;
		}
		return el;
	};
	const shown = (el: Element) => {
		const r = el.getBoundingClientRect();
		if (r.width < 2 || r.height < 2 || r.bottom <= 0 || r.right <= 0 || r.top >= vh || r.left >= vw) return false;
		const s = getComputedStyle(el);
		return s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) > 0.05;
	};
	const covers = (el: Element) => {
		const r = el.getBoundingClientRect();
		const w = Math.max(0, Math.min(r.right, vw) - Math.max(r.left, 0));
		const h = Math.max(0, Math.min(r.bottom, vh) - Math.max(r.top, 0));
		return (w * h) / (vw * vh);
	};
	const floating = (el: Element) => /^(fixed|sticky)$/.test(getComputedStyle(el).position);
	/**
	 * The outermost fixed layer an element is in. Not the body or the root:
	 * a page fixes those to stop scrolling under a popup.
	 */
	const layerOf = (el: Element) => {
		let top: Element | null = null;
		for (let e: Element | null = el; e; e = parent(e)) {
			if (e !== document.body && e !== document.documentElement && floating(e)) top = e;
		}
		return top;
	};

	const layers: Element[] = [];
	const addLayer = (el: Element | null) => {
		if (!el || layers.some((l) => within(el, l))) return;
		for (let i = layers.length - 1; i >= 0; i--) if (within(layers[i], el)) layers.splice(i, 1);
		layers.push(el);
	};
	if (whole) {
		if (document.body) layers.push(document.body);
	} else {
		for (let i = 0; i < 7; i++) {
			for (let j = 0; j < 7; j++) {
				const hit = deepHit(((i + 0.5) / 7) * vw, ((j + 0.5) / 7) * vh);
				if (hit) addLayer(layerOf(hit));
			}
		}
		// Small banners in a corner the grid can miss.
		for (const el of document.querySelectorAll(
			'[role=dialog], [role=alertdialog], [aria-modal=true], dialog[open], [id*=cookie i], [class*=cookie i], [id*=consent i], [class*=consent i]'
		)) {
			if (shown(el)) addLayer(layerOf(el));
		}
	}

	type Info = { el: Element; area: number; text: string; buttons: OverlayButton[]; frames: NonNullable<Scan>['frames']; dialog: boolean; nav: boolean };
	const infos: Info[] = [];
	for (const el of layers) {
		if (!shown(el) && !whole) continue;
		const buttons: OverlayButton[] = [];
		const frames: Info['frames'] = [];
		let text = (el as HTMLElement).innerText ?? '';
		let dialog = /^(dialog|alertdialog)$/.test(el.getAttribute('role') ?? '') || el.tagName === 'DIALOG';
		let seen = 0;
		const visit = (e: Element) => {
			if (++seen > 4000) return;
			if (e.matches(BUTTONS) && shown(e) && buttons.length < 16) {
				const label = ((e as HTMLElement).innerText || (e as HTMLInputElement).value || e.getAttribute('aria-label') || e.getAttribute('title') || '')
					.replace(/\s+/g, ' ')
					.replace(/"/g, "'")
					.trim()
					.slice(0, 60);
				const r = e.getBoundingClientRect();
				const cx = r.left + r.width / 2;
				const cy = r.top + r.height / 2;
				// Only what a click there reaches: not scrolled out of a box, not under its footer.
				const hit = cx >= 0 && cy >= 0 && cx < vw && cy < vh ? deepHit(cx, cy) : null;
				if (label && hit && (within(hit, e) || within(e, hit))) {
					// A click goes somewhere in the middle part, not to the centre each time, if it reaches the button there.
					let x = Math.round(r.left + r.width * (0.3 + Math.random() * 0.4));
					let y = Math.round(r.top + r.height * (0.3 + Math.random() * 0.4));
					const there = deepHit(x, y);
					if (!there || !(within(there, e) || within(e, there))) [x, y] = [Math.round(cx), Math.round(cy)];
					buttons.push({
						label,
						x,
						y,
						link: e.tagName === 'A'
					});
				}
			}
			if (e.tagName === 'IFRAME' && shown(e)) {
				const r = e.getBoundingClientRect();
				frames.push({ x: r.left, y: r.top, w: r.width, h: r.height });
			}
			if (/^(dialog|alertdialog)$/.test(e.getAttribute('role') ?? '') || e.getAttribute('aria-modal') === 'true') dialog = true;
			if (e.shadowRoot) {
				for (const c of e.shadowRoot.children) {
					text += ' ' + ((c as HTMLElement).innerText ?? '');
					visit(c);
				}
			}
			for (const c of e.children) visit(c);
		};
		visit(el);
		const role = el.getAttribute('role') ?? '';
		infos.push({
			el,
			area: whole ? 1 : covers(el),
			text,
			buttons,
			frames,
			dialog,
			nav: /^(HEADER|NAV)$/.test(el.tagName) || /^(banner|navigation)$/.test(role)
		});
	}

	const isCookie = (i: Info) => COOKIE.test(i.text) && (i.buttons.length > 0 || i.frames.length > 0);
	const qualifies = (i: Info) =>
		isCookie(i) ||
		(!i.nav &&
			(i.dialog || i.frames.some((f) => f.w * f.h > vw * vh * 0.2) || (i.area >= 0.3 && i.text.length < 3000)));
	const over = infos.filter(qualifies);
	if (!over.length) return null;
	// A backdrop has nothing to click: the box on it is a layer of its own.
	if (over.every((i) => !i.buttons.length && !i.frames.length)) {
		over.push(...infos.filter((i) => !over.includes(i) && !i.nav && i.area >= 0.02 && i.buttons.length));
	}
	return {
		cookie: over.some(isCookie) || (whole && COOKIE.test(over[0]?.text ?? '')),
		buttons: over.flatMap((i) => i.buttons).slice(0, 16),
		frames: over.flatMap((i) => i.frames)
	};
}

/** What is over the page now, or null. */
export async function findOverlay(page: Page): Promise<Overlay | null> {
	const main = page.mainFrame();
	const top = await main.evaluate(scan, false).catch(() => null);
	if (!top) return null;
	let cookie = top.cookie;
	const buttons = [...top.buttons];
	if (top.frames.length) {
		for (const f of page.frames()) {
			if (f.parentFrame() !== main) continue;
			const box = await f
				.frameElement()
				.then((e) => e.boundingBox())
				.catch(() => null);
			if (!box) continue;
			const cx = box.x + box.width / 2;
			const cy = box.y + box.height / 2;
			if (!top.frames.some((r) => cx >= r.x - 2 && cx <= r.x + r.w + 2 && cy >= r.y - 2 && cy <= r.y + r.h + 2)) continue;
			const inner = await f.evaluate(scan, true).catch(() => null);
			if (!inner) continue;
			cookie ||= inner.cookie;
			for (const b of inner.buttons) buttons.push({ ...b, x: Math.round(b.x + box.x), y: Math.round(b.y + box.y) });
		}
	}
	// Buttons first: links in a banner are mostly its policies and partners.
	const useful = buttons.filter((b) => /[\p{L}\p{N}]{2}/u.test(b.label));
	return { cookie, buttons: [...useful.filter((b) => !b.link), ...useful.filter((b) => b.link)].slice(0, 12) };
}

/** Buttons that refuse cookies, or let in only the ones a site needs. */
const REFUSE =
	/^(reject|decline|deny|refuse|disagree|weiger|niet akkoord|ablehnen|tout refuser|refuser|rechazar|rifiuta)|reject all|decline all|(only|strictly) (the )?(necessary|essential|required)|(necessary|essential|required) (cookies )?only|use necessary|alleen (noodzakelijke|functionele|essenti[eë]le)|nur (notwendige|essenzielle|erforderliche)|alle ablehnen|without accepting|zonder (te )?accepteren|ohne (einwilligung|zustimmung)|continue without|doorgaan zonder|continuer sans/i;

/**
 * Words of a button that costs something: "Reject all and subscribe" on a
 * pay-or-accept wall refuses cookies by starting a subscription.
 */
const COSTS =
	/subscri|abonne|\babo\b|\bpay|betaal|betalen|bezahl|zahlen|kaufen|\bbuy|koop|kopen|payer|pagar|pagare|premium|ad.?(free|lite)|reclamevrij|werbefrei|\bpur\b|\bplus\b|[€$£]|\d+[.,]\d\d/i;

/** The button that refuses, preferring a real button to a link. Never one that costs. */
export function refuseButton(o: Overlay): OverlayButton | null {
	const fits = o.buttons.filter((b) => b.label.length <= 50 && REFUSE.test(b.label) && !COSTS.test(b.label));
	return fits.find((b) => !b.link) ?? fits[0] ?? null;
}

/** For a tool result: what is over the page and how to get it out of the way. */
export function describeOverlay(o: Overlay): string {
	const kind = o.cookie ? 'A cookie banner' : 'A popup';
	const list = o.buttons.map((b) => `"${b.label}" at (${b.x}, ${b.y})`).join(', ');
	const how = list
		? ` Close it so they can follow along: its buttons (the page's words) are ${list}; browser_click_at takes those points.`
		: ' It has no button to close it with.';
	const consent = o.cookie
		? ' Refuse cookies where it lets you (often under its settings); where only accepting lets you on, accept, and say so to the user.'
		: '';
	return `${kind} is over the page, so the user watching sees it rather than the page.${how}${consent} If it will not go away, carry on and mention it.`;
}
