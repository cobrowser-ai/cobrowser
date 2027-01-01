/**
 * Pasting from the user's own device into the browser, in noVNC's page: a
 * Paste button in a bar under the picture, and Ctrl+V (Cmd+V on a Mac). The
 * Dockerfile loads this before noVNC's own script.
 *
 * A paste puts the text on the browser's clipboard and presses Ctrl+V there,
 * so the page gets a real paste, wherever its cursor is. The user's clipboard
 * is read only when they ask for a paste. The browser's clipboard is emptied
 * right after, so a password does not stay there. When this page is closed
 * before that, the clipboard bridge does it (chrome-common.sh, 2c).
 *
 * Not when an agent was the last to click, or its tab was put in front since the
 * user's last click: the cursor may then be in a field the user did not choose, and a password in a plain field is one an agent
 * can read. The user clicks the field first.
 */
import UI from './app/ui.js';
import RFB from './core/rfb.js';

const CONTROL = 0xffe3;
const CONTROL_RIGHT = 0xffe4;
const V = 0x0076;
/** From the text to Ctrl+V: a small bridge puts it on Chrome's clipboard first (chrome-common.sh, 2c). */
const SETTLE_MS = 250;
/** And this much more for each character: 100,000 of them took up to 400 ms, and Ctrl+V before that pastes the text before. */
const SETTLE_MS_EACH = 1 / 200;
/** From Ctrl+V to emptying the browser's clipboard: a busy page has to have read it. */
const EMPTY_MS = 3000;

const mac = /Mac|iPhone|iPad/.test(navigator.platform);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The VNC server passes a text's bytes on as they are and Chrome reads them as
// UTF-8, but noVNC sends Latin-1, with a ? for the rest. So noVNC gets one
// character per UTF-8 byte. Its own clipboard panel goes through here as well.
const plainPaste = RFB.prototype.clipboardPasteFrom;
RFB.prototype.clipboardPasteFrom = function (text) {
	let bytes = '';
	for (const b of new TextEncoder().encode(text.replace(/\r\n?/g, '\n'))) bytes += String.fromCharCode(b);
	plainPaste.call(this, bytes);
};
const plainReceive = UI.clipboardReceive;
UI.clipboardReceive = (e) => {
	let { text } = e.detail;
	try {
		text = new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(text, (c) => c.charCodeAt(0)));
	} catch {
		// not UTF-8: as noVNC read it
	}
	plainReceive({ detail: { text } });
};

// The bar

const style = document.createElement('style');
style.textContent = `
/* As on the user's page: mcp/src/colours.ts. */
#paste{color-scheme:light dark;--page:#f4f4f2;--ink:#1d1d1b;--soft:#444;--line:#ccc;--strong:#1d1d1b;--on-strong:#fff;--quiet:#e4e4e0;--bad:#a40000}
@media (prefers-color-scheme:dark){#paste{--page:#15171c;--ink:#eceff6;--soft:#bcc1cc;--line:#434957;--strong:#eceff6;--on-strong:#15171c;--quiet:#363b47;--bad:#ff8f85}}
body{display:flex;flex-direction:column}
#noVNC_container{flex:1 1 0;height:auto;min-height:0}
#paste{display:none;flex:none;font:14px/1.4 system-ui,sans-serif;background:var(--page);color:var(--ink);border-top:1px solid var(--line);padding:.25rem .5rem max(.25rem,env(safe-area-inset-bottom));touch-action:manipulation}
.noVNC_connected #paste{display:block}
#paste .row{display:flex;align-items:center;gap:.6rem}
#paste button{font:inherit;padding:.35rem .9rem;border:0;border-radius:6px;background:var(--strong);color:var(--on-strong);cursor:pointer;flex:none}
#paste button.plain{background:var(--quiet);color:var(--ink)}#paste #paste-now{padding:.2rem .7rem}
#paste-says{color:var(--soft)}
#paste button:disabled{opacity:.5}
#paste .problem{color:var(--bad);font-weight:600}
/* The box has a Paste of its own; under it only what went wrong. */
#paste.open :is(#paste-now,#paste-says:not(.problem)){display:none}
#paste form{margin:.25rem 0}#paste form[hidden]{display:none}
#paste textarea{display:block;box-sizing:border-box;width:100%;font:16px/1.4 system-ui,sans-serif;margin:.25rem 0 .4rem}
`;
const bar = document.createElement('div');
bar.id = 'paste';
bar.innerHTML = `<form id="paste-form" hidden><label for="paste-text">Your device did not hand over its clipboard. Paste the text here:</label>
<textarea id="paste-text" rows="2" autocomplete="off" autocapitalize="off" spellcheck="false"></textarea>
<div class="row"><button>Paste into the browser</button><button type="button" class="plain" id="paste-cancel">Cancel</button></div></form>
<div class="row"><button type="button" class="plain" id="paste-now">Paste</button><span id="paste-says" role="status"></span></div>`;
document.head.append(style);
document.body.append(bar);
const $ = (id) => document.getElementById(id);

