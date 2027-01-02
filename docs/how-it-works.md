# How it works, and what protects you

The rules Cobrowser keeps, how each is enforced, and what it does not cover.
"(tried)" means that the attack or the failure was tried in a container.

```
your server                                          any device
┌──────────────────────────────────────┐            ┌──────────────────┐
│ cobrowser container                  │            │ Claude Code, any │
│ Chrome (Xvfb), CDP 127.0.0.1:9222    │            │ MCP client       │
│   └─ egress proxy: public only       │            │   Bearer token   │
│ VNC 127.0.0.1:5901                   │            └────────┬─────────┘
│ mcp/ server.ts :8930 ◄──────────── reverse proxy (TLS) ◄───┘
│   /  /mcp  /vnc/ (noVNC)             │      https://browser.example.com
└──────────────────────────────────────┘
```

- **The browser**: Chrome, one pinned version, with the launcher and the policy
  in `base/`. It runs as a user of its own, and nothing updates by itself but
  the extensions you add.
- **The driver** (`mcp/`): an MCP server on
  [patchright](https://github.com/Kaliiiiiiiiii-Vinyzu/patchright), as another
  user. It drives Chrome over the container's loopback.
- **Your page** (`/`), from the same server: who is connected, what they do, a
  switch for each one's access, and the browser itself in noVNC.

## The rules

- **Its own container and profile.** Never point the driver at a Chrome that
  is used for something else, with that one's sign-ins.
- **An agent can do nothing until you allow it.** Every tool is refused until
  you allow that agent on your page, which shows what it
  wants to do. The refusal tells the agent where to send you and which
  session number it has there. Allowing one agent allows no other.
  - After the refusal the agent calls `wait_for_access`, which stays open
    until you decide, 30 minutes at most, so it goes on by itself. (An
    ordinary tool call, with a sign of life every 20 seconds so that the
    client does not give up on it. A client that takes none gets "not yet"
    after 50 seconds, to call again.) The page says when an agent is not
    waiting: tell it in its chat then.
  - Access ends when you click **Stop access** or **Stop all agents**, when
    the agent says it is finished (`access_done`), after 15 minutes without
    an action (`ACCESS_IDLE_MINUTES`), when its session ends and when the app
    restarts. An agent can give its access up, never take it.
  - Stopping is at once: the server drops its connection to Chrome, so an
    action halfway fails. What Chrome was already told to do (a click made, a
    page loading) is not undone. While no agent is allowed the server does not
    drive Chrome at all: it only asks it for the list of tabs, for the page,
    to bring one to the front when you click **Show**, and to close the window
    of an agent in a private window (the next rule).
  - Tabs and sign-ins stay. `access_done` closes the agent's tab unless it
    keeps it for you; when you stop an agent or its time runs out, the tab
    stays, for you to close.
  - You run it in a private window or with your profile, see the next rule.
  - **You see its mouse.** Over the browser is the pointer of the agent whose tab
    is in front, with the title of its task, and a ring where it clicks. Under
    the picture is what it is doing now and why. Under **Browser only** too. It is
    drawn on your page (`nas/agents-live.js`, told by `mcp/src/live.ts` over
    `/live`), never in the website's own, where the site could see it. With
    noVNC's scaling off there is no pointer.
  - The page shows what an agent does, without the text it types.
    (The history does keep it, see below.)
    What it clicks or types in is called what the page calls it, such as *the
    "Send" button*, once it is found; before that, by the agent's selector. The
    history has the selector as well.
  - It also shows why, in the agent's own words: the tools that act (open,
    click, type, press) ask for a short `why`, and those that only look take
    one. It is in quotes and always next to what the agent really does or
    asks, since it is a claim: a page may have talked the agent into it. An
    action without one still runs, and the page then shows only the action.
  - Each action has the icon of its kind (`mcp/src/icons.ts`), always beside
    the words, on the card and in the history.
  - Allowing an agent puts its tab in front when it still has one, no
    other agent has access and you are not at work in the browser yourself.
    Otherwise the tab comes in front at the agent's first action.
  - **Deny access** clears a request and tells the agent no; its later calls no
    longer show as asking.
  - **View what it did** opens the recording of an agent's access, the one
    going on now or the last one (see History below). It opens over the
    browser, which stays connected under it, as **History** does. **Show** on
    an agent goes back to the browser with its tab in front, **Back to the
    browser** to the browser as it was. An agent that finished has no buttons to
    allow it until it asks again.
  - An agent has one card, also when it comes back with another task: the card
    is then about the new one, and the tasks before it (the last 20) are folded
    under it, in **earlier tasks**, each with how it ended and a link to its
    own recording. A task here is one time that you allowed it, so an agent
    that timed out and goes on has two. One in which it did nothing has no
    recording, and is not listed.
  - **«** folds the list to a strip, for more room for the browser: a mark for
    each agent (**?** in blue asks for access, **!** needs you), one for a site note that waits
    for your OK (**✎**), and a button that stops them all. It stays that way
    on that device. On a narrow screen the list is above the browser and does
    not fold.
  - The newest agent is on top: one that just connected, or that has a new
    request. A card is headed by the title the agent gives its task (in
    `wait_for_access`; until then, the name of its program), as is its
    recording in the history. The title is the agent's own claim: what it
    wants to do first is under it.
  - Under the title is the address the agent's requests come from, which
    Cobrowser sees itself, and when that changed, the one before. The history
    has all of them. One you do not know may mean that someone else has your
    token. It is a hint, and decides nothing: behind a reverse proxy it is the
    last address in `X-Forwarded-For`, and who does not come through the proxy
    can make that up. Docker can put its own address in its place, for an agent on the same
    computer and on some setups for all of them; the card then says that
    Docker hides it.
  - A card of an agent that asks for access shows what it wants and the buttons
    to answer. The others say how the agent stands: **Has access**,
    **Needs you** (it asked you to do something in the browser, see below),
    **Working**, **Done** (it called `access_done`), **Timed out** (nothing
    done for a while, without saying it was finished), **Stopped** or
    **Denied** (by you), or **Connected** (it never asked for the browser:
    a program connects when it starts, whether it needs the browser or not).
    The last kind is folded away under the others, in **Connected**; you
    can allow one there before it asks.
  - **Archive** takes an agent that had access, or was denied it, off the
    list. It stays connected, and is back on the list when it asks for access,
    also after **Deny access**. Its recordings stay in the history. Agents also leave the list when
    their session closes or has been idle for 30 minutes (`MCP_IDLE_MINUTES`).
  - **Show** brings an agent's tab to the front, and the agent whose tab is
    in front is marked. An agent's next action brings its own tab forward.
