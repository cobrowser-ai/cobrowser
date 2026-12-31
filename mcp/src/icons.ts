/**
 * The icons of the user's pages, as one hidden SVG of symbols that a page puts
 * in once (%%ICONS%%) and uses with <use href="#icon-…">. One symbol per tool,
 * named after it, so an action's icon follows the tool that did it and not
 * the words of its label; and one per state of an agent, for the strip.
 * Lines only, in the text's own colour; always beside words that say the same.
 */

const SHAPES = {
	globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
	page: '<path d="M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6"/>',
	pointer: '<path d="M4 4l7 17 2.5-7.5L21 11zM14 14l6 6"/>',
	keyboard: '<rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10"/>',
	key: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M16 9v3H8M10.5 9.5L8 12l2.5 2.5"/>',
	target: '<circle cx="12" cy="12" r="7"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/>',
	scroll: '<path d="M12 3v18M8 7l4-4 4 4M8 17l4 4 4-4"/>',
	back: '<path d="M19 12H5M11 6l-6 6 6 6"/>',
	camera: '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
	upload: '<path d="M12 15V3M7 8l5-5 5 5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/>',
	person: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.5 3.5-7 8-7s8 2.5 8 7"/>',
	note: '<path d="M4 20h4L19 9l-4-4L4 16zM13 7l4 4"/>',
	working: '<path d="M8 5l11 7-11 7z"/>',
	asks: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.7v.5M12 17h.01"/>',
	needs: '<path d="M12 5v9M12 19h.01"/>',
	done: '<path d="M5 12l5 5 9-10"/>',
	idle: '<path d="M6 12h12"/>'
};

/** The tool, as it is called, and its shape. A tool missing here gets no icon. */
const TOOLS: Record<string, keyof typeof SHAPES> = {
	browser_open: 'globe',
	browser_read: 'page',
	browser_click: 'pointer',
	browser_click_at: 'pointer',
	browser_type: 'keyboard',
	browser_press: 'key',
	browser_hover: 'target',
	browser_scroll: 'scroll',
	browser_back: 'back',
	browser_screenshot: 'camera',
	browser_upload: 'upload',
	browser_upload_url: 'upload',
	ask_user: 'person',
	site_note_add: 'note',
	site_notes: 'note',
	site_note_remove: 'note'
};

/** The agent's state on the strip, as the page's kindOf() says it. */
const STATES = { on: 'working', asks: 'asks', needs: 'needs', done: 'done', idle: 'idle' } as const;

const symbol = (id: string, shape: keyof typeof SHAPES) =>
	`<symbol id="icon-${id}" viewBox="0 0 24 24"><g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${SHAPES[shape]}</g></symbol>`;

export const ICONS = `<svg xmlns="http://www.w3.org/2000/svg" hidden aria-hidden="true">${[
	...Object.entries(TOOLS).map(([tool, shape]) => symbol(tool, shape)),
	...Object.entries(STATES).map(([state, shape]) => symbol(`state-${state}`, shape))
].join('')}</svg>`;
