/**
 * The updater: a second, small container of the same app (nas/docker-compose.yml),
 * off unless the user sets it up. It holds the TrueNAS API key, so that the
 * container with the browser never does, and does one thing with it: have
 * TrueNAS fetch this app's newest image and start the app again.
 *
 *   GET  /state    whether it can, and how an update is going
 *   POST /update   start one
 *
 * Both take UPDATE_TOKEN, and nothing else from the caller: which app and
 * which TrueNAS are this container's own settings. It publishes no port; only
 * the other container of the app reaches it.
 *
 * TrueNAS does the work as a job of its own, so the job carries on while it
 * replaces both containers, this one included.
 *
 * The API (JSON-RPC over a WebSocket) is that of TrueNAS 25.04. A key sent to
 * TrueNAS over plain http is revoked by it at once. That also goes for https
 * to a reverse proxy that passes it on over http, so TRUENAS_URL has to be
 * TrueNAS's own https address.
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import http from 'node:http';
import type { TLSSocket } from 'node:tls';
import tls from 'node:tls';

import WebSocket from 'ws';

const PORT = Number(process.env.UPDATER_PORT ?? 8931);
const HOST = process.env.UPDATER_HOST ?? '0.0.0.0';
const TOKEN = process.env.UPDATE_TOKEN ?? '';
const APP = process.env.TRUENAS_APP || 'cobrowser';
const USER = process.env.TRUENAS_USER ?? '';
const KEY = process.env.TRUENAS_API_KEY ?? '';
/** The SHA-256 of TrueNAS's certificate, for one no authority signed (TrueNAS's own is like that). */
const PIN = (process.env.TRUENAS_CERT_SHA256 ?? '').replace(/[^0-9a-f]/gi, '').toUpperCase();
const IMAGE = 'ghcr.io/cobrowser-ai/cobrowser';

const CALL_MS = 30_000;
const POLL_MS = 1_000;
/** TrueNAS itself gives a pull 20 minutes, and then starting the app as long. */
const JOB_MS = 45 * 60_000;
/** A setup that did not work is tried again this often at most, while the user's page asks. */
const RECHECK_MS = 5 * 60_000;

/** One line, without the key, whatever it was that failed. */
const clean = (err: unknown) => {
	const text = err instanceof Error ? err.message : String(err);
	return (KEY ? text.replaceAll(KEY, '…') : text).replace(/\s+/g, ' ').trim().slice(0, 400);
};
const log = (msg: string) => process.stderr.write(`[updater] ${clean(msg)}\n`);

function trueNasUrl(): URL {
	const given = process.env.TRUENAS_URL ?? '';
	if (!URL.canParse(given)) throw new Error('TRUENAS_URL is not set, or not an address');
	const url = new URL(given);
	if (url.protocol !== 'https:') throw new Error('TRUENAS_URL has to start with https://: TrueNAS revokes a key that is sent without it');
	return new URL('/api/current', `wss://${url.host}`);
}

/** The certificate a server shows. Nothing is sent to it. */
function fingerprintOf(url: URL): Promise<string> {
	return new Promise((resolve, reject) => {
		const host = url.hostname.replace(/^\[|\]$/g, '');
		const socket = tls.connect({ host, port: Number(url.port || 443), rejectUnauthorized: false, timeout: CALL_MS }, () => {
			resolve(socket.getPeerCertificate().fingerprint256 ?? '');
			socket.destroy();
		});
		socket.on('timeout', () => socket.destroy(new Error('no answer')));
		socket.on('error', reject);
	});
}

type Call = { resolve: (result: any) => void; reject: (err: Error) => void };

/** A logged-in connection to TrueNAS. */
class TrueNas {
	private readonly ws: WebSocket;
	private readonly calls = new Map<number, Call>();
	private lastId = 0;

	private constructor(ws: WebSocket) {
		this.ws = ws;
		ws.on('message', (data) => this.answer(String(data)));
		ws.on('close', () => {
			for (const { reject } of this.calls.values()) reject(new Error('the connection to TrueNAS was closed'));
			this.calls.clear();
		});
	}

