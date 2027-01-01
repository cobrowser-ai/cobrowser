# Cobrowser's image: the base (../base: Chrome's launcher, the screen, VNC, the
# policy and the common fonts), with the MCP server, noVNC and the start script.
# Built by ../build.sh (context: the repo root), which builds BASE first.
ARG BASE
FROM ${BASE}

# noVNC's web client, pinned by checksum. (Ubuntu's package pulls in a
# second Node and Python's websockify; the MCP server bridges the socket.)
ARG NOVNC_VERSION=1.6.0
ARG NOVNC_SHA256=5066103959ef4e9b10f37e5a148627360dd8414e4cf8a7db92bdbd022e728aaa
RUN curl -fsSL -o /tmp/novnc.tgz "https://github.com/novnc/noVNC/archive/refs/tags/v${NOVNC_VERSION}.tar.gz" \
 && echo "${NOVNC_SHA256}  /tmp/novnc.tgz" | sha256sum -c - \
 && mkdir -p /opt/novnc \
 && tar xzf /tmp/novnc.tgz -C /opt/novnc --strip-components=1 \
      "noVNC-${NOVNC_VERSION}/app" "noVNC-${NOVNC_VERSION}/core" \
      "noVNC-${NOVNC_VERSION}/vendor" "noVNC-${NOVNC_VERSION}/vnc.html" \
      "noVNC-${NOVNC_VERSION}/package.json" "noVNC-${NOVNC_VERSION}/defaults.json" \
      "noVNC-${NOVNC_VERSION}/mandatory.json" \
 && rm /tmp/novnc.tgz

# Chinese, Japanese and Korean characters, which the base leaves out for their
# size: without them they are empty boxes on the screen and in an agent's
# pictures. The build fails if the font is not there after all.
RUN apt-get update \
 && apt-get install -y --no-install-recommends fonts-noto-cjk \
 && rm -rf /var/lib/apt/lists/* \
 && fc-cache -f \
 && [ -n "$(fc-list ':family=Noto Sans CJK JP' file)" ]

# The MCP server runs as a user of its own, not root and not Chrome's, and so
# does the egress proxy.
RUN useradd --system --uid 10002 --no-create-home --shell /usr/sbin/nologin agent \
 && useradd --system --uid 10003 --no-create-home --shell /usr/sbin/nologin egress

# For the rule that keeps Chrome's own user inside the container (start.sh).
RUN apt-get update \
 && apt-get install -y --no-install-recommends nftables \
 && rm -rf /var/lib/apt/lists/*

# The VNC server takes no commands from programs on the screen it shows.
# Chrome is one of them, and x11vnc runs as root, whom that rule does not
# hold: as Chrome's user, one command had it connect to a device next to the
# container, and another had it listen on every address (tried). x11vnc reads
# this file as it starts.
RUN printf '%s\n' noremote novncconnect > /root/.x11vncrc

WORKDIR /cobrowser/mcp
COPY mcp/package.json mcp/package-lock.json ./
RUN PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm ci --omit=dev --no-audit --no-fund \
 && npm cache clean --force
COPY mcp/src ./src

# A button in noVNC's control bar, last before Disconnect, to the browser's
# own page (/browser: extensions, languages, a fresh profile, sign out). The build fails if
# noVNC's page no longer has the place it goes.
RUN grep -q '<!-- Connection controls -->' /opt/novnc/vnc.html \
 && sed -i 's|^\( *\)<!-- Connection controls -->|\1<a href="/browser" target="_top" title="Browser: extensions, languages, fresh profile, sign out"><img alt="Browser" src="app/images/power.svg" class="noVNC_button"></a>\n\n&|' /opt/novnc/vnc.html \
 && grep -q 'href="/browser"' /opt/novnc/vnc.html

# noVNC takes the server its viewer connects to from its own address (host,
# port and path, in the query or after the #), so a link to the user's page
# could put someone else's VNC server in the viewer, where the user types
# passwords. What mandatory.json holds wins over the address: always this
# host's own /vnc/websockify. The build fails if noVNC's page no longer reads
# that file. (The MCP server's connect-src for /vnc/ is the second lock.)
RUN grep -q "fetch('./mandatory.json')" /opt/novnc/vnc.html \
 && printf '%s\n' '{"host": "", "port": 0, "path": "websockify"}' > /opt/novnc/mandatory.json

# Pasting from the user's own device: a Paste button above the picture, and
# Ctrl+V. Before noVNC's own script, which it changes a little. The build fails
# if noVNC's page no longer has the place it goes.
COPY --chmod=644 nas/paste.js /opt/novnc/paste.js
RUN grep -q '<script type="module" crossorigin="anonymous" src="app/error-handler.js"></script>' /opt/novnc/vnc.html \
 && sed -i 's|^\( *\)<script type="module" crossorigin="anonymous" src="app/error-handler.js"></script>|&\n\1<script type="module" src="paste.js"></script>|' /opt/novnc/vnc.html \
 && grep -q 'src="paste.js"' /opt/novnc/vnc.html

# An agent's pointer over the picture, and what it does under it. After
# paste.js, whose bar it uses.
COPY --chmod=644 nas/agents-live.js /opt/novnc/agents-live.js
RUN sed -i 's|^\( *\)<script type="module" src="paste.js"></script>|&\n\1<script type="module" src="agents-live.js"></script>|' /opt/novnc/vnc.html \
 && grep -q 'src="agents-live.js"' /opt/novnc/vnc.html

COPY --chmod=755 nas/start.sh /cobrowser/start.sh
COPY --chmod=644 nas/egress-proxy.mjs nas/direct-check.mjs nas/syscall-filter.mjs nas/close-chrome.mjs /cobrowser/

# The filters of system calls start.sh puts on when Docker's own is off, which
# is what Chrome's sandbox takes. The build fails if the kernel does not load them.
RUN node /cobrowser/syscall-filter.mjs /cobrowser \
 && setpriv --seccomp-filter /cobrowser/container.bpf setpriv --seccomp-filter /cobrowser/no-namespaces.bpf true

# Which build this is, for the page's update notice (mcp/src/updates.ts).
# build.sh gives both, and puts them in the image's labels too. Last, since
# they change with every build.
ARG BUILD_COMMIT=
ARG BUILD_DATE=
ENV BUILD_COMMIT=${BUILD_COMMIT} BUILD_DATE=${BUILD_DATE}

EXPOSE 8930
HEALTHCHECK --interval=30s --timeout=5s --start-period=300s \
  CMD curl -fsS http://127.0.0.1:8930/healthz >/dev/null || exit 1

# Where this was before the project was renamed: the updater's entrypoint in an
# app's YAML from then names it.
RUN ln -s /cobrowser /agent-browser

WORKDIR /
ENTRYPOINT ["tini", "--", "/cobrowser/start.sh"]
CMD []
