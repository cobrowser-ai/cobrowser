/**
 * What chrome-common.sh does around a launch: one open profile at a time, its
 * flags, its languages and the VNC servers. The shell
 * functions are run for real, with stand-ins for the switch of user, `chown`
 * and `find`, because a test is not root. The whole was tried in a container;
 * chrome-policies/README.md.
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const file = (name: string) => readFileSync(fileURLToPath(new URL(name, import.meta.url)), "utf8");
const common = file("../chrome-common.sh");

function shellFunction(name: string): string {
  const found = new RegExp(`^${name}\\(\\) \\{\\n[\\s\\S]*?^\\}$`, "m").exec(common);
  assert.ok(found, `${name}() is in chrome-common.sh`);
  return found[0];
}

let sessions: string;
const profile = (name: string) => join(sessions, "chrome-profiles", name);
const mode = (dir: string) => statSync(dir).mode & 0o777;

/** Stand-ins: Chrome's user may write nowhere, and `chown` is written down. */
const STAND_INS = `
as_user() { case "$1" in test) return \${USER_WRITES:-1};; ls) [ "$(stat -c %a "$2")" != 700 ];; *) "$@";; esac; }
chown() { echo "chown $*" >> "$CHOWNED"; return \${CHOWN:-0}; }
CHROME_AS=(as_user); CHROME_RUN_AS=browser; CHROME_GROUP=browser
`;

function run(script: string, env: Record<string, string> = {}) {
  const chowned = join(sessions, "chowned");
  writeFileSync(chowned, "");
  const done = spawnSync("bash", ["-c", `set -e\n${STAND_INS}\n${script}`], {
    encoding: "utf8",
    env: {
      ...process.env,
      CHOWNED: chowned,
      SESSION_DIR: join(sessions, "chrome-user-data"),
      PROFILES_DIR: join(sessions, "chrome-profiles"),
      ...env,
    },
  });
  return { status: done.status, chowned: readFileSync(chowned, "utf8") };
}

beforeEach(() => {
  sessions = mkdtempSync(join(tmpdir(), "cobrowser-apart-"));
  for (const dir of ["chrome-user-data", "chrome-profiles"]) mkdirSync(join(sessions, dir));
  for (const name of ["profile-7", "profile-8", "profile-idle"]) mkdirSync(profile(name));
  for (const dir of [profile("profile-7"), profile("profile-8")]) chmodSync(dir, 0o755);
});

describe("the other accounts' profiles", () => {
  const lock = (current: string, env?: Record<string, string>) =>
    run(`${shellFunction("lock_other_profiles")}\nlock_other_profiles '${current}'`, env);

  it("are root's and closed while Chrome runs on one", () => {
    const { status, chowned } = lock(profile("profile-8"));
    assert.equal(status, 0);
    for (const dir of [
      profile("profile-7"),
      profile("profile-idle"),
      join(sessions, "chrome-user-data"),
    ]) {
      assert.match(chowned, new RegExp(`^chown -h 0:0 .*${dir}$`, "m"));
      assert.equal(mode(dir), 0o700);
    }
    assert.doesNotMatch(chowned, /profile-8/);
    assert.equal(mode(profile("profile-8")), 0o755);
  });

  it("are left alone through a link, and where the user could swap the name", () => {
    symlinkSync("/etc", profile("profile-9"));
    assert.doesNotMatch(lock(profile("profile-8")).chowned, /profile-9/);
    assert.equal(lock(profile("profile-8"), { USER_WRITES: "0" }).chowned, "");
  });

  it("do not stop the launch when the owner can't be changed", () => {
    assert.equal(lock(profile("profile-8"), { CHOWN: "1" }).status, 0);
  });

  it("are closed before each launch, after everything of the user's has ended", () => {
    assert.match(
      common,
      /if ! end_chromes_processes; then\n[^\n]*\n\s+sleep 10\n\s+continue\n\s+fi\n\s+clear_leftovers\n\s+lock_other_profiles "\$UDD"\n\s+case "\$\(profile_state "\$UDD"\)" in/,
    );
  });
});

describe("what the last person left running", () => {
  const end = (pkill: string) =>
    run(
      `${pkill}\nsleep() { :; }\n${shellFunction("end_chromes_processes")}\nend_chromes_processes`,
    );

  it("is ended until there is nothing left", () => {
    const { status, chowned } = end(
      'n=0; pkill() { n=$((n + 1)); echo "try $n" >> "$CHOWNED"; [ $n -lt 4 ]; }',
    );
    assert.equal(status, 0);
    assert.equal(chowned.trim().split("\n").length, 4);
  });

  it("keeps Chrome from starting when it does not end", () => {
    assert.equal(end("pkill() { :; }").status, 1);
  });
});

describe("Chrome's flags", () => {
  // Chrome reads only the last --disable-features, so a second one would undo the first.
  it("open no page of Chrome's own that the server takes for a tab", () => {
    const flags = common.match(/^ *"?--disable-features=[^"\s]+/gm) ?? [];
    assert.equal(flags.length, 1);
    assert.match(flags[0], /[=,]WebUIOmniboxPopup(,|$)/);
  });

  // The same goes for --enable-features.
  it("let the middle button scroll", () => {
    const flags = common.match(/^ *"?--enable-features=[^"\s]+/gm) ?? [];
    assert.equal(flags.length, 1);
    assert.match(flags[0], /[=,]MiddleClickAutoscroll(,|$)/);
  });

  // Without WebGL a browser looks like a server: Amazon's sign-in blocked one.
  it("draw WebGL on the CPU rather than not at all", () => {
    assert.match(common, /^ {2}--use-angle=swiftshader$/m);
    assert.doesNotMatch(common, /^ {2}--disable-gpu$/m);
  });
});

