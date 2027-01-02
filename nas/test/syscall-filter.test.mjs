/**
 * What the filters of system calls answer, for calls picked by hand: the generator is run, and its programs are worked
 * through here the way the kernel does it. That the whole of container.bpf refuses what Docker's profile refuses was
 * compared call by call when it was written, and what the kernel then says was tried in a container as Chrome's user,
 * in the container's network and in one of its own. This guards the numbers against an edit.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const directory = mkdtempSync(join(tmpdir(), 'syscall-filter-'));
execFileSync(process.execPath, [fileURLToPath(new URL('../syscall-filter.mjs', import.meta.url)), directory]);
const container = readFileSync(join(directory, 'container.bpf'));
const noNamespaces = readFileSync(join(directory, 'no-namespaces.bpf'));
rmSync(directory, { recursive: true });

const ALLOWED = 0x7fff0000;
const refused = (error) => 0x50000 | error;
const [EPERM, ENOSYS, EPROTONOSUPPORT, EAFNOSUPPORT] = [1, 38, 93, 97];
const X86_64 = 0xc000003e;
const call = {
	ioctl: 16, socket: 41, socketpair: 53, setsockopt: 54, getsockopt: 55, clone: 56, unshare: 272, clone3: 435,
};

/** The filter's answer to one call. The kernel hands it the number, the kind of processor and six arguments of 64 bits. */
function answer(program, number, args = [], processor = X86_64) {
	const told = Buffer.alloc(64);
	told.writeUInt32LE(number, 0);
	told.writeUInt32LE(processor, 4);
	args.forEach((value, n) => told.writeBigUInt64LE(BigInt(value), 16 + 8 * n));
	let value = 0;
	for (let at = 0; at < program.length / 8; at++) {
		const code = program.readUInt16LE(at * 8);
		const [whenTrue, whenFalse] = [program[at * 8 + 2], program[at * 8 + 3]];
		const k = program.readUInt32LE(at * 8 + 4);
		if (code === 0x20) value = told.readUInt32LE(k);
		else if (code === 0x54) value = (value & k) >>> 0;
		else if (code === 0x15) at += value === k ? whenTrue : whenFalse;
		else if (code === 0x25) at += value > k ? whenTrue : whenFalse;
		else if (code === 0x45) at += (value & k) !== 0 ? whenTrue : whenFalse;
		else if (code === 0x06) return k;
		else throw new Error(`an instruction this test does not know: ${code}`);
	}
	throw new Error('the filter ended without an answer');
}
const option = (name, level, number) => answer(container, call[name], [3, level, number]);
const onSocket = (number) => answer(container, call.ioctl, [3, number]);

