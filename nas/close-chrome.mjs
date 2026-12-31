// Asks Chrome to close, as its own menu does. Chrome writes cookies and what
// sites store to the profile every half minute, and the rest when it closes.
// start.sh runs this before it ends the container or restarts Chrome.
//
// Over Chrome's control port, because no signal does both of these (tried):
// save everything, and ask nobody. After SIGTERM Chrome is gone before its
// cookies are written when the disk is slow. After SIGINT or SIGHUP a page may
// first ask "Leave site?", and Chrome waits for an answer.
//
// The port is the argument. Ends with 0 when Chrome has taken the request, and
// with 1 when it did not within two seconds.
//
// Plain Node, no packages: it runs on the image's own node.
const at = `127.0.0.1:${process.argv[2]}`;
setTimeout(() => process.exit(1), 2_000);
try {
	const answer = await (await fetch(`http://${at}/json/version`)).json();
	// Chrome says the path, and not which machine it is on.
	const ws = new WebSocket(`ws://${at}${new URL(answer.webSocketDebuggerUrl).pathname}`);
	ws.onopen = () => ws.send(JSON.stringify({ id: 1, method: 'Browser.close' }));
	ws.onmessage = () => process.exit(0);
	ws.onclose = () => process.exit(1);
} catch {
	process.exit(1);
}
