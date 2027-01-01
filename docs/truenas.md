# On TrueNAS

Any machine with Docker does; these are the steps for TrueNAS (25.04) with Nginx
Proxy Manager.

## Installing

First a dataset for your sign-ins, history and notes: Datasets > Add Dataset,
for example `cobrowser`, with the **Generic** preset. Do not share it over SMB or
NFS: whoever reads it has your sign-ins. That goes for its snapshots too. Leave its
permissions as they are once the app has run: the files in it have owners that
Chrome needs.

Then Apps > Discover Apps > Custom App > Install via YAML, and paste
`nas/docker-compose.yml` with its values filled in:

- `MCP_TOKEN`, `PAGE_PASSWORD` and `VNC_PASSWORD_OWN`: three different secrets
  that you make up. [The three secrets](../README.md#the-three-secrets) has what
  each is for and the command that makes it. Those commands give letters and
  digits only. If you choose a password with special characters, put it in
  single quotes, with `$$` for each `$` and `''` for each `'`: Compose reads a
  `$` as the start of a variable, even between quotes, so part of the password
  vanishes;
- `PUBLIC_URL`: the address below, so a tool can tell the agent where you
  take over;
- under `volumes`, `/mnt/POOL/cobrowser`: the path of that dataset.

The first start downloads Chrome from Google, about 150 MB, so give it a few
minutes. It is kept on `/data` for the next start.

The log then says `[cobrowser] MCP on :8930/mcp`, and
`http://<NAS>:30930/healthz` answers `ok`.

## A name and https

Nginx Proxy Manager: Hosts > Proxy Hosts > Add Proxy Host:

- domain `browser.example.com` (a name of yours that points at the NAS);
- scheme `http`, forward hostname the NAS's address, port `30930`;
- **Websockets Support** on. It is off for a new proxy host, and without it
  your page opens and agents work, but the browser view never connects;
- SSL: request a Let's Encrypt certificate, **Force SSL** on. The token
  must never travel over plain http.
- Advanced, so a long wait for you (`ask_user`) and the MCP event stream are not
  cut off: `proxy_read_timeout 600s; proxy_buffering off;`

If the browser view does not connect, look for `VNC viewer connected` in the
app's log. If it is not there, the request did not get through: check
**Websockets Support**. To check it from outside, without logging in:

```bash
curl -s --http1.1 -o /dev/null -w '%{http_code}\n' \
  -H 'Connection: Upgrade' -H 'Upgrade: websocket' \
  https://<your address>/vnc/websockify
```

`403` is good: the request came through and was refused for having no login.
`302` means that Websockets Support is off.

Port 30930 is also open on the home network; requests there need the token
or the page's password too.

## Updating

The YAML's `pull_policy: always` fetches the newest image
whenever the app is deployed, so stop and start
the app (or Edit > Save). If GitHub's registry cannot be reached then, the app
does not start until it can.

A stop has Chrome close first (`nas/close-chrome.mjs`), so what you signed in to
a moment before stays, also over an update.

The page says when there is a newer image, with what changed, and links to
`UPDATE_URL` (the NAS's Apps page) when that is set. It installs nothing
itself, unless you set up the button below. `build.sh` stamps each image with its date, its commit and the last 50
commits, in the labels, and the server reads those of `latest` from GitHub's registry
(`mcp/src/updates.ts`): only while the page is open, once an hour at most, and
never with `UPDATE_CHECK=0`.

## One for each person

Cobrowser is one browser for one person, so each person gets an app of their own.
Install it again under another name, with these values different in its YAML. For
someone called Sam:

| In the YAML | For Sam |
|---|---|
| `container_name` | `cobrowser-sam` |
| `MCP_TOKEN`, `PAGE_PASSWORD`, `VNC_PASSWORD_OWN` | three new ones |
| `PUBLIC_URL` | an address of Sam's own, with its own proxy host |
| `ports` | `"30931:8930"`: another port before the colon |
| `volumes` | `/mnt/POOL/cobrowser-sam:/data`: a dataset of Sam's own |

Make the dataset before the first start, or Docker makes a plain folder there. Two
apps on one dataset would share a Chrome profile and can damage it.

With [the update button](#the-update-button), the updater in Sam's YAML also needs a
`container_name` and an `UPDATE_TOKEN` of its own, and `TRUENAS_APP` set to the
name of Sam's app.

Each app can take up to 4 GB of memory. And whoever manages the NAS can read every
dataset, sign-ins included: tell people that before they sign in to anything.

## Moving from a volume

Earlier versions of the YAML kept everything in a Docker volume,
`cobrowser-data`. TrueNAS deletes that together with the app. To move to a
dataset, without losing your sign-ins:

1. Make the dataset, as under [Installing](#installing).
2. Stop the app. Do not delete it.
3. In the TrueNAS shell, look up the volume's full name with
   `sudo docker volume ls | grep cobrowser`. It is `ix-`, the app's name, then
   `_cobrowser-data`: for an app called `cobrowser`, the name below. Put yours in
   its place, and copy it:

   ```bash
   sudo docker run --rm --entrypoint sh \
     -v ix-cobrowser_cobrowser-data:/from:ro \
     -v /mnt/POOL/cobrowser:/to \
     ghcr.io/cobrowser-ai/cobrowser:latest \
     -c 'cp -a /from/. /to/ && ls /to'
   ```

   It lists `sessions` and `history`, among others. Nothing listed means that
   the volume's name was wrong.
4. In the app's YAML, put `/mnt/POOL/cobrowser:/data` in place of
   `cobrowser-data:/data`, and remove the `volumes:` block at the end. Save, and
   start the app.

The old volume stays, with a copy of your sign-ins. When the app works from the
dataset, remove it, by the same name as in step 3:
`sudo docker volume rm ix-cobrowser_cobrowser-data`.

## The update button

Off unless you set it up. A container cannot replace its own image, so the
button has TrueNAS do it, over its API (`app.pull_images`, which fetches the
image and starts the app again).

**What it costs:** a TrueNAS API key on the NAS that can change, add and delete
every app, and so in effect take over the NAS. It sits in a small container of
its own, `updater` (`mcp/src/updater.ts`, the same image), never in the one with
the browser. That container publishes no port, takes nothing from the caller
but `UPDATE_TOKEN`, and only ever updates the app in `TRUENAS_APP`, after
checking that it runs this image. If you rarely update, leave it off.

1. On TrueNAS, make a group, a privilege for that group with only the role
   `APPS_WRITE` (Credentials > Groups > Privileges), and a user in that group,
   without a password. Then an API key for that user (My API Keys, in the menu
   at the top right). It is shown once.
2. In the app's YAML, uncomment `updater` and `UPDATE_TOKEN`, and fill them in.
   `UPDATE_TOKEN` is the same in both places and not the `MCP_TOKEN`.
3. `TRUENAS_URL` is TrueNAS's own https address and port, not the name a
   reverse proxy gives it. TrueNAS revokes a key that reaches it over http, and
   it only sees the last stretch: https to a proxy that goes on over http counts
   as http.
4. When an update is there, the page says that the certificate cannot be checked,
   with its fingerprint. Compare that with the one your browser shows for the
   same address, and put it in `TRUENAS_CERT_SHA256`. The key is not sent before
   the certificate is right.

What is wrong with the setup, the page says where the button would be, and the
updater's log too. While an agent has access the button says **Update anyway**.
When the fetch fails, nothing is stopped. When starting the app fails after it,
the page cannot come back: it says so after 5 minutes, and you start the app on
TrueNAS.

## The firewall

Under the proxy, if you have root on the NAS: keep the container off the
home network at the firewall as well. As root, with the subnet Docker gave
the app's network (`docker network inspect <its network>`):

```bash
SUBNET=172.x.y.0/16   # from the inspect
for net in 10.0.0.0/8 172.16.0.0/12 192.168.0.0/16 100.64.0.0/10 169.254.0.0/16; do
  iptables -I DOCKER-USER -s "$SUBNET" -d "$net" -j REJECT
done
iptables -I DOCKER-USER -s "$SUBNET" -d "$SUBNET" -j RETURN
iptables -I DOCKER-USER -s "$SUBNET" -m conntrack --ctstate ESTABLISHED,RELATED -j RETURN
```

DNS still works if the NAS forwards it from Docker's own resolver; check
`docker exec cobrowser getent hosts example.com` afterwards. Rules in
`DOCKER-USER` are lost on a reboot unless the NAS saves them.
