/**
 * Files an agent puts into a page's file field (browser_upload).
 *
 * A file small enough goes in the tool call itself, as base64. A larger one
 * would cost the agent its context and passes the MCP request's size limit,
 * so it comes another way: browser_upload_url gives the agent an address of
 * its own, `PUT /upload/<secret>`, that takes one file once, for a while,
 * which it sends with curl or the like, and browser_upload then names it.
 * The address is the key: whoever has it can put a file there, and no one
 * can after the first. So the agent's shell needs no MCP token. Files stay
 * in memory, for the session that asked, and never reach the disk.
 */
import http from 'node:http';
import { createHash, randomBytes } from 'node:crypto';

export const MAX_UPLOAD_MB = Number(process.env.UPLOAD_MAX_MB || 25);
const MAX_UPLOAD_BYTES = MAX_UPLOAD_MB * 1024 * 1024;
/** How long an address takes its file, and how long the file waits for browser_upload after that. */
export const UPLOAD_MINUTES = 15;
const UPLOAD_MS = UPLOAD_MINUTES * 60_000;
/** Per session, so one agent cannot fill the memory. */
const MAX_SLOTS = 5;

export type Staged = { mimeType: string; buffer: Buffer; sha256: string };

type Slot = {
	session: string;
	/** What the agent calls it in browser_upload. */
	id: string;
	until: number;
	file: Staged | null;
	/** A PUT is coming in now. */
	busy: boolean;
};

/** By the secret in their address. */
const slots = new Map<string, Slot>();

const sweep = () => {
	const now = Date.now();
	for (const [secret, slot] of slots) if (slot.until < now) slots.delete(secret);
};

export const sha256 = (b: Buffer) => createHash('sha256').update(b).digest('hex');

/** A new address for `session`, or why not. */
export function newSlot(session: string): { id: string; path: string } | string {
	sweep();
	const own = [...slots.values()].filter((s) => s.session === session);
	if (own.length >= MAX_SLOTS) return `You have ${MAX_SLOTS} upload addresses already: use them, or wait until they expire, ${UPLOAD_MINUTES} minutes after they were made.`;
	const secret = randomBytes(24).toString('base64url');
	const id = `u${randomBytes(4).toString('hex')}`;
	slots.set(secret, { session, id, until: Date.now() + UPLOAD_MS, file: null, busy: false });
	return { id, path: `/upload/${secret}` };
}

/** The file that came in at the session's address `id`. It stays there until `used`. */
export function staged(session: string, id: string): Staged | string {
	sweep();
	for (const slot of slots.values()) {
		if (slot.session !== session || slot.id !== id) continue;
		if (!slot.file) return `Nothing came in at upload address ${id} yet${slot.busy ? ': it is still coming in' : ''}. Send the file there first (PUT, the file as the body).`;
		return slot.file;
	}
	return `There is no upload address ${id} of yours: it was used, or it expired after ${UPLOAD_MINUTES} minutes. browser_upload_url gives a new one.`;
}

/** The page has the file: an address serves one upload. */
export function used(session: string, id: string) {
	for (const [secret, slot] of slots) if (slot.session === session && slot.id === id) slots.delete(secret);
}

/** The session ended: its files go. */
export function dropSlots(session: string) {
	for (const [secret, slot] of slots) if (slot.session === session) slots.delete(secret);
}

const answer = (res: http.ServerResponse, status: number, body: string) => {
	res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
	res.end(`${body}\n`);
};

/**
 * `PUT /upload/<secret>`: the file as the body. Its name comes with
 * browser_upload; its type from Content-Type, or else from that name.
 */
export async function handleUpload(req: http.IncomingMessage, res: http.ServerResponse, secret: string) {
	if (req.method !== 'PUT' && req.method !== 'POST') return answer(res, 405, 'Send the file with PUT, as the body (curl -T file URL).');
	sweep();
	const slot = slots.get(secret);
	// A wrong address and a used one look the same.
	if (!slot || slot.file || slot.busy) return answer(res, 404, 'No such upload address: it was used or it expired. browser_upload_url gives a new one.');
	const type = (req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
	if (type.startsWith('multipart/')) {
		return answer(res, 415, 'Send the file itself as the body, not a form: curl -T file URL, or --data-binary @file.');
	}
	const declared = Number(req.headers['content-length']);
	if (declared > MAX_UPLOAD_BYTES) return answer(res, 413, `Too large: at most ${MAX_UPLOAD_MB} MB.`);
	slot.busy = true;
	try {
		const chunks: Buffer[] = [];
		let size = 0;
		for await (const chunk of req as AsyncIterable<Buffer>) {
			size += chunk.length;
			if (size > MAX_UPLOAD_BYTES) {
				answer(res, 413, `Too large: at most ${MAX_UPLOAD_MB} MB.`);
				req.destroy();
				return;
			}
			chunks.push(chunk);
		}
		if (!slots.has(secret)) return answer(res, 404, 'The upload address expired while the file came in.');
		const buffer = Buffer.concat(chunks);
		slot.file = {
			// curl -T sends none, --data-binary a form's: then the type goes by the name.
			mimeType: /^[a-z]+\/[\w.+-]+$/.test(type) && type !== 'application/x-www-form-urlencoded' ? type : '',
			buffer,
			sha256: sha256(buffer)
		};
		// The rest of its time is for browser_upload.
		slot.until = Date.now() + UPLOAD_MS;
		answer(res, 200, `Received ${buffer.length} bytes, sha256 ${slot.file.sha256}. Now call browser_upload with upload_id ${slot.id}.`);
	} finally {
		slot.busy = false;
	}
}
