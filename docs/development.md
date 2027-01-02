# Working on it

```bash
./build.sh                                   # the base, then the image
cd base && npm test                          # the launcher and the policy
cd nas && node --test                        # the filter of system calls
cd mcp && npm ci && npm run check && npm test   # the server's types, and addresses
```

- `base/`: what Chrome needs, the screen, VNC, the launcher and the Chrome policy
  ([why each key](../base/chrome-policies/README.md)).
- `nas/`: the start script, the egress proxy, the filter of system calls, noVNC's
  Paste button, the agents' pointer over the picture and the example YAML.
- `mcp/`: the MCP server, your page and the updater.

Test in a real browser and a real container. `curl` passed here while the VNC
login failed in every browser.

## The name

- **CoBrowser** where the name stands alone: the logo, page titles, the README's
  heading. In the logo, "Co" is blue (`#2563eb`, on blue `#bcd2ff`).
- **Cobrowser** in sentences, in what agents read, and in messages.
- **cobrowser** in addresses, commands and settings.

## Chrome

Chrome is not in the image: Google's terms do not let others pass it on.
`base/install-chrome.sh` downloads it at the first start and checks it against
the checksum in `base/Dockerfile`. For a newer one:

```bash
base/scripts/chrome-pin.sh check     # is there a newer one
base/scripts/chrome-pin.sh update    # take it
```

Then build, go through "After a new Chrome" in the policy's README, and try the
image. A weekly workflow fails when the pin is behind.

## Releasing

Commit first: uncommitted changes get into the image but not into its list of
changes, which people see in the update notice. That list has the subjects of
`feat`, `fix`, `perf` and `build` commits. Build, try that image, then
`docker push` it. Don't build again in between: that makes another image.

## Only your page, without a browser

`mcp/preview/` runs the real server with a fake browser and made-up agents,
to work on your page without Chrome. Put `PAGE_PASSWORD=` (16 characters or
more, not the real one) in `mcp/preview/.env`, then `cd mcp && npm run preview`
and open http://localhost:3009. The update button works there too, on a made-up
TrueNAS (needs `openssl`). Where the browser goes there are buttons that
add agents: one that finishes, one that needs you, one that goes quiet, one that keeps working. A
change in `mcp/src/` restarts the server and reloads the page. It says nothing
about noVNC or about Chrome being cut off; use the container for those. It is
not in the image, and `/mcp` is closed there.
