import type { Page } from 'patchright';

import { assertPublic } from './public-only.ts';

const log = (msg: string) => process.stderr.write(`[cobrowser] ${msg}\n`);

const guarded = new WeakSet<Page>();

/**
 * Holds each page load of a tab (clicked links, forms, frames, every hop of
 * a redirect) until its address is checked, so a refusal comes back as a
 * clear error before any request goes out.
 *
 * This is the early check, not the wall. The wall is the container's egress
 * proxy (nas/egress-proxy.mjs): every request Chrome makes, from any tab,
 * frame, worker or WebSocket, goes through it, and it connects only to the
 * public address it checked.
 */
export async function guardNavigations(page: Page) {
	if (guarded.has(page)) return;
	guarded.add(page);
	const cdp = await page.context().newCDPSession(page);
	cdp.on('Fetch.requestPaused', async (e) => {
		try {
			await assertPublic(e.request.url);
			await cdp.send('Fetch.continueRequest', { requestId: e.requestId });
		} catch (err) {
			log(`blocked ${e.request.url}: ${err instanceof Error ? err.message : err}`);
			await cdp
				.send('Fetch.failRequest', { requestId: e.requestId, errorReason: 'BlockedByClient' })
				.catch(() => {});
		}
	});
	await cdp.send('Fetch.enable', {
		patterns: [{ urlPattern: '*', resourceType: 'Document', requestStage: 'Request' }]
	});
}
