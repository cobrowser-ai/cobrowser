// Writes the filters of system calls that start.sh puts on what runs in this
// container, as the raw programs the kernel takes (setpriv --seccomp-filter):
//
//   node syscall-filter.mjs <directory>
//
// The image's build runs it, and gets container.bpf and no-namespaces.bpf.
//
// Chrome's sandbox puts each page's process in namespaces of its own: no
// files, no network, no other processes. Docker's own filter refuses to make
// those, and the app's YAML can only take that filter off as a whole
// (security_opt: seccomp=unconfined). container.bpf goes on in its place,
// before anything else runs:
//
// - What Docker refuses is refused again: its default profile in 29.1.3, for
//   the capabilities a container has by default. The two were compared for
//   every call, and differ in what is said here only.
// - All but the three namespaces Chrome's sandbox is made of: user, process
//   and network. Not the others, nor the calls that enter one or mount
//   anything in it.
// - Sockets are Unix, TCP and UDP ones, and the one on which the kernel tells
//   of devices that come and go. Whoever makes a network of their own is its
//   administrator, and that opens parts of the kernel that have had holes for
//   just this: traffic control, IPsec, nftables. All of those are spoken to
//   through sockets of other kinds, which nothing here opens.
//   Chrome asks for two of those other kinds. Without the one for devices its
//   dialog for a passkey or a security key never comes up, so it gets that
//   one. The one for its list of networks is the one for traffic control too,
//   so that stays shut, and start.sh gives Chrome a flag for what it lacks.
// - A socket of the internet is for TCP or UDP, and for no other protocol that
//   the same two kinds of socket can ask for: MPTCP, SCTP, UDP-Lite, L2TP,
//   ICMP's ping. For one it does not have, the kernel looks for a module to
//   load, whoever asks. Nothing here asks for another (tried), and Docker's
//   filter lets them all pass.
// - An administrator has older doors too, on a socket that is allowed: options
//   of a socket (setsockopt, getsockopt) for packet filters (iptables and its
//   kin, IPVS), for IPsec policy and for TCP's repair mode, and calls on a
//   socket (ioctl) that change a network's devices, addresses and routes, or
//   make a bridge, a VLAN or a tunnel. In this container's own network the
//   kernel refused those to Chrome's user already, in a network of its own it
//   got through (tried). Now the answer is the same in both. Of the calls on
//   a socket about networks, the ones a program finds an interface's name,
//   number or address with stay.
// - Only 64-bit calls, and none newer than Docker's profile knows.
//
// no-namespaces.bpf goes on top of it for the egress proxy and the MCP server,
// which need no namespace.
//
// Plain Node, no packages: it runs on the image's own node.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

const EPERM = 1;
const ENOSYS = 38;
const EPROTONOSUPPORT = 93;
const EAFNOSUPPORT = 97;

/** What Docker refuses whatever the arguments, with each call's number on x86-64. */
const REFUSED = {
	syslog: 103, uselib: 134, ustat: 136, sysfs: 139, vhangup: 153, pivot_root: 155, _sysctl: 156, acct: 163,
	settimeofday: 164, mount: 165, umount2: 166, swapon: 167, swapoff: 168, reboot: 169, sethostname: 170,
	setdomainname: 171, iopl: 172, ioperm: 173, create_module: 174, init_module: 175, delete_module: 176,
	get_kernel_syms: 177, query_module: 178, quotactl: 179, nfsservctl: 180, getpmsg: 181, putpmsg: 182,
	afs_syscall: 183, tuxcall: 184, security: 185, lookup_dcookie: 212, clock_settime: 227, vserver: 236, mbind: 237,
	set_mempolicy: 238, get_mempolicy: 239, kexec_load: 246, add_key: 248, request_key: 249, keyctl: 250,
	migrate_pages: 256, move_pages: 279, perf_event_open: 298, fanotify_init: 300, open_by_handle_at: 304, setns: 308,
	kcmp: 312, finit_module: 313, kexec_file_load: 320, bpf: 321, userfaultfd: 323, uprobe: 336,
	io_uring_setup: 425, io_uring_enter: 426, io_uring_register: 427, open_tree: 428, move_mount: 429, fsopen: 430,
	fsconfig: 431, fsmount: 432, fspick: 433, pidfd_getfd: 438, process_madvise: 440, mount_setattr: 442,
	quotactl_fd: 443, set_mempolicy_home_node: 450, lsm_get_self_attr: 459, lsm_set_self_attr: 460,
	lsm_list_modules: 461,
};
/** The newest call Docker's profile knows (removexattrat): anything after it does not exist, as far as programs here can tell. */
const NEWEST = 466;
const IOCTL = 16;
const SOCKET = 41;
const SOCKETPAIR = 53;
const SETSOCKOPT = 54;
const GETSOCKOPT = 55;
const CLONE = 56;
const PERSONALITY = 135;
const UNSHARE = 272;
/** Takes its flags from memory, where a filter cannot look. "No such call" has the C library use clone. */
const CLONE3 = 435;

