/**
 * A made-up TrueNAS for the preview: the few calls updater.ts makes, answered
 * as 25.04.2.6 answers them (read from its source), over TLS with a
 * certificate nobody signed, as TrueNAS's own. `redeploy` is what its job does
 * last.
 */
import { execFileSync } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import { readFileSync } from 'node:fs';
import https from 'node:https';
import { join } from 'node:path';

import { WebSocketServer } from 'ws';

export const USER = 'updater';
export const KEY = '1-made-up-key';

export type FakeTrueNas = {
	fingerprint: string;
	/** Every call it got, for a test. */
	calls: string[];
	/** What a test can make go wrong. */
	set: { login: string; image: string; jobError: string; stepMs: number };
	close: () => void;
};

export async function startFakeTrueNas(port: number, dir: string, redeploy: () => Promise<unknown>, host = '127.0.0.1'): Promise<FakeTrueNas> {
	const [key, cert] = [join(dir, 'truenas.key'), join(dir, 'truenas.crt')];
	execFileSync(
		'openssl',
		['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '30', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost', '-keyout', key, '-out', cert],
		{ stdio: 'ignore' }
	);
	const calls: string[] = [];
	const set = { login: 'SUCCESS', image: 'ghcr.io/cobrowser-ai/cobrowser:latest', jobError: '', stepMs: 2_500 };
	const jobs: { id: number; state: string; progress: { percent: number; description: string }; error: string | null }[] = [];

	async function run(job: (typeof jobs)[number]) {
		const step = async (percent: number, description: string) => {
			job.progress = { percent, description };
			await new Promise((r) => setTimeout(r, set.stepMs));
		};
		await step(20, 'Pulling app images');
		if (set.jobError) return void Object.assign(job, { state: 'FAILED', error: set.jobError });
		await step(80, 'Images pulled successfully');
		await redeploy();
		Object.assign(job, { state: 'SUCCESS', progress: { percent: 100, description: 'App redeployed successfully' } });
	}

	const server = https.createServer({ key: readFileSync(key), cert: readFileSync(cert) });
	new WebSocketServer({ server, path: '/api/current' }).on('connection', (ws) => {
		let loggedIn = false;
		ws.on('message', (data) => {
			const { id, method, params } = JSON.parse(String(data));
			calls.push(method);
			const result = (value: unknown) => ws.send(JSON.stringify({ jsonrpc: '2.0', id, result: value }));
			const error = (reason: string) =>
				ws.send(JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32001, message: 'Method call error', data: { reason } } }));
			if (method === 'auth.login_ex') {
				const [login] = params;
				const good = login.mechanism === 'API_KEY_PLAIN' && login.username === USER && login.api_key === KEY;
				loggedIn = good && set.login === 'SUCCESS';
				return result({ response_type: good ? set.login : 'AUTH_ERR' });
			}
			if (!loggedIn) return error('[ENOTAUTHENTICATED] Not authenticated');
			if (method === 'app.query') {
				return result(
					params[0][0][2] === 'cobrowser'
						? [{ name: 'cobrowser', state: 'RUNNING', custom_app: true, active_workloads: { images: [set.image] } }]
						: []
				);
			}
			if (method === 'app.pull_images') {
				if (params[0] !== 'cobrowser' || params[1]?.redeploy !== true) return error('[EINVAL] Wrong parameters');
				const job = { id: 100 + jobs.length, state: 'RUNNING', progress: { percent: 0, description: '' }, error: null };
				jobs.push(job);
				void run(job);
				return result(job.id);
			}
			if (method === 'core.get_jobs') return result(jobs.filter((j) => j.id === params[0][0][2]));
			ws.send(JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32601, message: 'Method does not exist' } }));
		});
	});
	await new Promise<void>((r) => server.listen(port, host, r));
	return {
		fingerprint: new X509Certificate(readFileSync(cert)).fingerprint256,
		calls,
		set,
		close: () => (server.close(), server.closeAllConnections())
	};
}
