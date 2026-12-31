# The base of Cobrowser's image: what Chrome needs, a virtual screen that VNC
# shows, and the launcher. ../nas/Dockerfile puts the MCP server, noVNC and the
# start script on top. ../build.sh builds both.
#
# Chrome itself is NOT in the image: Google's terms do not let others pass it
# on. The container fetches it from Google when it first starts
# (install-chrome.sh), the version and the bytes pinned below.

FROM ubuntu:26.04

# bash with pipefail for every RUN below, and in the images on top: under the
# default /bin/sh a pipe (`echo | sha256sum -c`) fails only if its LAST
# command does.
SHELL ["/bin/bash", "-o", "pipefail", "-c"]

ENV DEBIAN_FRONTEND=noninteractive
ENV DISPLAY=:99

# Google ships no arm64 Chrome for Linux. Said here, rather than by a .deb
# that does not install.
ARG TARGETARCH=amd64
RUN [ "$TARGETARCH" = amd64 ] || { echo "Chrome for Linux is amd64 only, not $TARGETARCH" >&2; exit 1; }

# Chrome's own libraries are not listed: its package below asks for them, and
# their names change between Ubuntu releases.
RUN apt-get update && apt-get install -y --no-install-recommends \
    # Downloads, the health check of the images on top, Node's .tar.xz
    ca-certificates curl xz-utils \
    # Display and VNC
    xvfb x11vnc \
    # The clipboard bridge between x11vnc and Chrome (chrome-common.sh, 2c)
    xclip x11-utils \
    # Real X11 key and mouse input, and pictures of the screen
    xdotool scrot \
    # Port forwarding, since Chrome's debugging port stays on loopback
    socat \
    # PID 1: passes signals on and cleans up processes that ended
    tini \
    # Chrome's preferences are written with it
    jq \
    && rm -rf /var/lib/apt/lists/*

# The fonts of an ordinary Linux desktop. Without them there is no emoji, only
# an empty box, and a site can tell which fonts there are. The Chinese,
# Japanese and Korean ones are 90 MB: an image that wants those adds
# fonts-noto-cjk itself. The build fails if one of the kinds is not there.
RUN apt-get update \
    && apt-get install -y --no-install-recommends \
       fonts-liberation fonts-dejavu-core fonts-noto-core fonts-noto-color-emoji \
    && rm -rf /var/lib/apt/lists/* \
    && fc-cache -f \
    && for family in 'Liberation Sans' 'DejaVu Sans' 'Noto Sans' 'Noto Color Emoji'; do \
         [ -n "$(fc-list ":family=$family" file)" ] || { echo "no font $family" >&2; exit 1; }; \
       done

# Google Chrome, one version and its exact bytes. `scripts/chrome-pin.sh
# update` rewrites the two lines below from Google's package index.
#
# WHICH VERSION: the current stable release, so the browser that renders pages
# from anywhere has the security fixes of the day.
#
# WHY PINNED: unpinned, a rebuild changes the browser with nothing to say so,
# or keeps an old one from the build cache. A pin makes a new Chrome a commit,
# and one that someone tried.
#
# WHY A POOL .deb, not `apt-get install pkg=<version>`: Google's apt repository
# only lists the current release, so a version pin against it works for about a
# week. The versioned .deb stays in the pool.
#
# WHY INSTALLED AND THEN REMOVED: installing it brings in the libraries it
# needs, whatever they are called in this Ubuntu. Its own files go again in the
# same step, so no layer of the image has them.
#
# The hold is needed: Chrome's package adds Google's repository, and an
# `apt-get upgrade` in an image on top would walk past the pin.
ARG CHROME_VERSION=159.0.8154.112-1
ARG CHROME_SHA256=41145cd1d7b45a1e6138cb5dd57af3ceadd500693c011638c9befc8be8cede84
RUN curl -fsSLo /tmp/google-chrome.deb \
       "https://dl.google.com/linux/chrome/deb/pool/main/g/google-chrome-stable/google-chrome-stable_${CHROME_VERSION}_amd64.deb" \
    && echo "${CHROME_SHA256}  /tmp/google-chrome.deb" | sha256sum -c - \
    && apt-get update \
    && apt-get install -y --no-install-recommends /tmp/google-chrome.deb \
    && rm /tmp/google-chrome.deb \
    && apt-mark hold google-chrome-stable \
    && rm -rf /var/lib/apt/lists/* \
    && google-chrome-stable --version \
    && rm -rf /opt/google/chrome \
    && printf '%s %s\n' "$CHROME_VERSION" "$CHROME_SHA256" > /etc/chrome-pin
COPY --chmod=755 install-chrome.sh /install-chrome.sh

# Node.js LTS from nodejs.org. Not from NodeSource's apt repository: when that
# refused a download once, apt quietly took Ubuntu's own package, without npm.
# Bump the version and the checksum together (nodejs.org/dist/vX/SHASUMS256.txt).
ARG NODE_VERSION=24.18.0
ARG NODE_SHA256=55aa7153f9d88f28d765fcdad5ae6945b5c0f98a36881703817e4c450fa76742
RUN curl -fsSLo /tmp/node.tar.xz \
       "https://nodejs.org/dist/v${NODE_VERSION}/node-v${NODE_VERSION}-linux-x64.tar.xz" \
    && echo "${NODE_SHA256}  /tmp/node.tar.xz" | sha256sum -c - \
    && tar -xJf /tmp/node.tar.xz -C /usr/local --strip-components=1 --no-same-owner \
       --exclude=README.md --exclude=LICENSE --exclude=CHANGELOG.md \
    && rm /tmp/node.tar.xz \
    && node --version && npm --version

# The user Chrome runs as (chrome-common.sh, "Who runs Chrome"). Profiles
# on a volume belong to its id, so that must not change.
RUN groupadd --gid 10001 browser \
    && useradd --uid 10001 --gid 10001 --create-home --shell /usr/sbin/nologin browser \
    && mkdir -p /data/sessions/chrome-user-data

# What the browser refuses, whoever is at its keyboard: chrome-policies/README.md.
# An image on top adds a file of its own next to this one.
COPY chrome-policies/managed/ /etc/opt/chrome/policies/managed/

# The launcher. An image's start script sets its variables and sources it.
COPY --chmod=755 chrome-common.sh /chrome-common.sh

ENTRYPOINT ["tini", "--"]
