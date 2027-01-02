/**
 * Where a request comes from, for the user to see on an agent's card and in
 * the history. What an agent says of itself can be made up; this is what
 * Cobrowser sees. It is a hint, and decides nothing: behind a reverse proxy it
 * is the address the proxy saw, which it puts last in X-Forwarded-For, and who
 * does not come through the proxy can write anything there.
 *
 * Docker can put its own address in place of the sender's: for a request from
 * the same computer, but also for one from outside, on some setups. So then
 * the user is told that it is not known, not that it is from nearby.
 */
import { readFileSync } from 'node:fs';
import { isIP } from 'node:net';

/** The address as the proxy or else the connection has it, an IPv4 one always written as such. */
export function addressOf(forwardedFor: string | string[] | undefined, from: string | undefined): string {
	const last = [forwardedFor ?? ''].flat().join(',').split(',').at(-1)!.trim();
	const address = (isIP(last) ? last : (from ?? '')).toLowerCase().replace(/%.*$/, '');
	return /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(address)?.[1] ?? address;
}

/** The address of the way out of this container, from the kernel's table of routes: on Docker's network that is Docker itself. */
export function gatewayIn(routes: string): string | null {
	for (const line of routes.split('\n').slice(1)) {
		const [, to, gateway] = line.trim().split(/\s+/);
		// Four bytes in hex, the last one first.
		if (to === '00000000' && /^[0-9A-F]{8}$/i.test(gateway) && gateway !== '00000000') {
			return gateway.match(/../g)!.reverse().map((b) => parseInt(b, 16)).join('.');
		}
	}
	return null;
}

let gateway: string | null = null;
try {
	gateway = gatewayIn(readFileSync('/proc/net/route', 'utf8'));
} catch {
	// not on Linux: a preview
}

/** In words that go after "from". */
export function placeOf(address: string, docker = gateway): string {
	if (!address) return 'an unknown address';
	if (address === '::1' || address.startsWith('127.')) return 'this computer';
	return address === docker ? 'an address that Docker hides' : address;
}
