// Cobrowser's only way out: Chrome sends every request through this
// proxy (start.sh), which looks the name up itself, refuses any address that
// is not the public internet, and connects to the exact address it checked.
// So nothing Chrome loads (a tab, a frame, a worker, a WebSocket, a page's
// own fetch) reaches the home network this machine sits on, and a name cannot
// change its answer between the check and the connection.
//
// Plain Node, no packages: it runs on the image's own node.
import http from 'node:http';
import net from 'node:net';
import { lookup } from 'node:dns/promises';
import { readFileSync } from 'node:fs';

const PORT = Number(process.env.EGRESS_PROXY_PORT ?? 3128);

// Mirrors mcp/src/public-only.ts. Not listed: ::ffff:0:0/96, because
// BlockList checks plain IPv4 addresses against it too (it matched all of
// them); the IPv4 ranges already cover their IPv6-mapped forms.
const PRIVATE = new net.BlockList();
for (const [n, b] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24],
  ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3],
]) PRIVATE.addSubnet(n, b, 'ipv4');
for (const [n, b] of [
  ['::', 96], ['64:ff9b::', 96], ['64:ff9b:1::', 48], ['2002::', 16],
  ['fc00::', 7], ['fe80::', 10], ['fec0::', 10], ['ff00::', 8],
]) PRIVATE.addSubnet(n, b, 'ipv6');

// Sites never opened: email, money, government, password managers. The list
// is the driver's (mcp/src/blocked-sites.json), plus BLOCKED_SITES from the
// app, comma-separated. Each entry blocks the domain and every name under it.
const lists = JSON.parse(readFileSync(new URL('./mcp/src/blocked-sites.json', import.meta.url), 'utf8'));
const BLOCKED = new Set(
  [...Object.values(lists).filter(Array.isArray).flat(), ...(process.env.BLOCKED_SITES ?? '').split(',')]
    .map((d) => d.trim().toLowerCase().replace(/^\.+|\.+$/g, ''))
    .filter(Boolean)
);

function blockedSite(host) {
  let h = host.toLowerCase().replace(/\.+$/, '');
  for (;;) {
    if (BLOCKED.has(h)) return h;
    const dot = h.indexOf('.');
    if (dot < 0) return undefined;
    h = h.slice(dot + 1);
  }
}

function isPublic(ip) {
  const family = net.isIP(ip);
  if (family === 4) return !PRIVATE.check(ip, 'ipv4');
  if (family === 6) return !PRIVATE.check(ip, 'ipv6');
  return false;
}

/** The addresses to connect to for `host`, IPv4 first: all public, or an Error. */
async function resolvePublic(host) {
  const bare = host.replace(/^\[|\]$/g, '');
  const blocked = blockedSite(bare);
  if (blocked) throw new Error(`${blocked} is a blocked site`);
  if (net.isIP(bare)) {
    if (isPublic(bare)) return [bare];
    throw new Error(`${bare} is not a public address`);
  }
  const addrs = await lookup(bare, { all: true, verbatim: true });
  const bad = addrs.find((a) => !isPublic(a.address));
  if (bad) throw new Error(`${bare} resolves to ${bad.address}, not a public address`);
  if (!addrs.length) throw new Error(`${bare} does not resolve`);
  return addrs.sort((a, b) => a.family - b.family).map((a) => a.address);
}

/**
 * A socket to one of `ips`, the checked addresses and no others. They race,
 * each started 250 ms after the one before and none given up early: the
 * first to connect wins and the rest are closed, and it fails only when all
 * have. (An unreachable IPv6 address fails at once; a slow IPv4 one still
 * gets the system's full wait.)
 *
 * The socket it gives keeps its error handler. An error on a socket that has
 * none ends the proxy, and Node's http client takes its own away again after
 * some answers.
 */