- **In a private window, or with your profile.** There are two buttons.
  - **Run with my profile**: the agent works in your own profile and reaches every
    site you are signed in to, bar the blocked ones. There is no choice per site.
  - **Run in private window**: it gets a browser session of its own,
    in its own window. It starts empty, so no site is signed in, and two agents
    share nothing. It is wiped when the agent says it is finished, when it
    disconnects, when you archive it and when Chrome restarts. After
    **Stop access**, or when its time ran out, the window stays for you to see,
    and the same agent goes on in it if you allow it that way again.
  - An agent can ask for your accounts, with what it needs them for
    (`accounts` in `wait_for_access`). Your page shows that in quotes, as its own
    claim. It changes nothing by itself: you still choose.
  - How it holds: the session is one that Chrome keeps apart itself, as it does
    an incognito window. Before each action the server asks Chrome in which
    session the agent's tab is, and does nothing when it is another one. When
    the session cannot be made, the action fails; it never falls back to your
    profile. Its requests go through the same egress proxy.
  - One thing Chrome would share with such a session is what it remembers of
    forms. What was typed into a form in your profile came up in a field of the
    same name in a private window, on another site, and the agent's screenshot
    showed it (tried). So the policy turns that memory off for the whole
    browser ([why each key](../base/chrome-policies/README.md)): your own
    window offers no earlier entries either.
  - Its window looks like yours and covers it. While there is one, a bar over the
    browser says which of the two is in front, and **My profile** brings
    yours there. What you sign in to in the agent's window is for that task only,
    and the agent can use it. A window whose agent is gone stays while it is in
    front, and is wiped when you leave it. **Browser only** has no such bar.
  - Which window is in front the server reads from the screen (`xwininfo`), since
    with more than one Chrome's own list does not tell, and a page can claim
    anything. It knows a window by its size, so each is a pixel taller than the
    one before.
  - What it costs: sites see a visitor they do not know, so they may ask for a
    human check or a login sooner.
  - Not covered: sites still see your address, and can tell from the browser's
    other traits that it is the same one. And the agent can send what it was
    told in its chat to any site, in either session.