describe("the container's filter: what is for a network's administrator", () => {
	const [IP, TCP, IPV6] = [0, 6, 41];

	it('refuses the options of a socket for packet filters, IPsec policy and the repair mode, to set and to read', () => {
		const administrators = [
			[IP, 16], [IP, 17], // IPsec policy
			[IP, 64], [IP, 65], [IP, 66], [IP, 67], // iptables
			[IP, 80], [IP, 83], // connection tracking, IP sets
			[IP, 96], [IP, 97], [IP, 128], [IP, 129], // arptables, ebtables
			[IP, 200], [IP, 212], [IP, 1152], [IP, 1153], // multicast routing, IPVS
			[IPV6, 34], [IPV6, 35], // IPsec policy
			[IPV6, 64], [IPV6, 65], [IPV6, 68], [IPV6, 69], // ip6tables
			[IPV6, 80], [IPV6, 200], [IPV6, 212],
			[TCP, 19], // the repair mode
		];
		for (const [level, number] of administrators) {
			assert.equal(option('setsockopt', level, number), refused(EPERM), `setting ${level}/${number}`);
			assert.equal(option('getsockopt', level, number), refused(EPERM), `reading ${level}/${number}`);
		}
	});

	it('leaves the options a program sets on its own sockets', () => {
		const ordinary = [
			[IP, 1], [IP, 2], [IP, 8], [IP, 10], [IP, 11], [IP, 13], [IP, 15], [IP, 24], [IP, 32], [IP, 33], [IP, 34],
			[IP, 35], [IP, 42], [IP, 51], [IP, 52], [IP, 63],
			[IPV6, 16], [IPV6, 17], [IPV6, 20], [IPV6, 23], [IPV6, 25], [IPV6, 26], [IPV6, 33], [IPV6, 49], [IPV6, 51],
			[IPV6, 62], [IPV6, 63],
			// Among ip6tables' numbers: a packet's traffic class, which Chrome sets for QUIC and WebRTC.
			[IPV6, 66], [IPV6, 67], [IPV6, 70], [IPV6, 72], [IPV6, 73], [IPV6, 74], [IPV6, 76], [IPV6, 77], [IPV6, 78],
			[IPV6, 79],
			[TCP, 1], [TCP, 4], [TCP, 5], [TCP, 6], [TCP, 11], [TCP, 12], [TCP, 13], [TCP, 18], [TCP, 23], [TCP, 25],
			[TCP, 30],
			// The socket's own level, and UDP's: not looked at.
			[1, 2], [1, 4], [1, 7], [1, 8], [1, 9], [1, 15], [1, 64], [17, 1], [17, 102], [17, 103],
		];
		for (const [level, number] of ordinary) {
			assert.equal(option('setsockopt', level, number), ALLOWED, `setting ${level}/${number}`);
			assert.equal(option('getsockopt', level, number), ALLOWED, `reading ${level}/${number}`);
		}
	});

	it('of the calls on a socket about networks, allows the ones that only ask, and no other', () => {
		const allowed = [];
		for (let number = 0x8900; number <= 0x89ff; number++) {
			const said = onSocket(number);
			if (said === ALLOWED) allowed.push(number);
			else assert.equal(said, refused(EPERM), `0x${number.toString(16)}`);
		}
		assert.deepEqual(
			allowed.map((number) => `0x${number.toString(16)}`),
			[
				'0x8901', '0x8902', '0x8903', '0x8904', // who gets a socket's signals
				'0x8905', '0x8906', '0x8907', // urgent data next, when the last packet came
				'0x8910', '0x8912', '0x8913', // an interface's name, the list of them, flags
				'0x8915', '0x8917', '0x8919', '0x891b', // addresses
				'0x891d', '0x8921', '0x8927', '0x8933', // metric, largest packet, hardware address, number
				'0x8942', '0x894b', '0x8970', // queue length, TCP data not sent yet, memory map
			],
		);
	});

	it('so not the ones that change a device, an address or a route, or make a bridge, a VLAN or a tunnel', () => {
		const changing = {
			'a route': 0x890b, "an interface's flags": 0x8914, 'its address': 0x8916, 'its largest packet': 0x8922,
			'its name': 0x8923, 'its hardware address': 0x8924, 'a neighbour': 0x8955, ethtool: 0x8946, 'a VLAN': 0x8983,
			'a bridge': 0x89a0, "a bridge's port": 0x89a2, "the bridge's older call": 0x8940, 'a tunnel': 0x89f1,
			"the socket's network as a file": 0x894c, "a protocol's own": 0x89e0,
		};
		for (const [what, number] of Object.entries(changing)) assert.equal(onSocket(number), refused(EPERM), what);
	});

	it('leaves every other call on a file or a socket', () => {
		// Bytes to read, blocking or not, a terminal's settings, a wireless name, and the newer "when the last packet came".
		for (const number of [0x541b, 0x5421, 0x5401, 0x5413, 0x8b01, 0x8800, 0x8a00, 0x80108906, 0x80108907]) {
			assert.equal(onSocket(number), ALLOWED, `0x${number.toString(16)}`);
		}
	});

	it('goes by the half of an argument that the kernel goes by', () => {
		// Level, option and the call's number are 32 bits to the kernel: what a program puts above them changes nothing.
		const above = 0x7_0000_0000n;
		assert.equal(answer(container, call.setsockopt, [3, above, above + 64n]), refused(EPERM));
		assert.equal(answer(container, call.getsockopt, [3, above + 41n, above + 35n]), refused(EPERM));
		assert.equal(answer(container, call.setsockopt, [3, above + 6n, above + 19n]), refused(EPERM));
		assert.equal(answer(container, call.ioctl, [3, above + 0x8914n]), refused(EPERM));
		assert.equal(answer(container, call.ioctl, [3, above + 0x8912n]), ALLOWED);
		assert.equal(answer(container, call.setsockopt, [3, above, above + 1n]), ALLOWED);
	});
});

