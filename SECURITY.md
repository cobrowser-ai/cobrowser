# Security

## Reporting a problem

Please don't open a public issue. Use **Report a vulnerability** on this
repository's **Security** tab. Say what you did, what happened and which version
your page shows.

This is one person's project: there is no fixed time for an answer, and only the
newest version gets fixes.

## What is protected

| Against | How |
|---|---|
| An agent you did not allow | Every tool is refused until you allow it, for that agent only |
| An agent that does not need your accounts | Allowed without them, it works in a browser session of its own, where no site is signed in |
| An agent that reaches for your passwords | You sign in yourself. While a password or code field holds something the agent did not type, its tools do nothing on that page |
| Someone who finds your page | A password, limits on guessing, and a second password for the browser |
| A page or agent that goes for your home network | An egress proxy connects to public addresses only. A rule in the container's own network holds Chrome to it |
| An agent that resets your other accounts | Email, banks, government sites and password managers are blocked |
| A page that breaks into Chrome | Chrome's sandbox, a user of its own, and a filter of system calls |
| A changed Chrome | One version, checked against a checksum before each installation |

The network rule needs `cap_add: [NET_ADMIN]`, and the sandbox needs
`security_opt: [seccomp=unconfined]`. The container's log says whether they are on.
[How it works](docs/how-it-works.md) has the details.

## What is not

- **What an agent you allowed with your accounts does on a site you are signed in to.** It is told to
  post, send, buy or change nothing unless you asked. That is an instruction, not
  a wall, and a web page can try to talk an agent out of it.
- **Your sign-ins on the server.** They are in `/data`, not encrypted. Whoever can
  read that volume, or a backup of it, has them, and so has any administrator of
  the server.
- **The history**, for the same reason: pictures of what was on screen, and the
  text agents typed.
- **Extensions you add.** They see and change every page.
- **Someone with the `MCP_TOKEN`** can connect and ask. You still decide.
- **Plain http.** Without https the token and your passwords can be read on the way.
- **The optional updater** holds a TrueNAS key that can change every app there.
