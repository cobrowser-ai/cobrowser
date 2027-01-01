/**
 * What to call the element an agent acts on, for the user: `the "Send" button`
 * and not `role=button[name="Send"]`. First by the agent's selector, which is
 * all there is when it asks for access; then, once it is found, by what the page
 * calls it, which is what is really clicked. The history keeps the selector too.
 */
import type { ElementHandle } from 'patchright';

const KINDS: Record<string, string> = {
	a: 'link', textbox: 'field', searchbox: 'field', input: 'field', textarea: 'field', combobox: 'list', listbox: 'list', select: 'list',
	img: 'picture', menuitem: 'menu item', option: 'option', radio: 'choice', h1: 'heading', h2: 'heading', h3: 'heading',
	link: 'link', button: 'button', checkbox: 'checkbox', switch: 'switch', tab: 'tab', label: 'label', heading: 'heading', summary: 'button'
};
const call = (kind: string | undefined, words: string) => {
	const said = KINDS[kind?.toLowerCase() ?? ''];
	return said ? `the "${words}" ${said}` : `"${words}"`;
};

/** By the selector alone; the selector itself when it does not say in words what it is. */
export function named(selector: string): string {
	// The last part is the element; before it are the frame and what it is in.
	const own = selector.replace(/\s*>>\s*(nth=-?\d+|visible=true)\s*$/, '').split('>>').pop()!.trim();
	const role = /^role=([a-z]+)\s*\[name=(["'])(.+?)\2\s*[is]?\]$/.exec(own);
	if (role) return call(role[1], role[3]!);
	const text = /^text=(?!\/)(["']?)(.+?)\1$/.exec(own);
	if (text) return call(undefined, text[2]!);
	const has = /^([a-z]\w*)?:(?:has-text|text|text-is)\((["'])(.+?)\2\)$/i.exec(own);
	if (has) return call(has[1], has[3]!);
	const labelled = /^([a-z]\w*)?\[(?:aria-label|placeholder|title|alt)=(["'])(.+?)\2\]$/i.exec(own);
	if (labelled) return call(labelled[1], labelled[3]!);
	return selector;
}

/** By what the page calls it, never with what a field holds. Null when the page has no words for it. */
export async function nameOnPage(el: ElementHandle<SVGElement | HTMLElement>): Promise<string | null> {
	const found = await el
		.evaluate((el) => {
			// The words or the picture in a button stand for the button.
			const it = el.closest<HTMLElement>('a[href],button,summary,select,input,textarea,[role=button],[role=link],[role=tab],[role=menuitem],[role=option],[role=checkbox],[role=radio],[role=switch]') ?? (el as HTMLElement);
			const tag = it.tagName.toLowerCase();
			const type = tag === 'input' ? (it as HTMLInputElement).type : '';
			const pushed = /^(submit|button|reset|image)$/.test(type);
			const field = (!pushed && /^(input|textarea|select)$/.test(tag)) || it.isContentEditable;
			const by = (it.getAttribute('aria-labelledby') ?? '').split(/\s+/).map((id) => (id && (it.getRootNode() as Document).getElementById?.(id)?.textContent) || '').join(' ');
			const words = [
				by,
				it.getAttribute('aria-label'),
				field ? (it as HTMLInputElement).labels?.[0]?.innerText : pushed ? (it as HTMLInputElement).value : it.innerText,
				field && it.getAttribute('placeholder'),
				it.getAttribute('title'),
				it.getAttribute('alt'),
				!field && it.querySelector('img[alt]')?.getAttribute('alt'),
				!field && it.querySelector('svg title')?.textContent,
				field && it.getAttribute('name')
			]
				.map((w) => (w || '').replace(/\s+/g, ' ').trim())
				.find(Boolean);
			const kind = it.getAttribute('role') || (pushed ? 'button' : type === 'checkbox' || type === 'radio' ? type : it.isContentEditable ? 'textbox' : tag);
			return words ? { kind, words: words.length > 60 ? `${words.slice(0, 60)}…` : words } : null;
		})
		.catch(() => null);
	return found && call(found.kind, found.words.replace(/"/g, "'"));
}