function connectFirst(ips, port) {
  return new Promise((resolve, reject) => {
    const socks = [];
    const timers = [];
    let failed = 0;
    let won = false;
    let lastErr;
    ips.forEach((ip, i) => {
      timers.push(
        setTimeout(() => {
          if (won) return;
          const sock = net.connect({ host: ip, port });
          socks.push(sock);
          sock.once('connect', () => {
            if (won) return sock.destroy();
            won = true;
            timers.forEach(clearTimeout);
            for (const other of socks) if (other !== sock) other.destroy();
            resolve(sock);
          });
          sock.once('error', (err) => {
            lastErr = err;
            if (!won && ++failed === ips.length) reject(lastErr);
          });
        }, i * 250)
      );
    });
  });
}

const log = (msg) => console.log(`[egress] ${msg}`);

const server = http.createServer(async (req, res) => {
  // A plain http:// request, sent with its full address.
  let url;
  try {
    url = new URL(req.url);
    if (url.protocol !== 'http:') throw new Error('only http here');
  } catch {
    res.writeHead(400).end('Bad request');
    return;
  }
  let ips;
  try {
    ips = await resolvePublic(url.hostname);
  } catch (err) {
    log(`refused ${url.host}: ${err.message}`);
    res.writeHead(403, { 'content-type': 'text/plain' }).end(`Refused by Cobrowser: ${err.message}`);
    return;
  }
  let sock;
  try {
    sock = await connectFirst(ips, Number(url.port || 80));
  } catch {
    res.writeHead(502).end('Could not connect');
    return;
  }
  // The browser left while this connected.
  if (res.destroyed) {
    sock.destroy();
    return;
  }
  const headers = { ...req.headers };
  // About the browser's connection to this proxy, not the one to the site.
  delete headers.connection;
  delete headers['proxy-connection'];
  delete headers['proxy-authorization'];
  let answered = false;
  // No `agent: false` here: with it Node ignores createConnection and connects
  // to localhost:80 itself, past the check above.
  const upstream = http.request(
    { createConnection: () => sock, method: req.method, path: url.pathname + url.search, headers, setHost: false },
    (up) => {
      answered = true;
      // A status or header that Node will not send on (`HTTP/1.1 000`) throws
      // here. That ends this one request, not the proxy.
      try {
        res.writeHead(up.statusCode ?? 502, up.headers);
      } catch {
        res.destroy();
        return;
      }
      up.pipe(res);
      // The site hung up before its answer was whole: the browser has to see
      // that, not wait for the rest.
      up.on('close', () => up.complete || res.destroy());
    }
  );
  // Whichever side goes first takes the other with it: a site that fails, or
  // hangs up without an answer, and a browser that left.
  upstream.on('error', () => res.destroy());
  upstream.on('close', () => answered || res.destroy());
  res.on('close', () => upstream.destroy());
  req.pipe(upstream);
});

// https:// and ws(s):// come as CONNECT host:port; the TLS inside is Chrome's own.
server.on('connect', async (req, client, head) => {
  // Chrome may drop this connection at any moment: before the site is reached,
  // or right after a refusal, as it does when it closes. Node leaves the
  // socket without an error handler here, so it gets one before anything else.
  client.on('error', () => client.destroy());
  const m = /^(\[[^\]]+\]|[^:]+):(\d+)$/.exec(req.url ?? '');
  if (!m || Number(m[2]) > 65535) {
    client.end('HTTP/1.1 400 Bad Request\r\n\r\n');
    return;
  }
  let upstream;
  try {
    upstream = await connectFirst(await resolvePublic(m[1]), Number(m[2]));
  } catch (err) {
    log(`refused ${req.url}: ${err.message}`);
    client.end('HTTP/1.1 403 Forbidden\r\n\r\n');
    return;
  }
  // The browser left while this connected.
  if (client.destroyed) {
    upstream.destroy();
    return;
  }
  client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
  if (head?.length) upstream.write(head);
  upstream.pipe(client);
  client.pipe(upstream);
  upstream.on('error', () => client.destroy());
  client.on('error', () => upstream.destroy());
});

server.listen(PORT, '127.0.0.1', () => log(`listening on 127.0.0.1:${PORT}`));