	static async open(): Promise<TrueNas> {
		if (!USER) throw new Error('TRUENAS_USER is not set');
		if (!KEY) throw new Error('TRUENAS_API_KEY is not set');
		if (PIN && PIN.length !== 64) throw new Error('TRUENAS_CERT_SHA256 is not a SHA-256 fingerprint (64 characters, 0-9 and A-F)');
		const url = trueNasUrl();
		const nas = new TrueNas(await TrueNas.connect(url));
		try {
			const login = await nas.call('auth.login_ex', [
				{ mechanism: 'API_KEY_PLAIN', username: USER, api_key: KEY, login_options: { user_info: false } }
			]);
			if (login?.response_type === 'EXPIRED') {
				throw new Error(
					'TrueNAS says the API key has expired or was revoked. It revokes a key that reaches it over http, also when a reverse proxy does that: TRUENAS_URL has to be its own https address'
				);
			}
			if (login?.response_type !== 'SUCCESS') throw new Error('TrueNAS refused TRUENAS_USER with TRUENAS_API_KEY');
			return nas;
		} catch (err) {
			nas.close();
			throw err;
		}
	}

	/** Connected, and to the right server: the key is sent only after this. */
	private static connect(url: URL): Promise<WebSocket> {
		return new Promise((resolve, reject) => {
			const ws = new WebSocket(url, { handshakeTimeout: CALL_MS, rejectUnauthorized: !PIN });
			let trusted = !PIN;
			ws.on('upgrade', (res) => {
				if (trusted) return;
				const shown = (res.socket as TLSSocket).getPeerCertificate().fingerprint256 ?? '';
				trusted = shown.replaceAll(':', '') === PIN;
				if (trusted) return;
				reject(new Error(`TrueNAS shows another certificate than TRUENAS_CERT_SHA256. When you renewed it, set that to the new one: ${shown}`));
				ws.terminate();
			});
			ws.on('open', () => trusted && resolve(ws));
			ws.on('error', (err: NodeJS.ErrnoException) => {
				const cert = /CERT|SIGNATURE/.test(err.code ?? '');
				if (!cert) return reject(new Error(`could not connect to TrueNAS: ${err.message || err.code}`));
				void fingerprintOf(url)
					.catch(() => '')
					.then((shown) =>
						reject(
							new Error(
								`TrueNAS's certificate is not one that can be checked (${err.message}). If your browser shows the same SHA-256 fingerprint for it, set TRUENAS_CERT_SHA256 to ${shown || 'that'}`
							)
						)
					);
			});
		});
	}

	private answer(data: string) {
		let msg: any;
		try {
			msg = JSON.parse(data);
		} catch {
			return;
		}
		const call = this.calls.get(msg?.id);
		if (!call) return; // an event, or an answer that came too late
		this.calls.delete(msg.id);
		if (msg.error) call.reject(new Error(msg.error.data?.reason || msg.error.message || 'TrueNAS gave an error'));
		else call.resolve(msg.result);
	}

	call(method: string, params: unknown[]): Promise<any> {
		const id = ++this.lastId;
		return new Promise((resolve, reject) => {
			if (this.ws.readyState !== WebSocket.OPEN) return reject(new Error('the connection to TrueNAS was closed'));
			const timer = setTimeout(() => {
				this.calls.delete(id);
				reject(new Error(`TrueNAS did not answer ${method}`));
			}, CALL_MS);
			const done = <T>(then: (value: T) => void) => (value: T) => {
				clearTimeout(timer);
				then(value);
			};
			this.calls.set(id, { resolve: done(resolve), reject: done(reject) });
			this.ws.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
		});
	}

	close() {
		this.ws.close();
	}
}