- **What agents did is kept, with pictures.** **History** on your page has
  one recording for each time an agent had access: every action with its
  time, the reason the agent gave for it, the page's address and whether it worked, a picture of the page after
  it, and one before each click with the point clicked. That includes clicks
  the tools make by themselves, such as refusing a cookie banner.
  - At the top of a recording are the sites its actions ended on, with how
    many on each; click one to see only those. A site that was only passed
    through on a redirect, or is embedded in a page, is not among them.
  - The pictures show whatever was on screen: your accounts, what the agent
    typed, a code you left in a field (password fields show dots). They are
    on `/data/history`, for the MCP server's user only, and in its backups and
    snapshots. The page's password opens them; no tool does, so no agent.
  - Kept for 7 days (`HISTORY_DAYS`; 0 records nothing and deletes what there
    is) and 500 MB (`HISTORY_MAX_MB`; the oldest go first). You can delete
    one or all of them on the page. A fresh profile does not delete them.
  - What you do yourself in noVNC is not recorded. It is not proof either: a
    page can change between two pictures, and only the visible part is in them.
  - It also keeps in full what the agent gave: the text it typed, the address
    it asked for (the page may have sent it on to another), what it read and
    the note it wrote, with a picture just before it presses Enter. So a
    password an agent types against the rules is in there as plain text.
    More than 20,000 characters in one action is refused, not cut.
  - An action that cannot be written to the history does not run.
  - A picture that fails never fails the action: the history says that it is
    missing. Pictures make an action about 0.3 s slower.
- **What is yours to do, the agent asks you.** For an "are you human" check,
  a login, a code from your phone or a choice only you can make, the agent
  calls `ask_user` and waits. Its card then says **Needs you**, with what it
  asks and the site its tab is on. **Show** brings that tab to the front; do
  it there, then click **Done, continue**, or **Can't do this**. The agent
  gets your answer at once, and is told to look at the page before it goes on.
  - What it asks is in quotes: those are the agent's words, and a page may
    have talked it into them. Look at what the page itself says before you
    sign in or agree to something.
  - While it waits, its other tools do nothing in its tab, and its access
    does not run out. **Stop access** works as always. After 30 minutes the
    wait ends; the request stays on your page, and its access then ends after
    the usual time without an action.
  - Other agents go on in their own tabs. From when you click **Show**, or
    type or click in the tab where you were asked, none of them puts its tab
    in front of it, until you answer or three minutes after your last key or
    click.
  - An agent never answers a human check: a click on the box of Cloudflare,
    hCaptcha or reCAPTCHA is refused, and so is a key while it has the focus.
    Not covered: a check that a site draws in its own page, or one of another
    make. There it is only told not to.
  - The history has what was asked and what you answered.