describe("the VNC servers", () => {
  it("listen on no IPv6 address but the container's own", () => {
    const starts = common.match(/x11vnc -display(?:.*\\\n)+/g) ?? [];
    assert.equal(starts.length, 2);
    for (const start of starts) {
      const port = /-rfbport ("[^"]+")/.exec(start)?.[1];
      assert.ok(port);
      assert.ok(start.includes(`-rfbportv6 ${port} `), start);
      assert.ok(start.includes("-listenv6 ::1 "), start);
    }
  });

  it("take no commands from the programs on the screen they show", () => {
    const starts = common.match(/x11vnc -display(?:.*\\\n)+/g) ?? [];
    assert.equal(starts.length, 2);
    for (const start of starts) {
      assert.match(start, / -noremote /);
      assert.match(start, / -novncconnect /);
    }
  });

  // A pasted password stayed when the viewer was closed right after the paste.
  it("keep no pasted text: only the bridge has it, for a limited time", () => {
    const starts = common.match(/x11vnc -display(?:.*\\\n)+/g) ?? [];
    assert.equal(starts.length, 2);
    for (const start of starts) {
      assert.match(start, / -nosetclipboard /);
      assert.match(start, / -nosetprimary /);
    }
    assert.match(common, /^CLIPBOARD_SECONDS=\d+$/m);
    assert.match(common, /timeout "\$CLIPBOARD_SECONDS" xclip -quiet -i -selection clipboard/);
    // Only its own text, after its time: taken out at once, it took the next paste with it.
    assert.match(common, /sleep "\$CLIPBOARD_SECONDS"\n\s+if \[ .* = "\$text" \]; then xprop -root -remove CUT_BUFFER0; fi/);
  });
});

describe("background networking", () => {
  /** The flags launch_args() gives, one a line, with or without the file. */
  const flags = (file: string) => {
    const result = spawnSync(
      "bash",
      [
        "-c",
        `${shellFunction("launch_args")}
        CHROME_ARGS=(--no-first-run --disable-background-networking --disable-sync)
        BACKGROUND_NETWORKING_FILE="$1"
        launch_args
        printf '%s\\n' "\${LAUNCH_ARGS[@]}"`,
        "_",
        file,
      ],
      { encoding: "utf8" },
    );
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim().split("\n");
  };

  it("is off for a launch, unless the file is there", () => {
    const dir = mkdtempSync(join(tmpdir(), "bgnet-"));
    const there = join(dir, "extensions.json");
    assert.deepEqual(flags(""), ["--no-first-run", "--disable-background-networking", "--disable-sync"]);
    assert.deepEqual(flags(there), ["--no-first-run", "--disable-background-networking", "--disable-sync"]);
    writeFileSync(there, "{}");
    assert.deepEqual(flags(there), ["--no-first-run", "--disable-sync"]);
  });

  it("is what each launch is started with", () => {
    assert.match(common, /^ {4}launch_args$/m);
    assert.match(common, /google-chrome-stable "\$\{RUN_SANDBOX\[@\]\}" "\$\{LAUNCH_ARGS\[@\]\}"/);
  });
});

describe("the languages of a launch", () => {
  /** BROWSER_LANGUAGES and LANGUAGE after launch_languages(), with this file content (null: no file). */
  const languages = (content: string | null, fallback = "nl-NL,nl,en-US,en") => {
    const dir = mkdtempSync(join(tmpdir(), "lang-"));
    const file = join(dir, "languages");
    if (content !== null) writeFileSync(file, content);
    const result = spawnSync(
      "bash",
      [
        "-c",
        `${shellFunction("launch_languages")}
        LANG_TAG='[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*'
        CHROME_ENV=(env -u X)
        DEFAULT_BROWSER_LANGUAGES="$2"
        LANGUAGES_FILE="$1"
        launch_languages
        echo "$BROWSER_LANGUAGES"
        printf '%s ' "\${LAUNCH_ENV[@]}"`,
        "_",
        file,
        fallback,
      ],
      { encoding: "utf8" },
    );
    assert.equal(result.status, 0, result.stderr);
    const [list, env] = result.stdout.split("\n");
    return { list, env: env.trim() };
  };

  it("are the file's, while it holds a list", () => {
    assert.deepEqual(languages("en-US,en,nl-NL,nl\n"), {
      list: "en-US,en,nl-NL,nl",
      env: "env -u X LANGUAGE=en_US:en:nl_NL:nl",
    });
  });

  it("are the launcher's otherwise", () => {
    const fallback = { list: "nl-NL,nl,en-US,en", env: "env -u X LANGUAGE=nl_NL:nl:en_US:en" };
    assert.deepEqual(languages(null), fallback);
    assert.deepEqual(languages(""), fallback);
    assert.deepEqual(languages("en-US; rm -rf /"), fallback);
    assert.deepEqual(languages(null, ""), { list: "", env: "env -u X" });
  });

  it("are what each launch is started with", () => {
    assert.match(common, /^ {4}launch_languages$/m);
    assert.match(common, /"\$\{RUN_AS\[@\]\}" "\$\{LAUNCH_ENV\[@\]\}" google-chrome-stable/);
  });
});
