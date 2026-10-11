/**
 * Font names for the WebDrop UI (design direction C — "quiet editorial").
 * Imported as `import { Newsreader, InstrumentSans } from '@customs/customFonts'`.
 *
 * Two families only:
 *   Newsreader      — serif display: screen titles, tab/nav labels, device
 *                     names, the big numbers (progress %, PIN digits), italic
 *                     glyph labels.
 *   Instrument Sans — everything else: body, captions, buttons.
 *
 * Both are open-source (SIL OFL) and free to bundle:
 *   https://fonts.google.com/specimen/Newsreader
 *   https://fonts.google.com/specimen/Instrument+Sans
 *
 * ── Where the files live ───────────────────────────────────────────────
 * The constants below are TTF *file names* (no extension). The static files
 * are in apps/app/assets/fonts/ (one copy for both platforms):
 *   - Android: android/app/build.gradle adds apps/app/assets to the APK's
 *     assets, so they land in assets/fonts/, where RN resolves fontFamily by
 *     file name. Rebuild the APK after adding a file.
 *   - iOS: an Xcode folder reference copies them in; Info.plist UIAppFonts
 *     lists each file.
 * Adding a weight = drop the .ttf in assets/fonts, add it to UIAppFonts, add
 * a constant here. (apps/web loads the same families from Google Fonts.)
 *
 * Do NOT combine these with `fontWeight` / `fontStyle` on Android — the weight
 * is baked into the file. Pick the right constant instead.
 */

import { Platform } from 'react-native';

/* ── Newsreader (serif display) ───────────────────────────────────────── */
// iOS looks fonts up by PostScript name, which for these
// Newsreader files is `Newsreader16pt16pt-*`, not the file name.
const newsreader = (style: string) =>
  Platform.OS === 'ios' ? `Newsreader16pt16pt-${style}` : `Newsreader-${style}`;
export const Newsreader = newsreader('Regular');
export const NewsreaderItalic = newsreader('Italic');
export const NewsreaderMedium = newsreader('Medium');
export const NewsreaderMediumItalic = newsreader('MediumItalic');
export const NewsreaderSemiBold = newsreader('SemiBold');
export const NewsreaderBold = newsreader('Bold');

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
  /** Subtitles, meta lines. */
  bodyMedium: InstrumentSansMedium,
  /** Buttons, section labels. */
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
