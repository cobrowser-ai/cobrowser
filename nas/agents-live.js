/**
 * What an agent does, drawn over the browser in noVNC's page: its pointer with
 * its name, a ring where it clicks, and a line under the picture that says
 * what it is at. The Dockerfile loads this after paste.js, whose bar has
 * that line; the server says what there is to draw (mcp/src/live.ts).
 *
 * It is on this page only. Nothing is put in the websites' own pages, which
 * could see it there. Names and reasons are the agents' own words, so they go
 * in as text, never as HTML.
 */
// Its bar has to be there first. The order of the two in the page is not enough: a part of noVNC that
// paste.js loads waits for something, and the page does not hold up the next script for that.
import './paste.js';

const style = document.createElement('style');
style.textContent = `
#agent-layer{position:fixed;overflow:hidden;pointer-events:none;z-index:5}
:root:not(.noVNC_connected) #agent-layer,#agent-layer[hidden]{display:none}
#agent-pointer{position:absolute;left:0;top:0;transition:transform 50ms linear}
#agent-pointer svg{position:absolute;left:-3px;top:-2px;width:26px;height:30px;filter:drop-shadow(0 1px 2px #0008)}
#agent-tag{position:absolute;left:18px;top:24px;max-width:14rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:600 12px/1.4 system-ui,sans-serif;background:#2563eb;color:#fff;border-radius:99px;padding:.1rem .6rem;box-shadow:0 1px 3px #0006}
#agent-pointer.left #agent-tag{left:auto;right:6px}#agent-pointer.above #agent-tag{top:auto;bottom:6px}
.agent-press{position:absolute;width:44px;height:44px;margin:-22px 0 0 -22px;border-radius:50%;border:3px solid #2563eb;box-shadow:0 0 0 2px #fff,inset 0 0 0 2px #fff;animation:agent-press .6s ease-out forwards}
@keyframes agent-press{from{transform:scale(.25);opacity:1}to{transform:scale(1);opacity:0}}
@media (prefers-reduced-motion:reduce){#agent-pointer{transition:none}@keyframes agent-press{from,90%{opacity:1}to{opacity:0}}}
#agent-says{flex:1 1 0;min-width:0;text-align:right;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#agent-says b{font-weight:600}#agent-says i{color:var(--soft)}#agent-says.idle{color:var(--soft)}
#paste-says{flex:none}
/* No room for both: what the agent does goes before the hint, a problem before all. */
@media (max-width:800px){#paste-says:not(.problem):has(~#agent-says:not(:empty)),#paste-says.problem~#agent-says{display:none}#paste-says.problem{flex:1}}
`;
const layer = document.createElement('div');
layer.id = 'agent-layer';
layer.hidden = true;
layer.setAttribute('aria-hidden', 'true');
layer.innerHTML = `<div id="agent-pointer"><svg viewBox="0 0 26 30"><path d="M3 2v21l5.5-5 3.7 8.5 4-1.8-3.7-8.2H20z" fill="#2563eb" stroke="#fff" stroke-width="2" stroke-linejoin="round"/></svg><span id="agent-tag"></span></div>`;
const pointer = layer.firstElementChild;
const tag = pointer.lastElementChild;
const says = document.createElement('span');
says.id = 'agent-says';
document.head.append(style);
document.body.append(layer);
document.querySelector('#paste > .row').append(says);

// The pointer

/** What noVNC draws the screen on. A new one at each connection. */
const picture = () => document.querySelector('#noVNC_container canvas');
let names = {};
/** Where the pointer of the agent in front is on the screen, or null when there is none to draw. */
let spot = null;

/** Puts the layer over the picture, and the pointer where it is in there. */
function place() {
	const canvas = picture();
	// Not scaled, noVNC shows a part of the screen and does not say which.
	const name = spot && names[spot.id];
	layer.hidden = !canvas || !name || canvas.width !== spot.width || canvas.height !== spot.height;
	if (layer.hidden) return null;
	const box = canvas.getBoundingClientRect();
	Object.assign(layer.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px` });
	const x = (spot.x / spot.width) * box.width;
	const y = (spot.y / spot.height) * box.height;
	pointer.style.transform = `translate(${x}px,${y}px)`;
	// Its name stays in the picture.
	pointer.classList.toggle('left', x > box.width - 240);
	pointer.classList.toggle('above', y > box.height - 50);
	tag.textContent = name;
	return { x, y };
}

function press() {
	const at = place();
	if (!at) return;
	const ring = document.createElement('div');
	ring.className = 'agent-press';
	ring.style.left = `${at.x}px`;
	ring.style.top = `${at.y}px`;
	ring.addEventListener('animationend', () => ring.remove());
	layer.append(ring);
}

// The picture changes size with the window, and with the list of agents beside it.
const sizes = new ResizeObserver(place);
sizes.observe(document.documentElement);
const container = document.getElementById('noVNC_container');
if (container) {
	sizes.observe(container);
	new MutationObserver(() => {
		const canvas = picture();
		if (canvas) sizes.observe(canvas);
	}).observe(container, { childList: true, subtree: true });
}

// The line under it

const first = (text) => text.charAt(0).toUpperCase() + text.slice(1);
function part(name, text) {
	const e = document.createElement(name);
	e.textContent = text;
	return e;
}
function tell(agent) {
	says.className = agent && !agent.running ? 'idle' : '';
	if (!agent) {
		says.replaceChildren();
		says.title = '';
		return;
	}
	const parts = [part('b', agent.name), ': '];
	if (agent.need) parts.push('waits for you: ', part('i', `“${agent.need}”`));
	else {
		parts.push(agent.running ? first(agent.what) : `Last: ${agent.what}`);
		if (agent.why) parts.push(' ', part('i', `“${agent.why}”`));
	}
	says.replaceChildren(...parts);
	says.title = says.textContent; // all of it, when it is cut off
}

// From the server

let stream = null;
let retry;
function connect() {
	clearTimeout(retry);
	stream?.close();
	stream = null;
	// A page nobody looks at takes no connection: a browser has few for one site.
	if (document.visibilityState !== 'visible') return;
	const mine = (stream = new EventSource('/live'));
	mine.addEventListener('view', (e) => {
		const view = JSON.parse(e.data);
		names = view.names;
		spot = view.pointer && { id: view.front, ...view.pointer };
		place();
		tell(view.agent);
	});
	mine.addEventListener('move', (e) => {
		spot = JSON.parse(e.data);
		place();
	});
	mine.addEventListener('press', (e) => {
		if (JSON.parse(e.data).id === spot?.id) press();
	});
	mine.onerror = () => {
		// What it last said may no longer be so.
		spot = null;
		place();
		tell(null);
		// The browser tries again by itself, but not after an answer such as a proxy's "bad gateway".
		if (mine === stream && mine.readyState === EventSource.CLOSED) retry = setTimeout(connect, 5000);
	};
}
document.addEventListener('visibilitychange', connect);
connect();
