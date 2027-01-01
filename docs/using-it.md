# Using the browser yourself

All of this is on your page. Agents have no tool for any of it.

## Pasting

Click a field in the browser, then **Paste** under the picture, or press
Ctrl+V (Cmd+V on a Mac). Your device may ask first whether the page may see
your clipboard; when it says no, a box opens to paste the text into. It is
in noVNC's page (`nas/paste.js`), so under **Browser only** too.

- Your clipboard is read only when you ask for a paste. The text goes the way
  your keys go, over the same login and connection.
- The text is put on the browser's own clipboard and pasted from there, and
  three seconds later a space takes its place, so a password does not stay
  there. If you close the page before that, the browser's clipboard is emptied
  15 seconds after the paste. Text you put in noVNC's own clipboard panel lasts
  those 15 seconds too.
- When an agent did something in the browser after your last click or key
  there, or its tab was put in front with **Allow** or **Show**, nothing is pasted and the page asks you to click the field first: the
  cursor may be in a field you did not choose, where an agent can read it.
- What you copy in the browser with Ctrl+C pastes there with Ctrl+V, until
  you click or go outside it; from then on Ctrl+V pastes your device's
  clipboard. Nothing copied in the browser goes to your device by itself: it
  is in the clipboard panel of noVNC's control bar.

## Scrolling with the middle button

Click an empty part of a page with the middle mouse button, and move the mouse
up or down: the page scrolls, faster the further you go, until you click again.
On a link, the middle button opens it in a new tab.

## A fresh profile

Starting the profile fresh, when a site has marked the browser (see
["Looking like a home browser"](how-it-works.md#looking-like-a-home-browser)): in noVNC, open the control bar and click
the power icon at its foot, then **Start with a fresh profile**. Chrome
restarts within seconds on an empty profile, and every site you signed in
to is signed out. The MCP server writes the new profile's name to the
launcher's switch file (`/data/sessions/.desired-profile-dir`, made the MCP server's own by
`start.sh`).
The old profile stays on `/data` until the app next starts, when `start.sh`
deletes every profile but the one in use. The same page signs you out of
your page.

## Extensions

For when you use the browser yourself: Dark Reader, say. On the same page
(the power icon, or **Extensions, languages, fresh profile, sign out** on your page),
paste the link to an extension's page in the Chrome Web Store and click
**Add**. Chrome restarts within seconds and installs it within a minute. Set
it up with its button under the puzzle piece in the toolbar. **Remove** next
to it uninstalls it. Each change restarts Chrome, which takes a few seconds:
an agent at work loses the page it was on and has to open it again.

How it holds:

- The base's policy still refuses every extension. Only the ones on your
  list get in: `start.sh`, as root, turns the list into an
  `ExtensionInstallForcelist` policy
  (`/etc/opt/chrome/policies/managed/cobrowser-extensions.json`), which
  has Chrome install them from the Web Store itself and keep them. Nothing
  else can be installed, from the keyboard or by a page, and you cannot
  switch one of yours off in Chrome, only remove it here.
- The list is the MCP server's (`/data/extensions/wanted`, a line each: the
  ID and the store's name for it). No tool reads or changes it: only your
  page, behind its login. `start.sh` takes no more than the IDs from it,
  checks it every 2 seconds, and restarts Chrome on a change, since Chrome
  reads its policy only as it starts.
- The extension and its settings are in the profile on `/data`, so they stay
  through a stop and start and image updates. On a fresh profile Chrome
  installs them again, with their settings as at first.
- With an extension on the list, the launcher leaves Chrome's background
  networking on (without the list it is off, as before): installing and
  updating extensions needs it. Chrome then also fetches its field trials'
  settings and Safe Browsing's lists from Google by itself, as a Chrome at
  home does; measured over 12 minutes, that was all it added. Extensions
  update themselves from the store, the one thing here that does.
- An extension sees and changes every page, the sites you are signed in to
  as well, and what agents see: with Dark Reader they read and take
  pictures of the dark version. Add only ones you trust.

## Light or dark

Your page is light or dark as your device is. The browser on it follows the device you watch it on: Chrome's own Mode, so its
menus and tabs, and what pages are told you prefer (`prefers-color-scheme`),
so sites with a dark look of their own show it. Your page says which your
device has when it opens, when it comes to the front, and when the device
switches, at sunset say. With two devices open, the one you last looked at
wins.

Chrome takes a new Mode only as it starts, so a switch restarts it, which
takes a few seconds. Not while an agent has access, which would lose its
page: the switch then waits, your page says so, and it happens as soon as no
agent has access any more.

How: the MCP server writes the scheme to `/data/appearance/color-scheme`
(`appearance.ts`); `start.sh`, as root, copies it, light or dark and nothing
else, to `/run/cobrowser/color-scheme`, which the launcher reads into
the profile's preferences at each launch (`browser.theme.color_scheme2`,
its `COLOR_SCHEME_FILE`), and restarts Chrome. With no file the
browser is light, as Chrome is by itself. The MCP server tells patchright to
leave each page's colour scheme alone: by itself it tells every page, yours
too, that you prefer light for as long as it is connected.

## Languages

The browser's own language, of its menus and messages, and the ones sites
are asked for (`Accept-Language`, `navigator.languages`) are the app's
`BROWSER_LANGUAGES`, until you choose
another on the same page as the extensions: one of a list, or any by its
code (`ja`, `pt-BR`). Yours goes first, then the app's without it: English on
a Dutch setting gives `en-US,en,nl-NL,nl`, which a site sees as someone Dutch
who reads English. **As in the app's settings** goes back to
those. Chrome restarts for a change, which takes a few seconds; an agent at
work loses the page it was on.

How: the MCP server writes the list to `/data/languages/wanted`
(`languages.ts`); `start.sh`, as root, copies it, only if it is a list of
language codes, to `/run/cobrowser/languages`, which the launcher takes
at each launch (its `LANGUAGES_FILE`) into the profile and into
Chrome's `LANGUAGE`, and restarts Chrome. The choice stays through restarts
and updates, and a fresh profile takes it too.
