/**
 * The preview of the user's page: the real server (src/) with a fake browser
 * and fake agents, to work on the page without Chrome, VNC or a real agent.
 * Never part of the image: the Dockerfile copies src/ only.
 *
 *   npm run preview        http://localhost:3009
 *
 * PAGE_PASSWORD comes from preview/.env. The agents' token is made at each
 * start and /mcp is not passed on, so no agent from outside can connect. The
 * update button works on a made-up TrueNAS (fake-truenas.ts), through the real
 * updater: the server then comes back as the newer version, until you restart
 * this. A change in src/ or preview/novnc/ restarts the server and reloads the
 * page; for one in src/updater.ts or the rest of preview/, restart this.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, watch } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { KEY, startFakeTrueNas, USER } from './fake-truenas.ts';
import { FakeAgents, KINDS, type Kind } from './fake-agents.ts';

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));
try {
	process.loadEnvFile(here('./.env'));
} catch {
	// PAGE_PASSWORD may come from the environment
}
const PORT = Number(process.env.PREVIEW_PORT ?? 3009);
const SERVER_PORT = Number(process.env.PREVIEW_SERVER_PORT ?? 3010);
const PASSWORD = process.env.PAGE_PASSWORD ?? '';
if (PASSWORD.length < 16) {
	console.error('Put PAGE_PASSWORD=<16 characters or more> in mcp/preview/.env');
	process.exit(1);
}
const TOKEN = randomBytes(32).toString('hex');
const UPDATER_PORT = Number(process.env.PREVIEW_UPDATER_PORT ?? 3011);
const TRUENAS_PORT = Number(process.env.PREVIEW_TRUENAS_PORT ?? 3012);
const UPDATE_TOKEN = randomBytes(32).toString('hex');
const SERVER = `http://127.0.0.1:${SERVER_PORT}`;
const data = mkdtempSync(join(tmpdir(), 'cobrowser-preview-'));
mkdirSync(join(data, 'notes'));

let child: ChildProcess | null = null;
let updater: ChildProcess | null = null;
/** The stamp of the build it plays: an old one, so the update notice shows (use-fake-browser.ts has the new one). */
let build = { BUILD_COMMIT: '000000000001', BUILD_DATE: '2026-12-01T09:00:00Z' };
/** Changes with every start of the server, so an open page knows to reload. */
let boot = '';
let cookie = '';

const stateFor = (cookies: string) => fetch(`${SERVER}/state`, { headers: { cookie: cookies } });

const agents = new FakeAgents(new URL(`${SERVER}/mcp`), TOKEN, async (id) => {
	const { agents } = (await (await stateFor(cookie)).json()) as { agents: { id: string; access: boolean }[] };
	return agents.find((a) => a.id === id)?.access ?? false; // not there once archived
});

async function startServer() {
	const old = child;
	if (old && old.exitCode === null && old.signalCode === null) {
		await agents.stopAll();
		await new Promise((r) => {
			old.once('exit', r);
			old.kill();
		});
	}
	child = spawn(process.execPath, ['--import', new URL('./use-fake-browser.ts', import.meta.url).href, here('../src/server.ts')], {
		stdio: 'inherit',
		// Its own environment only, nothing of the shell or pm2 that started this.
		env: {
			PATH: process.env.PATH,
			HOME: data, // where the fake pages' fonts are cached
			MCP_HOST: '127.0.0.1',
			MCP_PORT: String(SERVER_PORT),
			MCP_TOKEN: TOKEN,
			PAGE_PASSWORD: PASSWORD,
			NOVNC_DIR: here('./novnc'),
			PAGE_URL_HINT: process.env.PREVIEW_URL ?? `http://localhost:${PORT}/`,
			DESIRED_PROFILE_FILE: join(data, 'desired-profile'),
			SITE_NOTES_FILE: join(data, 'notes/site-notes.json'),
			EXTENSIONS_FILE: join(data, 'extensions'),
			COLOR_SCHEME_WANTED: join(data, 'color-scheme'),
			LANGUAGES_WANTED: join(data, 'languages'),
			BROWSER_LANGUAGES_DEFAULT: 'nl-NL,nl,en-US,en',
			HISTORY_DIR: join(data, 'history'),
			ACCESS_IDLE_MINUTES: '2',
			...build,
			UPDATE_TOKEN,
			UPDATER_URL: `http://127.0.0.1:${UPDATER_PORT}`,
			UPDATE_URL: 'https://truenas.example.com/ui/apps/installed',
			MCP_IDLE_MINUTES: '1440'
		}
	});
	const mine = child;
	for (let i = 0; i < 50 && mine.exitCode === null; i++) {
		await new Promise((r) => setTimeout(r, 200));
		if (!(await fetch(`${SERVER}/healthz`, { signal: AbortSignal.timeout(1_000) }).catch(() => null))?.ok) continue;
		const login = await fetch(`${SERVER}/login`, {
			method: 'POST',
			redirect: 'manual',
			body: new URLSearchParams({ password: PASSWORD, remember: '1' })
		});
		cookie = login.headers.get('set-cookie')?.split(';')[0] ?? '';
		boot = randomBytes(8).toString('hex');
		await agents.start('finishes');
		await agents.start('silent');
		return;
	}
	console.error('[preview] the server did not start; it is tried again at the next change');
}

