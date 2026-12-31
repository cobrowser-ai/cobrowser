/**
 * Frames inside a page (embedded forms, editors, players), which a page's
 * own text and outline leave out. Each gets a number that stays with it as
 * long as it exists, and `frame=3 >> …` as a selector looks inside it. A
 * number is never given twice, so an old one fails instead of reaching
 * another frame.
 */
import type { Frame, Locator, Page } from 'patchright';

import { assertPublic } from './public-only.ts';

const MAX_FRAMES = 20;
const numbers = new WeakMap<Frame, number>();
let last = 0;

const numberOf = (frame: Frame) => {
	const n = numbers.get(frame) ?? ++last;
	numbers.set(frame, n);
	return n;
};

/** The first element that `selector` finds, in the page or in the frame it names. */
export function locate(page: Page, selector: string): Locator {
	const inFrame = /^\s*frame=(\d+)\s*(?:>>\s*([\s\S]+))?$/.exec(selector);
	if (!inFrame) return page.locator(selector).first();
	const frame = page.frames().find((f) => numbers.get(f) === Number(inFrame[1]));
	if (!frame) throw new Error(`There is no frame ${inFrame[1]} on the page any more: read the page again for the frames it has now.`);
	return frame.locator(inFrame[2] ?? 'body').first();
}

/** The element in the page itself that holds the frame `selector` names, however deep; null when it names none. */
export async function outerFrame(page: Page, selector: string) {
	const n = /^\s*frame=(\d+)/.exec(selector)?.[1];
	let frame = n ? page.frames().find((f) => numbers.get(f) === Number(n)) : undefined;
	if (!frame) return null;
	while (frame.parentFrame() && frame.parentFrame() !== page.mainFrame()) frame = frame.parentFrame()!;
	return frame.frameElement();
}

/** What the visible frames of the page hold, those with nothing in them left out. */
export async function readFrames(page: Page, read: (body: Locator) => Promise<string>) {
	const frames = page.frames().filter((f) => f !== page.mainFrame()).slice(0, MAX_FRAMES);
	const all = await Promise.all(
		frames.map(async (frame) => {
			const name = `frame=${numberOf(frame)}`;
			try {
				const url = frame.url();
				if (/^https?:/i.test(url)) await assertPublic(url);
				const holder = await frame.frameElement();
				const box = await holder.boundingBox();
				if (!box || box.width < 20 || box.height < 10 || !(await holder.isVisible())) return null;
				const body = (await read(frame.locator('body').first())).trim();
				if (!body) return null;
				return { name, text: `--- ${name} (${/^https?:/i.test(url) ? new URL(url).hostname : 'no address of its own'}) ---\n${body}` };
			} catch {
				return null; // gone meanwhile, still loading, or not to be read
			}
		})
	);
	return all.filter((f) => f !== null);
}
