/**
 * Logs in to the VNC server for the user's viewer.
 *
 * The user logged in to the page already, so the viewer should not ask for a
 * second password. The VNC server keeps one all the same, made anew at each
 * start (nas/start.sh): other programs in the container can reach its port too.
 * So this server proves who it is to the VNC server, and tells the viewer that
 * nothing is asked. The password never leaves the container, and a viewer that
 * connects again after a restart needs no new one.
 *
 * It follows the greeting of RFB 3.8, which x11vnc and noVNC both speak, and
 * after that passes everything on as it is.
 */
import { createCipheriv } from 'node:crypto';

const NONE = 1;
const PASSWORD = 2;

/** The answer to the VNC server's challenge: DES, with the bits of each of the key's bytes the other way round. */
export function answer(password: string, challenge: Uint8Array): Buffer {
	const key = Buffer.alloc(8);
	Buffer.from(password, 'latin1').copy(key);
	for (let i = 0; i < 8; i++) {
		let reversed = 0;
		for (let bit = 0; bit < 8; bit++) if (key[i]! & (1 << bit)) reversed |= 0x80 >> bit;
		key[i] = reversed;
	}
	// Three times the same key is plain DES, which OpenSSL no longer has by its own name.
	const des = createCipheriv('des-ede3-ecb', Buffer.concat([key, key, key]), null).setAutoPadding(false);
	return Buffer.concat([des.update(challenge), des.final()]);
}

export interface VncLoginEnds {
	password: string;
	toServer: (data: Buffer) => void;
	toViewer: (data: Buffer) => void;
	/** It cannot go on: both ends should be closed. */
	failed: (why: string) => void;
}

type ServerStage = 'version' | 'types' | 'challenge' | 'result' | 'open' | 'failed';
type ViewerStage = 'version' | 'choice' | 'open';

export class VncLogin {
	private server: ServerStage = 'version';
	private viewer: ViewerStage = 'version';
	private fromServerWaiting = Buffer.alloc(0);
	private fromViewerWaiting = Buffer.alloc(0);
	private ends: VncLoginEnds;

	constructor(ends: VncLoginEnds) {
		this.ends = ends;
	}

	/** The next the VNC server sent. */
	fromServer(data: Buffer): void {
		if (this.server === 'open') return this.ends.toViewer(data);
		this.fromServerWaiting = Buffer.concat([this.fromServerWaiting, data]);
		for (;;) {
			const have = this.fromServerWaiting;
			switch (this.server) {
				case 'version': {
					if (have.length < 12) return;
					this.server = 'types';
					this.ends.toViewer(this.takeFromServer(12));
					break;
				}
				case 'types': {
					if (have.length < 1 || have.length < 1 + have[0]!) return;
					const types = this.takeFromServer(1 + have[0]!).subarray(1);
					if (!types.includes(PASSWORD)) return this.fail('the VNC server does not take a password');
					this.server = 'challenge';
					this.ends.toServer(Buffer.from([PASSWORD]));
					break;
				}
				case 'challenge': {
					if (have.length < 16) return;
					this.server = 'result';
					this.ends.toServer(answer(this.ends.password, this.takeFromServer(16)));
					break;
				}
				case 'result': {
					if (have.length < 4) return;
					if (this.takeFromServer(4).readUInt32BE(0) !== 0) return this.fail('the VNC server refused the password');
					this.server = 'open';
					this.ends.toViewer(Buffer.from([1, NONE]));
					break;
				}
				case 'open':
					// It says nothing more until the viewer does, so this is empty as a rule.
					if (have.length) this.ends.toViewer(this.takeFromServer(have.length));
					return;
				case 'failed':
					return;
			}
		}
	}

	/** The next the viewer sent. */
	fromViewer(data: Buffer): void {
		if (this.server === 'failed') return;
		if (this.viewer === 'open') return this.ends.toServer(data);
		this.fromViewerWaiting = Buffer.concat([this.fromViewerWaiting, data]);
		if (this.viewer === 'version') {
			if (this.fromViewerWaiting.length < 12) return;
			const version = this.takeFromViewer(12);
			if (version.toString('latin1') !== 'RFB 003.008\n') return this.fail('the viewer does not speak RFB 3.8');
			this.viewer = 'choice';
			this.ends.toServer(version);
		}
		// Only once the VNC server has let this server in: before that the viewer was offered nothing to choose.
		if (!this.fromViewerWaiting.length) return;
		if (this.server !== 'open' || this.takeFromViewer(1)[0] !== NONE) return this.fail('the viewer chose what it was not offered');
		this.viewer = 'open';
		this.ends.toViewer(Buffer.alloc(4)); // it is in
		if (this.fromViewerWaiting.length) this.ends.toServer(this.takeFromViewer(this.fromViewerWaiting.length));
	}

	private takeFromServer(n: number): Buffer {
		const taken = this.fromServerWaiting.subarray(0, n);
		this.fromServerWaiting = this.fromServerWaiting.subarray(n);
		return taken;
	}

	private takeFromViewer(n: number): Buffer {
		const taken = this.fromViewerWaiting.subarray(0, n);
		this.fromViewerWaiting = this.fromViewerWaiting.subarray(n);
		return taken;
	}

	private fail(why: string): void {
		this.server = 'failed';
		this.ends.failed(why);
	}
}