- **The user signs in, never the agent.** When a task needs an account, the
  agent opens the login page and calls `ask_user`; the user logs in over noVNC and
  the agent carries on. The agent never types a password, code or other
  credential. While you type one, the agent is kept off the page: as long
  as a field that the screen shows as dots, or that the page marks as a
  password or a one-time code, holds something the agent did not type
  itself, every tool that reads the page or acts on it does nothing and
  says so. So you press the site's "Log in" yourself; the agent can only
  go elsewhere, with `browser_open` or `browser_back`. Once you are signed
  in, or the field is empty again, its tools work as before. A field that
  was such a field stays one, and so does a field with its name or id, so
  a site's "show password" button does not let the agent in. A tool that
  was at work when your first character came does not say what came of it,
  and one that was waiting for something on the page gives up at that
  moment: a selector can name an element by what a field holds, and
  neither the answer nor how long it took tells a right guess from a wrong
  one. Such guesses are what the rule is for. Reading alone gave nothing
  away before it: read as text, a page comes without what its fields hold,
  in the outline such a field says `(filled in, not shown)`, also when the
  agent filled it itself, and `browser_type` does not look for a piece of
  text to replace in one. What the rule costs: a page that comes with a
  password already in a field, as some do after a failed login, keeps the
  agent off it until the field is emptied or the page is opened anew; and
  what got into such a field through the agent but not by its keys (a page
  that changes what is typed, a number pad on the screen) counts as not
  its own. Not covered: what you type lands where the cursor is. Where you
  put it yourself, agents leave it (the next rule), but a click of the
  agent's just before your first key or click can have moved it to another
  field, where what you type is read as any text is, so look at the screen
  when you start typing; "show password" pressed on a page before any tool
  looked at it; and a field in a closed part of a page (a closed shadow
  root). What the user signs in to stays signed in, in the profile on
  `/data`, as in a person's own browser, so the site sees the same returning
  browser. The agent posts, sends, buys or changes nothing there unless asked
  to. That rule lives in the server's instructions to the agent, and pages
  can carry text meant to steer an agent, so it is not a wall. The block list and
  the egress proxy below are: they do not depend on the agent obeying. With accounts signed in,
  an agent you allow can use them, and a backup or snapshot of `/data` holds their
  cookies.
- **Your hands come first.** You and the agents share one screen, one tab
  in front and one cursor in it. While you type or click in the browser
  over noVNC, and for five seconds after your last key or click, no agent
  clicks, types, scrolls or opens anything, and none puts its tab in front
  of the one you are in: its tools do nothing and say so. Reading the page
  and a screenshot are still given, for the tab that is in front, and
  leave the cursor where it is, in the address bar too. A tool that was at
  work when you began is cut short at its next click or key, and says that
  it may have been done in part. Where you leave the cursor in a password
  or code field, agents wait on, until you are done there or have put the
  cursor elsewhere, three minutes after your last key or click at most:
  time to look a password up. An agent that gives up its access meanwhile
  leaves its tab open for you, and a cookie banner stays until later. Your
  keys and clicks are seen where they pass through this server on their
  way to the browser; the mouse going over the picture does not count, a
  turn of its wheel does. What it costs: an agent stops whenever you touch
  the browser, one in another tab waits for as long as you are at work in
  yours, and an agent cannot leave a login page while your cursor is in
  its password field, for those three minutes. Not covered: it cannot tell
  that you are about to type. Keys that come as the very first thing, a
  moment after an agent's click, land where that click put the cursor, so
  look at the screen when you start typing; and a click of an agent's that
  went out in the same few milliseconds as your key is done.
- **Blocked sites.** Email (whoever holds it can reset every other account),
  banks and payments, government and password
  managers are never opened, so a steered agent cannot reach them. The list
  is `mcp/src/blocked-sites.json`; each entry blocks the domain and every
  name under it, and `BLOCKED_SITES` in the app adds more (comma-separated).
  The egress proxy refuses them for every request, the driver refuses them
  first with a clear error. A site that signs in with Google or Microsoft
  cannot use that here: their login pages are on the list.