/** Goes on from the button's own word. */
const HINT = `into the field you ${matchMedia('(any-pointer: fine)').matches ? `clicked, or press ${mac ? '⌘V' : 'Ctrl+V'}` : 'tapped'}`;
let hintTimer;
function say(text, problem = false) {
	clearTimeout(hintTimer);
	$('paste-says').textContent = text;
	$('paste-says').className = problem ? 'problem' : '';
	if (text !== HINT) hintTimer = setTimeout(() => say(HINT), problem ? 8000 : 2000);
}
say(HINT);

// Pasting

/** When the user last chose where the cursor is, by a click or a key in the browser. */
let placedAt = -Infinity;
let busy = false;
let emptyTimer;
/** Keys pressed while a paste is on its way, such as an Enter right after it: they go after it. */
let queue = [];
/** The user holds Ctrl, or Cmd, and a paste's Ctrl is to come up with it. */
let ctrlDown = false;
const cmdDown = new Set();
let pasteCtrlDown = false;

/** Whether an agent did something in the browser after the user last clicked or typed there. */
async function agentWasLast() {
	const res = await fetch('/cursor', { cache: 'no-store' });
	if (!res.ok) throw new Error(`${res.status}`);
	const { agent } = await res.json();
	return agent !== null && performance.now() - agent > placedAt;
}

/** Says whether it was pasted. */
async function paste(text) {
	const rfb = UI.rfb;
	if (busy) return false;
	if (!rfb || !UI.connected) return say('The browser is not connected.', true), false;
	if (!text) return say('There is no text on your clipboard.', true), false;
	busy = true;
	$('paste-now').disabled = true;
	clearTimeout(emptyTimer);
	let done = false;
	try {
		// The text counts as the user at work, so from here on no agent moves the cursor: asked after it, not before.
		rfb.clipboardPasteFrom(text);
		await sleep(SETTLE_MS + text.length * SETTLE_MS_EACH);
		const agent = await agentWasLast();
		if (rfb !== UI.rfb || !UI.connected) {
			say('The connection was lost. Try again.', true);
		} else if (agent) {
			say('An agent may have moved the cursor. Click the field, then paste again.', true);
		} else {
			rfb.sendKey(CONTROL, 'ControlLeft', true);
			rfb.sendKey(V, 'KeyV', true);
			rfb.sendKey(V, 'KeyV', false);
			if (ctrlDown || cmdDown.size) pasteCtrlDown = true;
			else rfb.sendKey(CONTROL, 'ControlLeft', false);
			say('Pasted.');
			done = true;
		}
	} catch {
		say('No answer from the server, so nothing was pasted. Try again.', true);
	}
	// A space, since the VNC server does nothing with an empty text.
	emptyTimer = setTimeout(() => UI.connected && UI.rfb?.clipboardPasteFrom(' '), done ? EMPTY_MS : 0);
	busy = false;
	$('paste-now').disabled = false;
	const keys = queue;
	queue = [];
	// Not pasted: an Enter meant to follow it would send an empty form.
	for (const e of keys) if (done || e.type === 'keyup') e.target.dispatchEvent(new KeyboardEvent(e.type, e));
	return done;
}

async function pasteClipboard() {
	let text;
	// A page is refused the clipboard while the focus is outside it, such as in the list of agents around this one.
	if (!document.hasFocus()) UI.rfb?.focus({ preventScroll: true });
	try {
		text = await navigator.clipboard.readText();
	} catch {
		// Refused, or a browser or an http: page without it.
		$('paste-form').hidden = false;
		bar.classList.add('open');
		$('paste-text').focus();
		return;
	}
	await paste(text);
}