/** Refuses a TRUENAS_APP that is not this app: the key could update any. */
async function checkApp(nas: TrueNas) {
	const [app] = (await nas.call('app.query', [[['name', '=', APP]]])) ?? [];
	if (!app) throw new Error(`TrueNAS has no app called "${APP}": set TRUENAS_APP to its name on the Apps page`);
	const images: string[] = app.active_workloads?.images ?? [];
	// None while the app is still starting.
	if (images.length && !images.some((image) => image.split(/[:@]/)[0].endsWith(IMAGE))) {
		throw new Error(`the app "${APP}" on TrueNAS does not run ${IMAGE}: set TRUENAS_APP to the one that does`);
	}
}

/** Why it cannot update; '' when it can, null when it does not know yet. */
let problem: string | null = null;
let checkedAt = 0;
let checking = false;
let job: { percent: number; what: string } | null = null;
/** Why the last update did not work. */
let failed = '';

async function checkSetup() {
	if (checking || job) return;
	checking = true;
	checkedAt = Date.now();
	try {
		const nas = await TrueNas.open();
		try {
			await checkApp(nas);
		} finally {
			nas.close();
		}
		if (problem !== '') log(`ready to update the app "${APP}"`);
		problem = '';
	} catch (err) {
		problem = clean(err);
		log(`cannot update: ${problem}`);
	} finally {
		checking = false;
	}
}

async function update() {
	const nas = await TrueNas.open();
	try {
		await checkApp(nas);
		// TrueNAS answers with the job's number at once. (Its docs say it answers
		// with the result when the job is done: null, here.)
		const id = await nas.call('app.pull_images', [APP, { redeploy: true }]);
		log(`TrueNAS is updating "${APP}" (job ${id})`);
		if (typeof id !== 'number') return;
		for (const end = Date.now() + JOB_MS; Date.now() < end; ) {
			const [it] = (await nas.call('core.get_jobs', [[['id', '=', id]]])) ?? [];
			if (it?.state === 'SUCCESS') return;
			if (it?.state === 'FAILED' || it?.state === 'ABORTED') throw new Error(it.error || 'TrueNAS stopped the update');
			if (it?.progress) job = { percent: Number(it.progress.percent) || 0, what: clean(it.progress.description ?? '') };
			await new Promise((r) => setTimeout(r, POLL_MS));
		}
		throw new Error('TrueNAS is still not done; its Jobs list says how it goes');
	} finally {
		nas.close();
	}
}

function start() {
	if (job) return; // one at a time
	job = { percent: 0, what: '' };
	failed = '';
	update()
		.then(
			() => log('TrueNAS is done'),
			(err) => {
				failed = clean(err);
				log(`the update did not work: ${failed}`);
			}
		)
		.finally(() => (job = null));
}

const digest = (s: string) => createHash('sha256').update(s).digest();
const TOKEN_DIGEST = digest(TOKEN);
// Without a good token it answers nobody, but it keeps running: a container
// that stops would have TrueNAS call the whole app crashed.
const tokenOk = (given: string) => TOKEN.length >= 32 && timingSafeEqual(digest(given), TOKEN_DIGEST);

const server = http.createServer((req, res) => {
	const reply = (status: number, body: unknown) => {
		res.writeHead(status, { 'content-type': 'application/json' });
		res.end(JSON.stringify(body));
	};
	req.resume();
	if (!tokenOk(/^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1] ?? '')) return reply(401, 'Unauthorized');
	if (req.method === 'POST' && req.url === '/update') start();
	else if (req.method !== 'GET' || req.url !== '/state') return reply(404, 'Not found');
	else if (problem !== '' && Date.now() - checkedAt > RECHECK_MS) void checkSetup();
	reply(200, { problem, job, failed });
});

server.listen(PORT, HOST, () => {
	if (TOKEN.length < 32) log('UPDATE_TOKEN is not set or shorter than 32 characters (make one with `openssl rand -hex 32`): it does nothing');
	else void checkSetup();
});

for (const sig of ['SIGTERM', 'SIGINT'] as const) process.on(sig, () => process.exit(0));
