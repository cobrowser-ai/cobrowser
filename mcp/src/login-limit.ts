/**
 * A limit on wrong passwords for the user's page. Without one the password
 * could be guessed at speed: 400 guesses at once were all answered within two
 * seconds.
 *
 * A wrong password is counted twice, each count a bucket that loses one with
 * every wrong password and fills up again with time:
 *
 * - the sender's own: five, and one more each minute. Room for typos, and
 *   1,440 guesses a day from one place.
 * - one for all senders together: twenty, and one more every fifteen seconds,
 *   so 5,760 guesses a day whoever sends them. This one holds when the
 *   senders are many, or made up.
 *
 * While either is empty no password is looked at, right or wrong: otherwise
 * the answer would still tell a guesser when it had the right one. So someone
 * who guesses from many addresses keeps the user out of a new login for as
 * long as they go on. A device that is logged in stays logged in.
 *
 * The sender is the address the reverse proxy saw, which it puts last in
 * X-Forwarded-For, or else the address the request came from. A request that
 * does not come through the proxy can write anything there, which is why
 * there is a bucket for all together.
 */
import { isIP } from 'node:net';

type Size = { size: number; every: number };
type Bucket = { left: number; at: number };

const OWN: Size = { size: 5, every: 60_000 };
const ALL: Size = { size: 20, every: 15_000 };

/** What `bucket` holds at `now`, with what the time since has put back. */
const leftIn = (bucket: Bucket, of: Size, now: number) => Math.min(of.size, bucket.left + (now - bucket.at) / of.every);

/** How long until a bucket that holds `left` holds one again, in ms. */
const waitFor = (left: number, of: Size) => (left >= 1 ? 0 : Math.ceil((1 - left) * of.every));

/**
 * Who a request is from, to count its wrong passwords under: an IPv4
 * address, or the first half of an IPv6 one, since a home or a server has
 * that whole block (a /64) to send from.
 */
export function senderOf(forwardedFor: string | string[] | undefined, from: string | undefined): string {
	const last = [forwardedFor ?? ''].flat().join(',').split(',').at(-1)!.trim();
	const address = (isIP(last) ? last : (from ?? '')).toLowerCase().replace(/%.*$/, '');
	const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(address);
	if (mapped) return mapped[1];
	if (isIP(address) !== 6) return address;
	const [head, tail] = address.split('::');
	const groups = head ? head.split(':') : [];
	if (tail !== undefined) {
		const rest = tail ? tail.split(':') : [];
		groups.push(...Array<string>(Math.max(0, 8 - groups.length - rest.length)).fill('0'), ...rest);
	}
	return `${groups
		.slice(0, 4)
		.map((g) => parseInt(g, 16).toString(16))
		.join(':')}::/64`;
}

export function loginLimit() {
	const all: Bucket = { left: ALL.size, at: 0 };
	const own = new Map<string, Bucket>();
	const ownLeft = (sender: string, now: number) => {
		const bucket = own.get(sender);
		return bucket ? leftIn(bucket, OWN, now) : OWN.size;
	};

	return {
		/**
		 * How long `sender` has to wait before a password of theirs is looked
		 * at, in ms: 0 when it is now. `others` says that it is not their own
		 * wrong passwords they wait for.
		 */
		wait(sender: string, now = Date.now()): { ms: number; others: boolean } {
			const mine = waitFor(ownLeft(sender, now), OWN);
			const shared = waitFor(leftIn(all, ALL, now), ALL);
			return { ms: Math.max(mine, shared), others: mine === 0 && shared > 0 };
		},

		/** Counts a wrong password. Says which bucket that emptied, if any, for the log. */
		wrong(sender: string, now = Date.now()): 'own' | 'all' | null {
			all.left = leftIn(all, ALL, now) - 1;
			all.at = now;
			const mine = { left: ownLeft(sender, now) - 1, at: now };
			// Senders whose bucket is full again are forgotten. There are never many: the bucket for all lets few through.
			for (const [other, bucket] of own) if (leftIn(bucket, OWN, now) >= OWN.size) own.delete(other);
			own.set(sender, mine);
			return mine.left < 1 ? 'own' : all.left < 1 ? 'all' : null;
		},

		/** The right password: the sender's typos before it no longer count. */
		right(sender: string) {
			own.delete(sender);
		}
	};
}