- **Site notes.** `SITE_NOTES` in the app holds your notes for sites the
  agent uses often, one line each, `domain: note`, such as which filters
  to set in a shop's search. The first time an agent's tab lands
  on such a site (by opening, clicking or going back) in a session, that
  tool's result ends with the notes, marked as yours. Later calls on the site
  leave them out. The agent is asked to mention when it followed a note,
  and to say when one looks out of date, so you can update or remove it.
  A note holds for the domain and every name under it.
  An agent can write a note too, with `site_note_add`, when you ask it to
  keep a trick that worked. Agents follow a note as yours, and a page may have
  talked the agent into this one, so no agent gets it before you allow it.
  - It waits on top of your page, for **Allow note** or **Discard**, with its
    site, the agent that wrote it and all of its text. The folded list has a
    mark for it (**✎**). With more than one (ten at most) you get them one by
    one, the oldest first. They wait on when the agent is gone and when the
    app restarts.
  - Until then no tool gives an agent its text: `site_notes` only says how many
    wait. An agent can take one back, to write it again.
  - What you see is what agents get. Characters that do not show, in which a
    note could tell an agent more than you, are taken out when it is written.
    A click is for the text that was on your screen, also when another note
    took its place at that moment, and after each click the buttons rest for
    a second, so a double click does not allow the next one unread.
  - Once allowed it is in `/data/notes/site-notes.json` (the MCP server's user
    only), with a number and the day you allowed it, and agents get it marked
    as such. `site_note_remove` takes it out again, which asks nothing of you.
    The ones in `SITE_NOTES` change only in the app.
  - Those that wait are in a file of their own next to it.
  - It can only be for the site the tab is on and no wider: the server takes
    the host from the tab and asks Chrome under which name that site is
    registered (Chrome's public suffix list, which also decides which pages
    share cookies). On `shop.example.co.uk` a note can be for that host or for
    `example.co.uk`, not for `co.uk`; on `x.github.io` not for `github.io`.  Your own lines in
    `SITE_NOTES` hold as you wrote them.
- **Low volume, human pace.** It shares your home's address with
  everyone else behind that connection. A ban on the address hits
  all of them.
