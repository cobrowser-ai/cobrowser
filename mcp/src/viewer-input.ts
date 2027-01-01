/**
 * Tells the user's own keys and clicks in what their viewer sends.
 *
 * The user works in the browser over VNC, and all of it passes through this
 * server on its way from noVNC to the VNC server (server.ts). Most of what a
 * viewer sends is not the user's doing: it asks for the screen again many
 * times a second, and the mouse going over the picture comes too. So the
 * stream is followed message by message, as the RFB protocol has them, and
 * only these count: a key going down or up, the mouse with a button down or
 * just let go, a turn of the wheel, and text put on the clipboard.
 *
 * Read as the noVNC in the image sends it (1.6): its greeting, how
 * it proves who it is (by nothing: vnc-login.ts), then its messages. When something else comes, the place in the
 * stream is lost for good, and from there on everything counts as the user's
 * input except a lone request for the screen: an agent then waits too often
 * (the mouse going over the picture is enough), never too little.
 */

/** How long each kind of message is, as far as that is fixed, by its first byte. */
const FIXED: Record<number, number> = {
	0: 20, // which pixels it wants
	3: 10, // a request for the screen
	4: 8, // a key
	150: 10, // updates without asking
	250: 4 // power off and the like (xvp)
};

type Stage = 'version' | 'security' | 'response' | 'init' | 'messages' | 'lost';

export class ViewerInput {
	private stage: Stage = 'version';
	/** The start of what comes now, until there is enough of it to tell what it is and how long. */
	private head: number[] = [];
	/** How much of a message is still to come that is not looked at. */
	private skip = 0;
	/** A mouse button was down in the last message about the mouse. */
	private buttons = false;
	/** Why the place in the stream was lost, when it was. */
	lost: string | null = null;

	/**
	 * Takes the next the viewer sent, in the order it came. Says whether a key,
	 * a click, a turn of the wheel or a text for the clipboard is in it.
	 */
	take(data: Uint8Array): boolean {
		if (this.stage === 'lost') return !(data.length === 10 && data[0] === 3);
		let input = false;
		let at = 0;
		while (at < data.length) {
			if (this.skip) {
				const n = Math.min(this.skip, data.length - at);
				this.skip -= n;
				at += n;
				continue;
			}
			this.head.push(data[at++]!);
			if (this.head.length < this.needs()) continue;
			if (this.whole()) input = true;
			this.head = [];
			if (this.lost) return true;
		}
		return input;
	}

	/** How many bytes it takes to tell what comes now, given those there are. */
	private needs(): number {
		const [type, second] = this.head as [number, number?];
		switch (this.stage) {
			case 'version':
				return 12;
			case 'response':
				return 16;
			case 'security':
			case 'init':
				return 1;
		}
		if (type in FIXED) return FIXED[type]!;
		switch (type) {
			case 2: // the encodings it takes, and how many
				return 4;
			case 5: // the mouse. noVNC marks the longer kind, for more buttons, in the highest bit of the buttons
				return second === undefined ? 2 : second & 0x80 ? 7 : 6;
			case 6: // text for the clipboard, and how long
				return 8;
			case 248: // a fence, and how long
				return 9;
			case 251: // another size of screen, and how many screens
				return 8;
			case 255: // QEMU's own, and which of them: its key message is the only one noVNC sends
				return second === 0 ? 12 : 2;
		}
		return 1;
	}

	/** The start of a message, or a whole one, is there: what follows from it. True for input of the user's. */
	private whole(): boolean {
		const h = this.head;
		const u32 = (at: number) => ((h[at]! << 24) | (h[at + 1]! << 16) | (h[at + 2]! << 8) | h[at + 3]!) >>> 0;
		switch (this.stage) {
			case 'version': {
				const said = String.fromCharCode(...h);
				// 3.3 has no choice of how to prove who it is: what follows would be read wrong.
				if (!/^RFB 003\.00[78]\n$/.test(said)) return this.lose(`it greets with ${JSON.stringify(said)}`);
				this.stage = 'security';
				return false;
			}
			case 'security':
				// Nothing, or the VNC password: for another proof it is not known what is sent.
				if (h[0] !== 1 && h[0] !== 2) return this.lose(`it proves who it is in a way (${h[0]}) that is not read here`);
				this.stage = h[0] === 2 ? 'response' : 'init';
				return false;
			case 'response':
				this.stage = 'init';
				return false;
			case 'init':
				this.stage = 'messages';
				return false;
		}
		switch (h[0]) {
			case 0:
			case 3:
			case 150:
			case 250:
				return false;
			case 2:
				this.skip = 4 * ((h[2]! << 8) | h[3]!);
				return false;
			case 4:
				return true;
			case 5: {
				const down = (h[1]! & 0x7f) !== 0 || (h.length === 7 && h[6] !== 0);
				// Also the message that lets go of the button: without it a drag would end unseen.
				const input = down || this.buttons;
				this.buttons = down;
				return input;
			}
			case 6: {
				// noVNC's newer clipboard gives its length below zero.
				const length = u32(4);
				this.skip = length > 0x7fffffff ? 0x100000000 - length : length;
				return true;
			}
			case 248:
				this.skip = h[8]!;
				return false;
			case 251:
				this.skip = 16 * h[6]!;
				return false;
			case 255:
				if (h[1] === 0) return true;
				return this.lose(`a QEMU message of a kind (${h[1]}) that is not read here`);
		}
		return this.lose(`a message of a kind (${h[0]}) that is not read here`);
	}

	private lose(why: string): true {
		this.stage = 'lost';
		this.lost = why;
		return true;
	}
}