// The focus stays in the browser, and a phone's keyboard open.
$('paste-now').addEventListener('mousedown', (e) => e.preventDefault());
$('paste-now').addEventListener('click', () => void pasteClipboard());
function closeForm() {
	$('paste-text').value = '';
	$('paste-form').hidden = true;
	bar.classList.remove('open');
	UI.rfb?.focus({ preventScroll: true });
}
$('paste-cancel').addEventListener('click', closeForm);
$('paste-form').addEventListener('submit', async (e) => {
	e.preventDefault();
	if (await paste($('paste-text').value)) closeForm();
});

// Keys. In the capture phase, so before noVNC sees them.

const inBrowser = (e) => e.target instanceof Element && !!e.target.closest('#noVNC_container');
const MODIFIERS = ['Control', 'Shift', 'Alt', 'AltGraph', 'Meta', 'CapsLock'];
/** The last copy was made in the browser itself, so Ctrl+V there is to paste that. Until the user goes elsewhere. */
let copiedThere = false;
let keyPending = false;

/** The letter of a shortcut: as the layout has it, or by its place on a layout without Latin letters. */
function shortcut(e) {
	if (e.altKey || !(e.ctrlKey || (mac && e.metaKey))) return '';
	return /^[a-z]$/i.test(e.key) ? e.key.toLowerCase() : /^Key[A-Z]$/.test(e.code) ? e.code.slice(3).toLowerCase() : '';
}
function hold(e) {
	e.preventDefault();
	e.stopPropagation();
}
/** On a Mac, Cmd does what Ctrl does in the browser, which runs on Linux. noVNC would send Alt. */
function cmd(e, down) {
	if (!mac || !/^Meta(Left|Right)$/.test(e.code)) return false;
	hold(e);
	if (down === cmdDown.has(e.code)) return true;
	if (down) cmdDown.add(e.code);
	else cmdDown.delete(e.code);
	const right = e.code === 'MetaRight';
	UI.rfb?.sendKey(right ? CONTROL_RIGHT : CONTROL, right ? 'ControlRight' : 'ControlLeft', down);
	return true;
}
function releasePasteCtrl() {
	if (!pasteCtrlDown) return;
	pasteCtrlDown = false;
	UI.rfb?.sendKey(CONTROL, 'ControlLeft', false);
}

document.addEventListener('keydown', (e) => {
	if (!inBrowser(e)) return;
	if (busy) {
		hold(e);
		if (!e.repeat) queue.push(e);
		return;
	}
	if (e.key === 'Control') ctrlDown = true;
	if (cmd(e, true)) return;
	const letter = shortcut(e);
	if (letter === 'c' || letter === 'x') {
		copiedThere = true;
		// Not over what was just copied. With nothing selected the pasted text is still there: the bridge ends that.
		clearTimeout(emptyTimer);
	}
	if (letter === 'v' && !copiedThere) {
		// Not prevented: this device's browser goes on to fire `paste`, with the clipboard in it.
		e.stopPropagation();
		if (e.repeat) return e.preventDefault();
		keyPending = true;
		// For one that does not, where no text can be typed.
		setTimeout(() => {
			if (!keyPending) return;
			keyPending = false;
			void pasteClipboard();
		}, 50);
		return;
	}
	if (!MODIFIERS.includes(e.key)) placedAt = performance.now();
}, true);

document.addEventListener('keyup', (e) => {
	if (!inBrowser(e)) return;
	if (busy) {
		hold(e);
		queue.push(e);
		return;
	}
	if (e.key === 'Control') ctrlDown = false;
	cmd(e, false);
	if (!ctrlDown && !cmdDown.size) releasePasteCtrl();
}, true);

document.addEventListener('paste', (e) => {
	if (!inBrowser(e)) return;
	hold(e);
	if (!keyPending && busy) return;
	keyPending = false;
	void paste(e.clipboardData?.getData('text/plain') ?? '');
}, true);

document.addEventListener('pointerdown', (e) => {
	if (inBrowser(e)) placedAt = performance.now();
}, true);

window.addEventListener('blur', () => {
	copiedThere = false;
	ctrlDown = false;
	for (const code of [...cmdDown]) cmd({ code, preventDefault() {}, stopPropagation() {} }, false);
	releasePasteCtrl();
});