- **When a check does not clear**, the user takes over in noVNC, on your page.
- **Public addresses only.** The browser sits on the home network, next to
  the router, the server's own pages and other people's devices, and the agent
  driving it reads pages that can try to steer it.
  - **The wall: an egress proxy in the container** (`nas/egress-proxy.mjs`,
    plain Node on the image's own node). Chrome sends every request through
    it (`--proxy-server`, and `<-loopback>` so localhost goes there too). For
    each request it looks the name up itself, refuses loopback, private,
    link-local, carrier-grade NAT, IPv6 local and multicast ranges and IPv4
    hidden in IPv6 (mapped, NAT64, 6to4), and connects only to the addresses
    it checked. That covers every tab, frame, worker and WebSocket, and a
    name cannot change its answer between the check and the connection.
  - **The early check: the driver** (`mcp/src/public-only.ts`, `guard.ts`)
    refuses the same before opening an address and holds each page load of
    every tab, so a refusal comes back as a clear error.
  - **For a Chrome that was taken over: a rule on its user.** Chrome goes
    through the proxy because it is started that way. A page that got out of
    its sandbox (below), or had none, is held by no flag: as Chrome's user it
    connected straight to a device next to the container and to the internet,
    past the proxy (tried). With `cap_add: [NET_ADMIN]` in the app's YAML the
    start script sets one rule in the container's own network, before anything
    else runs: what Chrome's user sends gets no further than the container's
    own loopback, where the proxy is. That goes for IPv4 and IPv6, for TCP, UDP
    and ICMP, for looking up names, and for answers from a port it opens
    itself. The script then gives the capability up again, so Chrome, the proxy
    and the MCP server run without it, tries as Chrome's user whether anything
    gets out, and writes what came of that to the log (`[own network] ...`).
    Without those lines in the YAML the app runs as before, and the log says
    `NOT closed`. The proxy runs as a user of its own (`egress`), not as root.
    Not covered: what a Chrome that was taken over asks of the proxy is done as
    before, so it reaches every public site; it reaches the container's own
    ports (your page, VNC), which ask for their passwords; and the rule holds
    Chrome's user, not root, so not who gets from the one to the other inside
    the container.
  - A firewall rule on the host ([truenas.md](truenas.md#the-firewall)) is the layer under all
    three, for the whole container and not Chrome's user alone. Worth adding;
    it needs root there.
- **Chrome's sandbox, with two more lines in the app's YAML.** With it Chrome
  runs each page's process without files, without a network and without sight
  of any other process. A page that takes its process over through a bug in
  Chrome then has what that one site has, not your sign-ins everywhere else.
  - What it takes is `security_opt: [seccomp=unconfined]`. The sandbox is made
    of namespaces, which Docker's own filter of system calls refuses to make,
    and the YAML by itself can only turn that filter off as a whole. So the
    start script puts on one of its own before anything else runs
    (`nas/syscall-filter.mjs`): what Docker refuses is refused, all but the
    three kinds of namespace the sandbox needs. Whoever makes a network of
    their own is its administrator, which opens parts of the kernel that have
    had holes for just that (traffic control, IPsec, nftables), so the kinds of
    socket those are reached through are refused too. So is what an
    administrator does through an ordinary socket: its options for iptables
    and its kin, for IPsec and for TCP's repair mode, and the calls that
    change a network's devices, addresses and routes. And an internet socket
    is for TCP or UDP, not for another protocol (MPTCP, SCTP, L2TP, ping):
    for one it does not have, the kernel looks for a module to load.
    Docker's filter lets all of that pass. One of those kinds of socket is
    how Chrome gets its list of networks. It has a flag in its place
    (`--allow-loopback-in-peer-connection`), without which a page's first
    WebRTC connection could wait for ever. If the filter cannot be put on, the
    app does not start. (Where Docker is given a filter of your own that allows
    the namespaces, from a file on the host, that one stays and the script adds
    none.)
  - The log says which it is, `[Chrome] Sandbox: on` or `off`, and when it is
    off what it takes. Without the two lines Chrome runs without its sandbox,
    as before.
  - What it costs: whoever gets to be root inside the container can have a
    program run without any filter, since Docker starts the health check
    outside it. And whoever gets out of the sandbox reaches the kernel's code
    for those three namespaces, which Docker's filter kept shut: one more
    reason to keep the host updated.
  - Not covered: next to Chrome's main process, two others run outside its
    sandbox, by Chrome's own choice here. One draws WebGL, in software; made to
    go in, it crashed and WebGL was gone. The other makes the network requests.
    A page that takes one of those over is Chrome's user at once, and is then
    held by the rule on that user (above) and by the filter, no more.
  - `cap_add: [SYS_ADMIN]` turns the sandbox on as well. Leave it out: by its
    own security advisories TrueNAS enforces no AppArmor or SELinux, so root
    inside the container would be close to root on the host.
- CDP is full control of the browser, so it never leaves the container: it
  listens on loopback only, and agents get the MCP tools instead. So is VNC.
  There is one VNC server, on the container's loopback only, IPv4 and IPv6:
  your page's viewer reaches it through the MCP server, behind the page's
  login, and asks for no second password. The VNC server does have one, made
  anew at each start, which keeps the container's other programs out; the MCP
  server logs in with it for your viewer (`mcp/src/vnc-login.ts`). It takes no
  commands from the programs on the screen it shows, of which Chrome is one
  (`/root/.x11vncrc` in the image). When the container starts, the start script
  stops it again if anything but the MCP server listens to the outside.
- **Two locks, for two parties.** `MCP_TOKEN` lets an agent connect and ask;
  a wrong one gets 401 on `/mcp` and 404 on `/mcp/<token>` (when that is on).
  It lives in the app's settings and in the agents' settings. `PAGE_PASSWORD`
  opens your page and is yours alone: **never give it to an agent or keep it
  where one can read it**, since it could then allow itself. The page does
  not take the token, and without a `PAGE_PASSWORD` of 16 characters or more
  it stays shut, so no agent can be allowed. The start script takes both out
  of the environment before Chrome starts, so a page that broke out of
  Chrome could not read them. The host in
  `PUBLIC_URL` is on the block list, so an agent cannot reach the page through
  the browser either.
- **No token in an address, by default.** `/mcp/<token>`, for clients that
  cannot send a header, is off unless `MCP_PATH_TOKEN=1`: a token in an
  address ends up in the reverse proxy's access log and wherever the
  client keeps its settings.
- **The page logs in with a form.** `/` asks for `PAGE_PASSWORD` (a
  password manager fills it) and trades it for a session cookie (HttpOnly,
  Secure, SameSite=Lax, so a link to the page from a web chat opens it logged in): until the browser closes and for 12 hours at
  most, or 30 days with "Remember me" (`VNC_REMEMBER_DAYS`). The cookie is
  signed with a key made from the password, so it survives a restart, and a new
  password logs out every device at once. noVNC's files and its WebSocket need
  that cookie, and the login, logout and WebSocket refuse a request from
  another site. noVNC connects to this host only, whatever a link to it says:
  the image fixes its `host`, `port` and `path` settings, and the header on
  its files (`connect-src`) has the browser refuse any other server. A wrong
  password waits a second before it is refused, and wrong passwords are
  counted, so the password cannot be guessed at speed: five from one sender,
  then one a minute; twenty from all senders together, then one every 15
  seconds. While a sender waits, no password of theirs is looked at, the
  right one neither, and the page says how long. A device that is logged in
  stays so. The sender is the address your reverse proxy saw, which Nginx
  Proxy Manager puts last in `X-Forwarded-For`; someone who guesses from many
  addresses can keep you out of a new login for as long as they go on. The
  power icon in noVNC's control bar opens `/browser`, for a fresh
  profile and to sign out; it needs the same cookie, and its buttons refuse
  another site too. 
- **Uploads go through the driver, never Chrome's file dialog.** That stays
  off, so neither you nor a page opens one. `browser_upload` gives the page
  the file's bytes over CDP: into the field, or to the file picker that a
  click opens, which the driver takes over before Chrome would show it. A
  file over 500 KB would pass the MCP request's limit (1 MB, and base64 is a
  third larger) and fill the agent's context, so `browser_upload_url` gives
  it `/upload/<secret>` for it instead: a random address that takes one
  file, once, of `UPLOAD_MAX_MB` (25) at most, within 15 minutes, and then
  waits 15 minutes for `browser_upload`. The address is the key, so the
  agent's shell needs no token; it is made only for an agent with access,
  at most five at a time each, and logs leave the secret out. Files stay in
  the server's memory, for that session only, and go when the page has them
  or the session ends. The history keeps each file's name and sha256, not
  its content.
- **One action at a time.** Each MCP session gets a tab of its own; tool
  calls from all sessions run one after another, each with its tab brought
  to the front. At most 8 sessions (`MCP_MAX_SESSIONS`; when full, an
  archived one is closed for a new one, or else the longest idle of those
  that never asked for the browser); one idle for 30
  minutes (`MCP_IDLE_MINUTES`) is closed and its tab with it.

## The tools

| Tool | Does |
|---|---|
| `browser_open` | Opens an http(s) address; title, final address, HTTP status. On the site the tab is on, clicks a link to it instead when the page has one |
| `browser_read` | The page's text, or its accessibility outline (`mode: "outline"`) for selectors and for what form fields hold, password and code fields left out; frames in the page follow as `frame=3`, which goes before a selector (`frame=3 >> …`); long pages in parts |
| `browser_click` | Clicks a Playwright selector (`text=…`, `role=button[name="…"]`, CSS) along a curved mouse path. A tab it opens becomes the agent's; `accept_dialog` answers OK to an "Are you sure?", which otherwise gets Cancel and is reported |
| `browser_click_at` | Clicks a point from a screenshot |
| `browser_type` | Clicks a field and types key by key; `clear` replaces all that is in it, `replace` one piece of it (not in a password or code field), and with an empty `text` they delete; `submit` presses Enter |
| `browser_upload` | Puts files in a page's file field: the field itself, or the button or drop zone that stands for it, which it clicks and then answers the file picker for. Each file is `text`, `content_base64` (500 KB at most) or the `upload_id` of a file sent to `browser_upload_url` |
| `browser_upload_url` | An address that takes one file (`PUT`, as with `curl -T`), for a larger one or one on the agent's disk |
| `browser_press` | Presses a key from a fixed list (Escape, Tab, arrows, Enter…) and says what has the focus |
| `browser_hover` | Puts the mouse over an element, for menus that show only then |
| `browser_scroll` | Wheel scrolls in uneven steps |
| `browser_back` | One page back, or out of a tab a click opened |
| `browser_screenshot` | What the browser shows |
| `ask_user` | Asks you to do something in the browser (a human check, a login, a code) and waits until you say on your page that it is done, or that you cannot |
| `wait_for_access` | Waits until you allow or deny the agent, so it goes on by itself; takes a `title` for the task and, when it needs them, `accounts` with what it needs yours for, both shown on your page |
| `access_done` | Gives up the agent's access when its task is finished; `keep_tab` leaves the tab for the user |
| `site_notes` | Lists the notes for sites that are in use, yours and those agents wrote |
| `site_note_add` | Writes a note for the site the tab is on, when you ask for it; it waits for your OK on your page |
| `site_note_remove` | Removes a note an agent wrote, by its number |

While a password or code field of the page holds something the agent did not
type, the tools that read the page or act on it do nothing and say so: all of
these but `browser_open`, `browser_back`, `ask_user`, `wait_for_access`, `access_done`,
`browser_upload_url` and the three for site notes (see the rules above).

While you type or click in the browser yourself, and for a few seconds after,
the tools that act on a page or go elsewhere do nothing and say so, and so
does every tool of an agent whose tab is not the one in front; `browser_read`,
`browser_screenshot` and `site_note_add` still work in the tab that is (see
the rules above).

### Browsing like a person

An agent reads a page's text, which comes through a popup as if it were not
there, and it jumps to any address it knows. Someone watching over noVNC
then sees a cookie banner where the page should be, and a site sees a
visitor who never closes a banner and never follows a link. So:

- **Popups are reported.** Every tool result says when something sits over
  the page (a cookie banner, a consent wall, a newsletter or notification
  popup), with the buttons it has and where they are, and asks the agent to
  close it. It is a hint, never a refusal: a popup that will not close does
  not stop the agent. Found by asking the page what is on top at a grid of
  points, so it does not depend on a list of consent tools; a consent tool
  that draws in a frame of its own is read in that frame. A sticky header
  does not count, nor a body the page fixed to stop scrolling.
- **Cookie banners are refused for you.** When a banner has a button that
  refuses ("Reject all", "Alleen noodzakelijke", "Only essential"), it is
  clicked, once a session per site, after a pause to read it. Never one that
  costs something: "Reject all and subscribe" on a pay-or-accept wall is
  left alone. Where only accepting lets you on, the agent is asked to
  accept and say so. To change that for a site, leave a site note.
- **A click that would land on a popup is not made.** `browser_click` and
  `browser_type` first check what is on top where they would click; under a
  sticky header the page is moved to bring the element up, under a popup
  the tool says so instead of clicking the popup.
- **The page is scrolled with the wheel** to what the agent clicks, points at or
  types in, with the mouse over the list or window that has to scroll. Up to
  eight screens; further away, or inside a frame, it still jumps.
- **Links are followed.** `browser_open` to another page of the same site
  clicks the link to it when the page has one, scrolling to it with the
  wheel when it is up to six screens away. Otherwise it goes there with the
  page it came from as the referrer.

## Looking like a home browser

Some sites refuse a browser that looks like one on a server, also when a person
signs in by hand. A plain Chrome in a container has no WebGL, the time zone UTC
and hardly any fonts. So this one draws WebGL on the CPU, has a desktop's fonts,
and reports the time zone and languages that you set. The mouse moves along a
curve and keys come one by one, at a person's pace.

Chrome also runs without the marker that tells a page it is automated
(`navigator.webdriver`), and patchright leaves out other traces of a program. So
a site is not told that an agent may be at work. An "are you human" check is
always yours to do: no agent answers one.

The launcher passes `--use-angle=swiftshader --enable-unsafe-swiftshader
--disable-gpu-compositing`, which the base's tests check. Pages are still composited without GL, so WebGL uses CPU only
while a page draws with it. The launcher also writes the languages into the
profile's preferences before each launch, since Chrome keeps the ones it
chose when it made the profile. With a page that animates WebGL that was 15% of
a 4-core machine, and nothing measurable otherwise.

The fonts are those of an ordinary Linux desktop: DejaVu, Noto and its colour
emoji from the base, and Noto's Chinese, Japanese and Korean from this image's
own Dockerfile. With only a server's few, which a site can tell, every emoji and
every Chinese character was an empty box, on the screen and in an agent's
pictures.

A site that has already marked the browser keeps it marked through its
cookies and storage in the profile. When you change them, start the
profile fresh ([using-it.md](using-it.md#a-fresh-profile)); the user signs in to their sites again.
Chrome's own menus are in the first of those languages too.