/** The flags for a new namespace, in clone and unshare. */
const NEW = { mount: 0x20000, cgroup: 0x2000000, uts: 0x4000000, ipc: 0x8000000, user: 0x10000000, process: 0x20000000, network: 0x40000000 };
const NOT_FOR_CHROME = NEW.mount | NEW.cgroup | NEW.uts | NEW.ipc;
const ANY = NOT_FOR_CHROME | NEW.user | NEW.process | NEW.network;

const [UNIX, IPV4, IPV6, NETLINK] = [1, 2, 10, 16];
const [STREAM, DATAGRAM] = [1, 2];
const [TCP, UDP] = [6, 17];
/** Of the sockets to the kernel itself (netlink), the one it tells of devices on. */
const DEVICES = 15;

/**
 * The options of a socket that are for a network's administrator, by the level they are asked at. IPsec policy for one
 * socket: 16 and 17 in IPv4, 34 and 35 in IPv6. Packet filters and multicast routing take the numbers after the
 * protocol's own: from 64 in IPv4 (iptables 64, arptables 96, ebtables 128, routing 200, IPVS 1152), whose own end
 * at 52. IPv6 has options of its own among ip6tables' numbers (66 and 67, a packet's traffic class, and on to 78), so
 * there it is ip6tables' four, and all from 80. In TCP it is the repair mode (19), which the other repair options need.
 */
const ADMINISTRATORS_OPTIONS = [
	{ level: 0, options: [16, 17], after: 63 },
	{ level: 41, options: [34, 35, 64, 65, 68, 69], after: 79 },
	{ level: 6, options: [19] },
];
/**
 * Calls on a socket about networks have the numbers 0x8900 to 0x89ff. These stay, and change nothing there: who gets
 * a socket's signals (01 to 04), whether urgent data is next (05), when the last packet came (06, 07), an interface's
 * name (10), the list of them (12), and of one its flags (13), addresses (15, 17, 19, 1b), metric (1d), largest packet
 * (21), hardware address (27), number (33), queue length (42) and memory map (70), and how much of a TCP socket's data
 * is not sent yet (4b). Not a number that asks or changes by what is in memory, where a filter cannot look: ethtool
 * (46), VLANs (82, 83), the bridge's older call (40), a device's own (f0 to ff). Nor the few more that only ask, about
 * a neighbour, a bond or a device's clock: nothing here asks.
 */
const ASKING = [
	0x8901, 0x8902, 0x8903, 0x8904, 0x8905, 0x8906, 0x8907, 0x8910, 0x8912, 0x8913, 0x8915, 0x8917, 0x8919, 0x891b,
	0x891d, 0x8921, 0x8927, 0x8933, 0x8942, 0x894b, 0x8970,
];

// The kernel's instructions, each [code, steps when true, steps when false, value]. A filter works on one value at a
// time, loaded from what it is told of the call: the number at 0, the kind of processor at 4, the arguments from 16.
const load = (at) => [0x20, 0, 0, at];
const argument = (n) => load(16 + 8 * n);
const only = (bits) => [0x54, 0, 0, bits];
const answer = (what) => [0x06, 0, 0, what];
const allow = answer(0x7fff0000);
const refuse = (error) => answer(0x50000 | error);
const JUMP = { is: 0x15, over: 0x25, has: 0x45 };
/** When the value loaded last `is` k, is `over` k or `has` one of its bits: `then`, which ends in an answer. */
const when = (test, k, then) => [[JUMP[test], 0, then.length, k >>> 0], ...then];
const X86_64 = 0xc000003e;

