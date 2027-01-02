# Managed Chrome policy

Chrome reads every `*.json` under `/etc/opt/chrome/policies/managed` as it
starts, for every profile. The Dockerfile copies `managed/cobrowser.json` there.
`nas/start.sh` adds a second file for the extensions you choose on your page.
Don't put a key in a second file that is here too.

## Why

Whoever is at the browser's keyboard, you or an agent, also has Chrome's own
controls: the address bar, the menus, the shortcuts. Without a policy, a typed
`file:` address shows a file of the container, and saving, printing and
downloading reach its disk.

| Key | What it shuts |
|---|---|
| `URLBlocklist`: `file://*` | No `file:` address loads, however it is typed. |
| `URLBlocklist`: `127.0.0.1`, `localhost`, `[::1]`, `[::ffff:7f00:1]`, `0.0.0.0` | No page loads from the container's own loopback, where the debugging port answers; see below. |
| `URLBlocklist`: `devtools://*`, `chrome://*` | No developer tools and none of Chrome's own pages (settings, flags, `chrome://inspect`). |
| `NewTabPageLocation: "about:blank"` | A new tab is one of Chrome's own pages, so it opens an empty one instead of "This page is blocked". |
| `EnableMediaRouter: false` | No casting: Chrome looks for screens in the house by itself, past the proxy. |
| `MaxConnectionsPerProxy: 99` | Everything goes out through one proxy, and the default of 32 connections is few for a page with many hosts. |
| `AllowFileSelectionDialogs: false` | `Ctrl+O`, `Ctrl+S` and print-to-file open no file dialog. |
| `PrintingEnabled: false` | `Ctrl+Shift+P` opens the system's print dialog, which the key above does not cover. |
| `DownloadRestrictions: 3` | No downloads. |
| `ExtensionInstallBlocklist: ["*"]` | No extensions, but those on your page's list. |
| `PasswordManagerEnabled: false` | No saved passwords: Chrome fills one into a login page by itself. |
| `AutofillAddressEnabled: false`, `AutofillCreditCardEnabled: false` | No memory of forms: what was typed into them, addresses, cards. Chrome offers those in a field of the same name on any site, in an agent's private window too; see below. |
| `PasswordLeakDetectionEnabled: false` | No question to Google after a sign-in whether the password has leaked. When it has, Chrome puts a box over the page that takes the keyboard, and a program that drives the page is not told. |

## The debugging port's own pages

Chrome's debugging server answers plain HTTP on its port, so its pages are web
addresses like any other. Chrome 158 accepts a debugging connection from a page
that was loaded from that very address (Chrome 149 refused it). A script in such
a page could then send the browser any command. The loopback entries close that:
no page loads from those hosts, also not written as a number, through a redirect
or in a frame.

`127.x.y.z` addresses cannot be listed, since the policy takes no ranges. The
egress proxy refuses them.

## What Chrome remembers of forms

Chrome keeps what is typed into a form and sent, without asking, and offers it
in a field of the same name on any site. It does that in every session of the
profile, so also in the private window of an agent that works without your
accounts, as it does in an incognito window. A page's script cannot read what is
offered, and an agent's Enter did not take it. But with one highlighted (a
click, then Down twice) the field shows it, and so does a screenshot: an agent
in a private window on one site got an e-mail address that was typed in the
profile on another (Chrome 159).

With the two keys nothing is offered and nothing new is kept, in your own window
either. `AutofillAddressEnabled` is also the key for what was typed into single
fields, not for addresses alone. Saved addresses and cards, which the keys are
named for, were not tried. What a profile kept before stays in its files,
unused; a fresh profile is without it.

## Left out on purpose

`DeveloperToolsAvailability`: switching the developer tools off by that policy
also refuses the debugging port that the MCP server uses. `devtools://*` in the
list does it instead.

## After a new Chrome

In the image's browser:

- `http://127.0.0.1:9223/json/version` shows "This page is blocked";
- `Ctrl+Shift+I` says that DevTools are not allowed;
- `Ctrl+O` and `Ctrl+S` open no dialog;
- a word typed into a form and sent is not offered in a field of the same name
  on another site (click the field, then Down twice).
