/**
 * Keeps Cobrowser off the home network. It sits next
 * to the router, the server's own pages and other people's devices, and it is
 * driven by an agent that reads pages: one of them can carry text that steers
 * it to an address there. So the driver opens public addresses only. The
 * container's egress proxy (nas/egress-proxy.mjs) holds the same ranges for
 * every request Chrome makes; keep the two lists the same.
 *
 * A name that does not resolve is refused too: it may be a name on the home
 * network that only another program there can look up.
 */
import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';

import { blockedSite } from './blocked-sites.ts';

const LOCAL_NAMES = /(^|\.)(localhost|local|lan|home|internal|intranet|corp|home\.arpa)$/i;

// Every range that is not the public internet, in both families. BlockList
// also matches an IPv4 range against its IPv4-mapped IPv6 forms
// (::ffff:192.168.1.1 and ::ffff:c0a8:101 alike), so ::ffff:0:0/96 is not
// listed: BlockList checks plain IPv4 addresses against it too, and it
// matched every one of them.
const PRIVATE = new BlockList();
for (const [net, bits] of [
	['0.0.0.0', 8],
	['10.0.0.0', 8],
	['100.64.0.0', 10], // carrier-grade NAT
	['127.0.0.0', 8],
	['169.254.0.0', 16], // link-local
	['172.16.0.0', 12],
	['192.0.0.0', 24],
	['192.168.0.0', 16],
	['198.18.0.0', 15],
	['224.0.0.0', 3] // multicast and reserved, to the end
] as const) {
	PRIVATE.addSubnet(net, bits, 'ipv4');
}
for (const [net, bits] of [
	['::', 96], // unspecified, loopback and the old IPv4-compatible form
	['64:ff9b::', 96], // NAT64: can carry any IPv4 address
	['64:ff9b:1::', 48],
	['2002::', 16], // 6to4: can carry any IPv4 address
	['fc00::', 7], // unique local
	['fe80::', 10], // link-local
	['fec0::', 10], // site-local, the kind before unique local
	['ff00::', 8] // multicast
] as const) {
	PRIVATE.addSubnet(net, bits, 'ipv6');
}

export function isPrivateAddress(ip: string): boolean {
	const family = isIP(ip);
	if (family === 4) return PRIVATE.check(ip, 'ipv4');
	if (family === 6) return PRIVATE.check(ip, 'ipv6');
	return true; // not an address at all: refuse rather than guess
}

/** Throws unless `url` is http(s) to a host that resolves to public addresses only. */
export async function assertPublic(url: string): Promise<void> {
	let u: URL;
	try {
		u = new URL(url);
	} catch {
		throw new Error(`Not an address: ${url}`);
	}
	if (u.protocol !== 'http:' && u.protocol !== 'https:') {
		throw new Error(`Only http and https addresses, not ${u.protocol}`);
	}
	const host = u.hostname.replace(/^\[|\]$/g, '');
	const blocked = blockedSite(host);
	if (blocked) {
		throw new Error(
			`Refused: ${blocked} is blocked in Cobrowser (email, money, government and password sites are). If the user needs it, they open it in their own browser.`
		);
	}
	if (isIP(host)) {
		if (isPrivateAddress(host)) throw new Error(`Refused: ${host} is on a private network`);
		return;
	}
	if (!host.includes('.') || LOCAL_NAMES.test(host)) {
		throw new Error(`Refused: ${host} is a local name`);
	}
	let addrs: { address: string }[];
	try {
		addrs = await lookup(host, { all: true, verbatim: true });
	} catch {
		throw new Error(`Refused: ${host} does not resolve, so it may be a local name`);
	}
	const bad = addrs.find((a) => isPrivateAddress(a.address));
	if (bad) throw new Error(`Refused: ${host} resolves to ${bad.address}, a private address`);
}
