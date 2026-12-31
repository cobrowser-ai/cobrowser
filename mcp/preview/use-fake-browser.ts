/** Loaded before the server in the preview: its `patchright` and tabs.ts are the fake ones, so no Chrome is ever driven. GitHub's registry is made up too, with a newer image on it. */
import { registerHooks } from 'node:module';

const fake = new URL('./fake-browser.ts', import.meta.url).href;

registerHooks({
	resolve: (specifier, context, next) =>
		specifier === 'patchright' || specifier === './tabs.ts' ? { url: fake, shortCircuit: true } : next(specifier, context)
});

const REGISTRY: [end: string, answer: unknown][] = [
	['/manifests/latest', { config: { digest: 'sha256:0' } }],
	[
		'/blobs/sha256:0',
		{
			config: {
				Labels: {
					'cobrowser.built': '2026-12-24T15:30:00Z',
					'cobrowser.changes': [
						'000000000004 feat: show when there is a newer version',
						'000000000003',
						'000000000002 fix(page): an agent called <b>bold</b> is shown as text',
						'000000000001 feat: this one you have'
					].join('\n')
				}
			}
		}
	]
];
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
	const url = new URL(input instanceof Request ? input.url : input);
	if (url.hostname !== 'ghcr.io') return realFetch(input, init);
	return Response.json(REGISTRY.find(([end]) => url.pathname.endsWith(end))?.[1] ?? { token: 'none' });
};