// One start at a time, also when a save touches several files.
let starting: Promise<void> = Promise.resolve();
const restart = () => (starting = starting.then(startServer).catch((err) => console.error('[preview]', err)));
let timer: NodeJS.Timeout | undefined;
for (const dir of ['../src', './novnc']) {
	watch(here(dir), { recursive: true }, () => {
		clearTimeout(timer);
		timer = setTimeout(restart, 300);
	});
}

function reply(res: http.ServerResponse, status: number, body: unknown) {
	res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
	res.end(JSON.stringify(body));
}

/** The placeholder's own requests: /preview/boot, and its buttons at /preview/<kind>. */
async function handlePreview(req: http.IncomingMessage, res: http.ServerResponse, action: string) {
	if (!(await stateFor(req.headers.cookie ?? '')).ok) return reply(res, 401, 'Not logged in');
	if (action === 'boot') return reply(res, 200, { boot });
	if (req.method !== 'POST' || req.headers['sec-fetch-site'] !== 'same-origin') return reply(res, 403, 'Forbidden');
	if (action === 'quit') await agents.stopAll();
	else if (Object.hasOwn(KINDS, action)) await agents.start(action as Kind);
	else return reply(res, 404, 'Not found');
	reply(res, 200, 'ok');
}

const front = http.createServer((req, res) => {
	const path = new URL(req.url ?? '/', 'http://x').pathname;
	const failed = (err: Error) => {
		if (!res.headersSent) reply(res, 502, err.message);
		else res.destroy();
	};
	if (path.startsWith('/preview/')) {
		return void handlePreview(req, res, path.slice('/preview/'.length)).catch(failed);
	}
	if (path === '/mcp' || path.startsWith('/mcp/')) return reply(res, 404, 'Not found');
	const up = http.request(
		{ host: '127.0.0.1', port: SERVER_PORT, method: req.method, path: req.url, headers: req.headers },
		(r) => {
			res.writeHead(r.statusCode ?? 502, r.headers);
			r.pipe(res);
		}
	);
	up.on('error', failed);
	res.on('close', () => up.destroy()); // /live goes on until the page leaves
	req.pipe(up);
});

for (const sig of ['SIGTERM', 'SIGINT'] as const) {
	process.on(sig, () => {
		child?.kill();
		updater?.kill();
		process.exit(0);
	});
}

const nas = await startFakeTrueNas(TRUENAS_PORT, data, () => {
	build = { BUILD_COMMIT: '000000000004', BUILD_DATE: '2026-12-24T15:30:00Z' };
	return restart();
});
updater = spawn(process.execPath, [here('../src/updater.ts')], {
	stdio: 'inherit',
	env: {
		PATH: process.env.PATH,
		UPDATER_HOST: '127.0.0.1',
		UPDATER_PORT: String(UPDATER_PORT),
		UPDATE_TOKEN,
		TRUENAS_URL: `https://localhost:${TRUENAS_PORT}`,
		TRUENAS_USER: USER,
		TRUENAS_API_KEY: KEY,
		TRUENAS_CERT_SHA256: nas.fingerprint
	}
});
await restart();
front.listen(PORT, '127.0.0.1', () => console.log(`[preview] http://localhost:${PORT}`));
