/**
 * Is there a newer image? build.sh stamps each one with when it was built and
 * from which commit: in the image's environment, for the server in it, and in
 * its labels, which GitHub's registry gives without a login or a pull.
 *
 * It only looks while the user has the page open, once an hour at most, and
 * sends nothing about this browser. UPDATE_CHECK=0 turns it off.
 *
 * A container cannot replace its own image. When the user set up the second
 * container that can have TrueNAS do it (updater.ts), the page gets a button
 * for that; UPDATE_TOKEN is what this server shows that container.
 */
import { log } from './tools.ts';

const IMAGE = 'ghcr.io/cobrowser-ai/cobrowser';
const [HOST, NAME] = IMAGE.split(/\/(.*)/) as [string, string];
const REGISTRY = `https://${HOST}/v2/${NAME}`;
const EVERY_MS = 60 * 60_000;
const ON = process.env.UPDATE_CHECK !== '0';

const COMMIT = process.env.BUILD_COMMIT ?? '';
/** NaN for an image without a stamp, and outside one. */
const BUILT = Date.parse(process.env.BUILD_DATE ?? '');

/** Where the user installs it, such as the NAS's Apps page. */
const INSTALL_URL = /^https?:\/\//i.test(process.env.UPDATE_URL ?? '') ? process.env.UPDATE_URL! : null;

const UPDATER = process.env.UPDATER_URL ?? 'http://updater:8931';
const UPDATE_TOKEN = process.env.UPDATE_TOKEN ?? '';

type Newest = { built: number; changes: string[] };
let newest: Newest | null = null;
let checkedAt = 0;
let failed = false;

async function get(url: string, headers: Record<string, string> = {}): Promise<any> {
	const res = await fetch(url, { headers, signal: AbortSignal.timeout(15_000) });
	if (!res.ok) throw new Error(`${new URL(url).hostname} answered ${res.status}`);
	return res.json();
}

/** The labels of the image that `latest` names now. */
async function latestLabels(): Promise<Record<string, string>> {
	const { token } = await get(`https://${HOST}/token?service=${HOST}&scope=repository:${NAME}:pull`);
	const headers = {
		authorization: `Bearer ${token}`,
		accept: [
			'application/vnd.oci.image.index.v1+json',
			'application/vnd.docker.distribution.manifest.list.v2+json',
			'application/vnd.oci.image.manifest.v1+json',
			'application/vnd.docker.distribution.manifest.v2+json'
		].join(', ')
	};
	let manifest = await get(`${REGISTRY}/manifests/latest`, headers);
	if (Array.isArray(manifest.manifests)) {
		// A list, one per platform, which newer Dockers push even for one.
		const arch = process.arch === 'x64' ? 'amd64' : process.arch;
		const mine = manifest.manifests.find((m: any) => m.platform?.os === 'linux' && m.platform.architecture === arch);
		if (!mine) throw new Error(`no image for ${arch}`);
		manifest = await get(`${REGISTRY}/manifests/${mine.digest}`, headers);
	}
	const config = await get(`${REGISTRY}/blobs/${manifest.config.digest}`, headers);
	return config.config?.Labels ?? {};
}

/** What came after this image's commit. The label has a line per commit, newest first: its hash, and its subject when it matters to a user. */
function changesSince(label: string): string[] {
	const lines = label.split('\n').filter(Boolean);
	const mine = lines.findIndex((l) => l.split(' ')[0] === COMMIT);
	return lines
		.slice(0, Math.max(0, mine))
		.map((l) => /^\S+ \w+(?:\([^)]*\))?!?: (.+)$/.exec(l)?.[1] ?? '')
		.filter(Boolean)
		.map((s) => s.charAt(0).toUpperCase() + s.slice(1, 200))
		.slice(0, 20);
}

async function check() {
	try {
		const labels = await latestLabels();
		const built = Date.parse(labels['cobrowser.built'] ?? '');
		newest = Number.isNaN(built) ? null : { built, changes: changesSince(labels['cobrowser.changes'] ?? '') };
		failed = false;
	} catch (err) {
		failed = true;
		log(`update check: ${err instanceof Error ? err.message : err}`);
	}
}

/** What the updater says of itself. `problem`: why it cannot update, '' when it can, null when not known yet. */
type Installer = { problem: string | null; job: { percent: number; what: string } | null; failed: string };
let installer: Installer = { problem: null, job: null, failed: '' };
let askedAt = 0;
let answeredAt = 0;
/** An update stops the updater too, perhaps a moment before this server: that is not a failure. */
const GONE_MS = 5 * 60_000;

async function askUpdater(method: 'GET' | 'POST', path: string) {
	try {
		const res = await fetch(UPDATER + path, {
			method,
			headers: { authorization: `Bearer ${UPDATE_TOKEN}` },
			signal: AbortSignal.timeout(5_000)
		});
		if (res.status === 401) throw new Error('it does not have the same UPDATE_TOKEN, or one shorter than 32 characters');
		if (!res.ok) throw new Error(`it answered ${res.status}`);
		installer = (await res.json()) as Installer;
		answeredAt = Date.now();
	} catch (err) {
		if (installer.job && Date.now() - answeredAt < GONE_MS) return;
		const why = err instanceof TypeError ? 'it does not answer' : err instanceof Error ? err.message : String(err);
		const problem = `The updater container cannot be used: ${why}`;
		if (installer.problem !== problem) log(problem);
		installer = { problem, job: null, failed: '' };
	}
}

/** The page's button. Says why not when it could not start. */
export async function installUpdate(): Promise<string> {
	if (!UPDATE_TOKEN || !version()?.update) return 'There is no update to install';
	await askUpdater('POST', '/update');
	return installer.job ? '' : installer.failed || installer.problem || 'The update did not start';
}

/** For the page. Starts a check when the last one is old, and does not wait for it: the page asks again in 2 seconds. */
export function version() {
	if (Number.isNaN(BUILT)) return null;
	if (ON && Date.now() - checkedAt > EVERY_MS) {
		checkedAt = Date.now();
		void check();
	}
	const update = newest && newest.built > BUILT ? newest : null;
	if (update && UPDATE_TOKEN && Date.now() - askedAt > 1_500) {
		askedAt = Date.now();
		void askUpdater('GET', '/state');
	}
	return {
		built: BUILT,
		commit: COMMIT.slice(0, 7),
		status: !ON ? 'off' : failed ? 'failed' : newest ? 'checked' : 'unknown',
		update: update && { ...update, url: INSTALL_URL, installer: UPDATE_TOKEN ? installer : null }
	};
}
