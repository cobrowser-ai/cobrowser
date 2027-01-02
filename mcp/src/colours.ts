/**
 * The colours of the user's pages, light and dark, as the device they are on
 * says. Each page puts this in its style (%%COLOURS%%) and uses the names.
 * nas/paste.js, on noVNC's page, has the few it needs itself.
 *
 * Text on one of the four fills (--stop, and the blue, orange and green of an
 * agent's state) is white in both. --strong is the main button: dark on light,
 * light on dark, with --on-strong for its text. --private is a private window:
 * dark in both, as in Chrome, with white text. --no is the button that says no,
 * with --bad for its text. .co is the "Co" of the logo.
 */
export const COLOURS = `:root{color-scheme:light dark;
--page:#f4f4f2;--card:#fff;--ink:#1d1d1b;--soft:#444;--faint:#666;--line:#ccc;
--strong:#1d1d1b;--on-strong:#fff;--quiet:#e4e4e0;--need:#e8effd;
--bad:#a40000;--busy:#a34700;--good:#1a6a1a;--blue:#2563eb;--stop:#a40000;--private:#3a4152;--no:#fbe3e0}
@media (prefers-color-scheme:dark){:root{
--page:#15171c;--card:#21242c;--ink:#eceff6;--soft:#bcc1cc;--faint:#9ea4b1;--line:#434957;
--strong:#eceff6;--on-strong:#15171c;--quiet:#363b47;--need:#1f2c4d;
--bad:#ff8f85;--busy:#ffb066;--good:#7fd08a;--blue:#86adff;--stop:#b92323;--private:#4d566b;--no:#472629}}
.co{color:var(--blue)}`;