// A stream is for TCP and a datagram for UDP, named or left to the kind of socket (0). "Protocol not supported" is
// what a kernel without the others says.
const protocol = (own) => [argument(2), ...when('is', 0, [allow]), ...when('is', own, [allow]), refuse(EPROTONOSUPPORT)];
const tcpOrUdp = [argument(1), only(0xf), ...when('is', STREAM, protocol(TCP)), ...when('is', DATAGRAM, protocol(UDP)), refuse(EPERM)];
// "Not permitted" is what the kernel itself says to whoever is not the administrator.
const options = [
	argument(1),
	...ADMINISTRATORS_OPTIONS.flatMap(({ level, options, after }) =>
		when('is', level, [
			argument(2),
			...options.flatMap((option) => when('is', option, [refuse(EPERM)])),
			...(after === undefined ? [] : when('over', after, [refuse(EPERM)])),
			allow,
		]),
	),
	allow,
];
const onNetworks = [
	argument(1),
	only(0xffffff00),
	...when('is', 0x8900, [argument(1), ...ASKING.flatMap((call) => when('is', call, [allow])), refuse(EPERM)]),
	allow,
];

const container = [
	load(4),
	[JUMP.is, 1, 0, X86_64],
	refuse(ENOSYS),
	load(0),
	...when('over', NEWEST, [refuse(ENOSYS)]),
	...Object.values(REFUSED).flatMap((call) => when('is', call, [refuse(EPERM)])),
	...when('is', CLONE3, [refuse(ENOSYS)]),
	...when('is', CLONE, [argument(0), ...when('has', NOT_FOR_CHROME, [refuse(EPERM)]), allow]),
	// Chrome asks for a user namespace this way first, to see whether it may.
	...when('is', UNSHARE, [argument(0), ...when('is', NEW.user, [allow]), refuse(EPERM)]),
	...when('is', SOCKET, [
		argument(0),
		...when('is', UNIX, [allow]),
		...when('is', IPV4, tcpOrUdp),
		...when('is', IPV6, tcpOrUdp),
		...when('is', NETLINK, [argument(2), ...when('is', DEVICES, [allow]), refuse(EAFNOSUPPORT)]),
		refuse(EAFNOSUPPORT),
	]),
	...when('is', SOCKETPAIR, [argument(0), ...when('is', UNIX, [allow]), refuse(EAFNOSUPPORT)]),
	...when('is', SETSOCKOPT, options),
	...when('is', GETSOCKOPT, options),
	...when('is', IOCTL, onNetworks),
	// As Docker: Linux as usual, or as an older one, and asking which it is.
	...when('is', PERSONALITY, [argument(0), ...[0, 8, 0x20000, 0x20008, 0xffffffff].flatMap((kind) => when('is', kind, [allow])), refuse(EPERM)]),
	allow,
];

const noNamespaces = [
	load(0),
	...when('is', CLONE, [argument(0), ...when('has', ANY, [refuse(EPERM)]), allow]),
	...when('is', UNSHARE, [refuse(EPERM)]),
	...when('is', CLONE3, [refuse(ENOSYS)]),
	allow,
];

/** Eight bytes an instruction, as this processor keeps its numbers: 2 for the code, 1 and 1 for the steps, 4 for the value. */
function bytes(program) {
	const out = Buffer.alloc(program.length * 8);
	program.forEach(([code, whenTrue, whenFalse, value], n) => {
		out.writeUInt16LE(code, n * 8);
		out.writeUInt8(whenTrue, n * 8 + 2);
		out.writeUInt8(whenFalse, n * 8 + 3);
		out.writeUInt32LE(value, n * 8 + 4);
	});
	return out;
}

const directory = process.argv[2];
writeFileSync(join(directory, 'container.bpf'), bytes(container));
writeFileSync(join(directory, 'no-namespaces.bpf'), bytes(noNamespaces));
