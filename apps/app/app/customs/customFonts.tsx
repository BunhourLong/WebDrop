/**
 * Font names for the WebDrop UI (design direction C — "quiet editorial").
 * Imported as `import { Newsreader, InstrumentSans } from '@customs/customFonts'`.
 *
 * Two families only:
 *   Newsreader      — serif display: screen titles, device names, the big
 *                     numbers (progress %, PIN digits), italic glyph labels.
 *   Instrument Sans — everything else: body, captions, buttons, tab labels.
 *
 * Both are open-source (SIL OFL) and free to bundle:
 *   https://fonts.google.com/specimen/Newsreader
 *   https://fonts.google.com/specimen/Instrument+Sans
 *
 * ── Android setup (once) ────────────────────────────────────────────────
 * On Android, React Native resolves `fontFamily` by the *file name* of the
 * TTF (without extension), so the constants below are file names, not CSS
 * family names. Ship STATIC ttf files (not the variable ones) at:
 *
 *   apps/app/assets/fonts/
 *     Newsreader-Regular.ttf
 *     Newsreader-Italic.ttf
 *     Newsreader-Medium.ttf
 *     Newsreader-MediumItalic.ttf
 *     Newsreader-SemiBold.ttf
 *     Newsreader-Bold.ttf
 *     InstrumentSans-Regular.ttf
 *     InstrumentSans-Italic.ttf
 *     InstrumentSans-Medium.ttf
 *     InstrumentSans-SemiBold.ttf
 *     InstrumentSans-Bold.ttf
 *
 * then add `assets: ['./assets/fonts']` to apps/app/react-native.config.js
 * and run `npx react-native-asset` from apps/app (copies them into
 * android/app/src/main/assets/fonts). Rebuild the APK afterwards.
 *
 * Do NOT combine these with `fontWeight` / `fontStyle` on Android — the weight
 * is baked into the file. Pick the right constant instead.
 * (Web build, later: map the same names to @font-face in index.web.js.)
 */

/* ── Newsreader (serif display) ───────────────────────────────────────── */
export const Newsreader = 'Newsreader-Regular';
export const NewsreaderItalic = 'Newsreader-Italic';
export const NewsreaderMedium = 'Newsreader-Medium';
export const NewsreaderMediumItalic = 'Newsreader-MediumItalic';
export const NewsreaderSemiBold = 'Newsreader-SemiBold';
export const NewsreaderBold = 'Newsreader-Bold';

/* ── Instrument Sans (body) ───────────────────────────────────────────── */
export const InstrumentSans = 'InstrumentSans-Regular';
export const InstrumentSansItalic = 'InstrumentSans-Italic';
export const InstrumentSansMedium = 'InstrumentSans-Medium';
export const InstrumentSansSemiBold = 'InstrumentSans-SemiBold';
export const InstrumentSansBold = 'InstrumentSans-Bold';

/* ── Semantic aliases (what each role of text uses) ───────────────────── */
export const fonts = {
  /** Screen titles ("Nearby", "History"), sheet titles, lead headlines. */
  display: NewsreaderMedium,
  /** Device names, file names, transfer counterpart — the serif list line. */
  name: NewsreaderMedium,
  /** Big numerals: progress %, PIN digits, keypad. */
  numeral: Newsreader,
  /** Italic serif micro-labels: "Win", "Mac", "mp4", timestamps, hints. */
  glyph: NewsreaderItalic,
  /** Default body copy. */
  body: InstrumentSans,
  /** Subtitles, meta lines, tab labels (inactive). */
  bodyMedium: InstrumentSansMedium,
  /** Buttons, active tab label, section labels. */
  bodySemiBold: InstrumentSansSemiBold,
  /** Rarely needed — bold emphasis inside body text. */
  bodyBold: InstrumentSansBold,
} as const;

export type FontRole = keyof typeof fonts;

/** Every file name the app expects — handy for a boot-time sanity check. */
export const ALL_FONT_FILES = [
  Newsreader,
  NewsreaderItalic,
  NewsreaderMedium,
  NewsreaderMediumItalic,
  NewsreaderSemiBold,
  NewsreaderBold,
  InstrumentSans,
  InstrumentSansItalic,
  InstrumentSansMedium,
  InstrumentSansSemiBold,
  InstrumentSansBold,
] as const;