describe("the container's filter: the rest", () => {
	const [UNIX, IPV4, IPV6, NETLINK, PACKET] = [1, 2, 10, 16, 17];
	const NEW = { mount: 0x20000, user: 0x10000000, process: 0x20000000, network: 0x40000000 };

	it('allows the sockets a program here needs, and no other kind', () => {
		const socket = (family, type, protocol) => answer(container, call.socket, [family, type, protocol]);
		// The last two: a UDP socket that does not block and closes on exec, and the one the kernel tells of devices on.
		const needed = [[UNIX, 1, 0], [UNIX, 5, 0], [IPV4, 1, 0], [IPV4, 2, 0], [IPV6, 1, 0], [IPV6, 2 | 0x80800, 0], [NETLINK, 3, 15]];
		for (const kind of needed) assert.equal(socket(...kind), ALLOWED, kind.join('/'));
		assert.equal(socket(IPV4, 3, 1), refused(EPERM), 'a raw socket');
		// Routes and traffic control, IPsec and nftables over netlink, packets as they are, IPsec's older kind, ALG, XDP.
		const others = [[NETLINK, 3, 0], [NETLINK, 3, 6], [NETLINK, 3, 12], [PACKET, 3, 0], [15, 3, 2], [38, 5, 0], [44, 3, 0]];
		for (const kind of others) assert.equal(socket(...kind), refused(EAFNOSUPPORT), kind.join('/'));
		assert.equal(answer(container, call.socketpair, [UNIX, 1, 0]), ALLOWED);
		assert.equal(answer(container, call.socketpair, [IPV4, 1, 0]), refused(EAFNOSUPPORT));
	});

	it('of the internet, allows TCP on a stream and UDP on a datagram socket, and no other protocol', () => {
		const socket = (family, type, protocol) => answer(container, call.socket, [family, type, protocol]);
		const [STREAM, DATAGRAM, TCP, UDP] = [1, 2, 6, 17];
		const others = {
			MPTCP: [STREAM, 262], SCTP: [STREAM, 132], SMC: [STREAM, 256], 'UDP on a stream': [STREAM, UDP],
			'UDP-Lite': [DATAGRAM, 136], L2TP: [DATAGRAM, 115], ping: [DATAGRAM, 1], 'ping, IPv6': [DATAGRAM, 58],
			'TCP on a datagram': [DATAGRAM, TCP], 'a number no protocol has': [STREAM, 263], 'the last number': [DATAGRAM, 0xffffffff],
		};
		for (const family of [IPV4, IPV6]) {
			// Plain, not blocking, closed on exec, and both.
			for (const flags of [0, 0x800, 0x80000, 0x80800]) {
				for (const [type, own] of [[STREAM, TCP], [DATAGRAM, UDP]]) {
					assert.equal(socket(family, type | flags, 0), ALLOWED, `${family}/${type}, left to the kind of socket`);
					assert.equal(socket(family, type | flags, own), ALLOWED, `${family}/${type}/${own}`);
				}
				for (const [what, [type, protocol]] of Object.entries(others)) {
					assert.equal(socket(family, type | flags, protocol), refused(EPROTONOSUPPORT), `${what}: ${family}/${type}/${protocol}`);
				}
			}
		}
		// The protocol is 32 bits to the kernel: what a program puts above them changes nothing.
		const above = 0x7_0000_0000n;
		assert.equal(socket(IPV4, STREAM, above + 6n), ALLOWED);
		assert.equal(socket(IPV6, DATAGRAM, above), ALLOWED);
		assert.equal(socket(IPV4, STREAM, above + 262n), refused(EPROTONOSUPPORT));
		// A Unix socket's protocol is not looked at, and the kernel has one only.
		assert.equal(socket(UNIX, STREAM, 1), ALLOWED);
	});

	it("allows the three namespaces Chrome's sandbox is made of, and no other", () => {
		assert.equal(answer(container, call.unshare, [NEW.user]), ALLOWED);
		assert.equal(answer(container, call.unshare, [NEW.network]), refused(EPERM));
		assert.equal(answer(container, call.unshare, [NEW.user | NEW.mount]), refused(EPERM));
		assert.equal(answer(container, call.clone, [NEW.user | NEW.process | NEW.network | 17]), ALLOWED);
		assert.equal(answer(container, call.clone, [NEW.user | NEW.mount | 17]), refused(EPERM));
		assert.equal(answer(container, call.clone3, []), refused(ENOSYS));
	});

	it('refuses what Docker refuses, 32-bit calls and calls newer than it knows', () => {
		// mount, init_module, keyctl, perf_event_open, setns, bpf, io_uring_setup, open_tree
		for (const number of [165, 175, 250, 298, 308, 321, 425, 428]) {
			assert.equal(answer(container, number), refused(EPERM), `call ${number}`);
		}
		assert.equal(answer(container, 0, [], 0x40000003), refused(ENOSYS), 'a 32-bit call');
		assert.equal(answer(container, 0x40000000 + 54), refused(ENOSYS), 'an x32 call');
		assert.equal(answer(container, 467), refused(ENOSYS), 'a newer call');
		for (const number of [0, 1, 2, 9, 59, 202, 257, 466]) assert.equal(answer(container, number), ALLOWED, `call ${number}`);
	});
});

describe('the filter on top for the proxy and the MCP server', () => {
	it('refuses every namespace, and nothing else', () => {
		assert.equal(answer(noNamespaces, call.clone, [17]), ALLOWED);
		for (const flag of [0x20000, 0x2000000, 0x4000000, 0x8000000, 0x10000000, 0x20000000, 0x40000000]) {
			assert.equal(answer(noNamespaces, call.clone, [flag | 17]), refused(EPERM), `clone with ${flag.toString(16)}`);
		}
		assert.equal(answer(noNamespaces, call.unshare, [0x10000000]), refused(EPERM));
		assert.equal(answer(noNamespaces, call.clone3, []), refused(ENOSYS));
		assert.equal(answer(noNamespaces, call.setsockopt, [3, 0, 64]), ALLOWED, 'that is for the filter under it');
	});
});
