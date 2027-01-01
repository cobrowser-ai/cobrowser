# CoBrowser

**One browser for you and your AI agents. You allow, watch and take over.**

Cobrowser is a real Chrome that runs in a container at home, with an
[MCP](https://modelcontextprotocol.io) server beside it. Claude Code, or any
other MCP client, can use it from any of your devices. You see the same browser
on a web page of your own.

- **An agent can do nothing until you allow it.** It says what it wants to do,
  and you allow it or not. Stop it at any moment.
- **Without your accounts, unless you say otherwise.** An agent gets an empty
  browser session of its own, or yours with the sites you are signed in to. You
  choose, for each task.
- **You see what it does**, live, with the reason it gives. Afterwards there is
  a history with pictures.
- **You sign in, never the agent.** It asks you to log in, enter a code or
  answer an "are you human" check, and waits. While you type a password, it is
  kept off the page.
- **Your hands come first.** While you type or click, agents wait.
- **It stays off your home network**, and off email, banks, government sites and
  password managers.

For whom: people who run a home server and want agents to use websites that
refuse a data centre, or that they are signed in to.

## Before you start

- A machine with Docker, x86-64 (Google has no Chrome for ARM Linux), and up to
  4 GB of memory for it.
- A reverse proxy with https, if you want to reach it from other devices.
- Google Chrome is not in the image, because Google's terms do not let others
  pass it on. The container downloads it from Google when it first starts, about
  150 MB. By using it you agree to
  [Google's terms](https://www.google.com/chrome/terms/).

## The three secrets

You make these up yourself, before the first start. They are not accounts or
passwords you already have. Let a command make them, and make each one different:

| Setting | What it is for | Who gets it | Make it with |
|---|---|---|---|
| `MCP_TOKEN` | Lets an agent connect and ask for access | Your agents' settings. You never type it | `openssl rand -hex 32` |
| `PAGE_PASSWORD` | Logs you in to your page, where you allow agents | Only you. An agent that has it can allow itself | `openssl rand -hex 12` |
| `VNC_PASSWORD_OWN` | Opens the browser on that page, after you log in | Only you | `openssl rand -hex 4` |

Keep the two passwords in your password manager. `MCP_TOKEN` needs at least 32
characters and `PAGE_PASSWORD` at least 16. Of `VNC_PASSWORD_OWN` only the first
8 count, so a longer one is no safer.

## Try it on your own computer

This makes the three secrets for you and shows the two passwords to save:

```bash
git clone https://github.com/cobrowser-ai/cobrowser && cd cobrowser
./build.sh

export MCP_TOKEN=$(openssl rand -hex 32)
export PAGE_PASSWORD=$(openssl rand -hex 12)
export VNC_PASSWORD_OWN=$(openssl rand -hex 4)
echo "page: $PAGE_PASSWORD   browser: $VNC_PASSWORD_OWN"

docker run -d --name cobrowser --shm-size 512m \
  --cap-add NET_ADMIN --security-opt seccomp=unconfined \
  -e MCP_TOKEN -e PAGE_PASSWORD -e VNC_PASSWORD_OWN \
  -e PUBLIC_URL=http://localhost:8930 \
  -e BROWSER_TIMEZONE=Europe/London -e BROWSER_LANGUAGES=en-GB,en \
  -v cobrowser-data:/data -p 127.0.0.1:8930:8930 \
  ghcr.io/cobrowser-ai/cobrowser:latest

claude mcp add --scope user --transport http cobrowser \
  http://localhost:8930/mcp --header "Authorization: Bearer $MCP_TOKEN"
```

Open http://localhost:8930, log in with the page's password, and give the
browser's password in the box that follows. Then start Claude Code and ask it to
open a page with Cobrowser. It appears on your page, asking for access.

`--cap-add` and `--security-opt` make it safer, however the second one looks:
[how it works](docs/how-it-works.md) has what each does.

## On a server

[`nas/docker-compose.yml`](nas/docker-compose.yml) has every setting, with what
it does. [On TrueNAS](docs/truenas.md) has the steps, the reverse proxy
included; they are much the same elsewhere.

Other MCP clients take the address `https://<your address>/mcp` with the header
`Authorization: Bearer <MCP_TOKEN>`. The Claude desktop app takes it through a
bridge, which needs Node:

```json
{
  "mcpServers": {
    "cobrowser": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "https://<your address>/mcp",
               "--header", "Authorization: Bearer ${COBROWSER_TOKEN}"],
      "env": { "COBROWSER_TOKEN": "<MCP_TOKEN>" }
    }
  }
}
```

A client that cannot send a header, such as claude.ai's connectors, needs
`MCP_PATH_TOKEN: "1"` and then takes `https://<your address>/mcp/<MCP_TOKEN>`.

## What to know before you trust it

- **You allow an agent, not each step.** If you allow it with your accounts, it
  reaches every site you are signed in to, bar the blocked ones, until it is
  finished or you stop it. A web page can
  carry text that talks an agent into something. Sign in only where you can live
  with that.
- **The history has pictures of what was on screen**, your accounts included. It
  stays on your server, for 7 days by default.
- **It behaves like a person at home.** The mouse moves along a curve, keys come
  one by one, and Chrome reports your time zone, your languages and a desktop's
  fonts, and not that it is automated. Sites refuse a browser that looks like a server's, also when you sign in
  yourself. It is meant for your own accounts and a person's pace, not for
  scraping. It never answers a human check, and a site's own rules still apply to
  you.
- **Everyone at home shares the address.** A site that bans it bans all of you.

[SECURITY.md](SECURITY.md) has what is protected, what is not, and how to report
a problem.

## More

- [How it works, and what protects you](docs/how-it-works.md), with the tools
- [Using the browser yourself](docs/using-it.md): pasting, extensions, languages,
  a fresh profile
- [On TrueNAS](docs/truenas.md)
- [Working on it](docs/development.md)

## License

[GPL-3.0](LICENSE). Cobrowser is not made or endorsed by Google, Anthropic or
Cobrowse.io. Google Chrome is Google's, under its own terms.
