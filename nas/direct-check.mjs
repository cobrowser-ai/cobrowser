// Can whoever runs this send anything out of the container by itself, past the
// proxy? Asked by trying, as start.sh does for Chrome's user after it has set
// its rule: a rule that was taken but does not hold, or holds for IPv4 only,
// would otherwise go unseen.
//
// One empty datagram to the way out (the default gateway, port 9, which
// throws everything away), for IPv4 and for IPv6. A rule that refuses the
// sender answers the send itself with EPERM and nothing leaves. Prints
// `ipv4=... ipv6=...`, each `closed`, `open` or `none` (no gateway for that
// family: nothing to try it on, which is not the same as closed), and ends
// with 1 when either is open.
//
// Plain Node, no packages: it runs on the image's own node.
import dgram from 'node:dgram';
import { readFileSync } from 'node:fs';

const lines = (file) => {
	try {
		return readFileSync(file, 'utf8').trim().split('\n');
	} catch {
		return [];
	}
};

/** The IPv4 gateway of the default route: /proc/net/route gives it in hex, last byte first. */
function gateway4() {
	for (const line of lines('/proc/net/route').slice(1)) {
		const [, to, via, , , , , mask] = line.split(/\s+/);
		if (to !== '00000000' || mask !== '00000000' || !/^[0-9A-Fa-f]{8}$/.test(via) || via === '00000000') continue;
		return [6, 4, 2, 0].map((at) => parseInt(via.slice(at, at + 2), 16)).join('.');
	}
	return null;
}

/** The IPv6 one, with its interface when it is a link-local address, which is no address without one. */
function gateway6() {
	for (const line of lines('/proc/net/ipv6_route')) {
		const [to, length, , , via, , , , , iface] = line.split(/\s+/);
		if (!/^0{32}$/.test(to) || length !== '00' || !/^[0-9a-f]{32}$/.test(via) || /^0{32}$/.test(via)) continue;
		const address = via.match(/.{4}/g).join(':');
		return /^fe[89ab]/.test(via) ? `${address}%${iface}` : address;
	}
	return null;
}

/** What comes of one empty datagram to `host`: closed, open or none. */
function send(type, host) {
	if (!host) return Promise.resolve('none');
	return new Promise((resolve) => {
		let socket;
		const said = (err) => {
			try {
				socket?.close();
			} catch {
				// closed already
			}
			if (!err) return resolve('open');
			if (err.code === 'EPERM') return resolve('closed');
			if (['ENETUNREACH', 'EHOSTUNREACH', 'EADDRNOTAVAIL', 'EAFNOSUPPORT'].includes(err.code)) return resolve('none');
			resolve(`open?(${err.code})`);
		};
		try {
			socket = dgram.createSocket(type);
		} catch (err) {
			return said(err);
		}
		socket.on('error', said);
		socket.send('', 9, host, said);
	});
}

const ipv4 = await send('udp4', gateway4());
const ipv6 = await send('udp6', gateway6());
console.log(`ipv4=${ipv4} ipv6=${ipv6}`);
process.exit([ipv4, ipv6].some((said) => said.startsWith('open')) ? 1 : 0);
