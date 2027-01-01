/**
 * Made-up agents for the preview. They are real MCP clients of the server, so
 * everything the page shows about them comes about as it does for a real one.
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

type Step = [tool: string, args?: Record<string, unknown>];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const WORK: Step[] = [
	['browser_scroll', { screens: 2, why: 'Seeing what else is on the page' }],
	['browser_read'],
	['browser_type', { target: 'input[name="q"]', text: 'a second-hand desk lamp', submit: true, why: 'Searching for lamps that are for sale' }],
	['browser_click', { target: 'role=link[name="Desk lamp, as good as new"]', why: 'Checking the price and the condition' }],
	['browser_screenshot']
];

/** What the one that writes notes was asked to keep: two for a first look, the second long and awkward. */
const NOTES: Step[] = [
	['site_note_add', { domain: 'marktplaats.nl', note: 'For second-hand items, open https://www.marktplaats.nl/q/<search term>/#f:31,32 instead of setting the filter by hand.' }],
	['site_note_add', { note: `<b>Bold</b> or not, this note goes on: ${'the filter for shops is under More filters, and it comes back after each search. '.repeat(11)}` }]
];

/** What the one that needs the user asks for, and what it does after. */
const HELP: Step[] = [
	['ask_user', { what: 'Complete the human check' }],
	['browser_read'],
	['ask_user', { what: 'Sign in to your account, <b>also</b> with the code from your phone' }],
	['browser_read']
];

/** Why they open their site. */
const WHY = 'Starting where the answer should be';

/** What the one that returns is asked to do after its first task, a while after each. */
const MORE = ['Look up the opening hours', 'Find a train there on Saturday'];

/** What each button on the placeholder starts. */
export const KINDS = {
	finishes: { name: 'claude-code', title: 'Find a second-hand desk lamp', site: 'https://www.marktplaats.nl/' },
	returns: { name: 'claude-code', title: 'Compare prices of desk lamps', site: 'https://www.ikea.com/' },
	quiet: { name: 'Claude Desktop', title: '', site: 'https://nl.wikipedia.org/' },
	busy: { name: 'telecoder', title: 'Go through the open issues', site: 'https://github.com/', accounts: 'GitHub, for the issues in your private projects' },
	notes: { name: 'claude-code', title: 'Keep a search trick for later', site: 'https://www.marktplaats.nl/' },
	helped: { name: 'claude-code', title: 'Check the delivery of my order', site: 'https://www.ikea.com/' },
	silent: { name: 'claude-code', title: '', site: '' },
	odd: { name: '<b>An agent</b> with a very long name that goes on and on', title: '<i>A title</i> that is much longer than was asked for, so that it has to be cut off somewhere', site: 'https://www.gemeentemuseum-voorbeeld-met-een-lange-naam.example.com/' }
};
export type Kind = keyof typeof KINDS;

export class FakeAgents {
	private readonly clients = new Set<Client>();
	private readonly mcp: URL;
	private readonly token: string;
	private readonly hasAccess: (id: string) => Promise<boolean>;

	constructor(mcp: URL, token: string, hasAccess: (id: string) => Promise<boolean>) {
		this.mcp = mcp;
		this.token = token;
		this.hasAccess = hasAccess;
	}

	async start(kind: Kind) {
		const { name, title, site, accounts } = { accounts: undefined, ...KINDS[kind] };
		const client = new Client({ name, version: '1.0' });
		const transport = new StreamableHTTPClientTransport(this.mcp, {
			requestInit: { headers: { authorization: `Bearer ${this.token}` } }
		});
		await client.connect(transport);
		this.clients.add(client);
		const id = (transport.sessionId ?? '').slice(0, 8);
		if (site) void this.live(client, id, kind, title, site, accounts).catch(() => this.clients.delete(client));
	}

	/** Ends every session, as agents do that quit. */
	async stopAll() {
		const all = [...this.clients];
		this.clients.clear();
		await Promise.all(
			all.map(async (c) => {
				await (c.transport as StreamableHTTPClientTransport).terminateSession().catch(() => {});
				await c.close().catch(() => {});
			})
		);
	}

	private async live(client: Client, id: string, kind: Kind, title: string, site: string, accounts?: string) {
		// A site that does not exist would be refused, so the odd one opens another than it asks for.
		const real = kind === 'odd' ? 'https://example.com/' : site;
		const call = async ([name, args]: Step) => !(await client.callTool({ name, arguments: args ?? {} }, undefined, { timeout: 60_000, resetTimeoutOnProgress: true, onprogress: () => {} })).isError;

		await call(['browser_open', { url: site, why: WHY }]); // refused: this is how it asks
		// The quiet one does not wait, so the page shows that case too.
		if (kind !== 'quiet') {
			await client.callTool({ name: 'wait_for_access', arguments: { title, accounts } }, undefined, {
				timeout: 60_000,
				resetTimeoutOnProgress: true,
				onprogress: () => {}
			});
		}
		const more = [...MORE];
		while (this.clients.has(client)) {
			while (!(await this.hasAccess(id))) {
				await sleep(1_000);
				if (!this.clients.has(client)) return;
			}
			let going = await call(['browser_open', { url: real, why: WHY }]);
			if (kind === 'quiet') {
				while (this.clients.has(client) && (await this.hasAccess(id))) await sleep(1_000);
				continue;
			}
			do {
				for (const step of kind === 'notes' ? NOTES : kind === 'helped' ? HELP : WORK) {
					if (!going || !this.clients.has(client)) break;
					await sleep(1_500);
					going = await call(step);
				}
			} while (going && kind === 'busy' && this.clients.has(client));
			if (going) await call(['access_done']);
			if (kind === 'returns' && going && more.length) {
				await sleep(3_000);
				await call(['browser_open', { url: site, why: WHY }]);
				await client.callTool({ name: 'wait_for_access', arguments: { title: more.shift() } }, undefined, {
					timeout: 60_000,
					resetTimeoutOnProgress: true,
					onprogress: () => {}
				});
			}
		}
	}
}
