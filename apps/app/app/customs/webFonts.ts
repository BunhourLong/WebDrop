/**
 * Web only (imported by index.web.js): registers an @font-face per font file
 * under the same name the fontFamily constants use. Android doesn't need this
 * — it ships the same files in the APK and finds them by file name.
 */
import * as f from './customFonts';

// The app is typed for React Native (no DOM lib); this file only runs on web.
declare const document: {
  createElement(tag: 'style'): { textContent: string };
  head: { appendChild(node: unknown): void };
};

const files: Record<string, string> = {
  Ionicons: require('@react-native-vector-icons/ionicons/fonts/Ionicons.ttf'),
  [f.Newsreader]: require('../../assets/fonts/Newsreader-Regular.ttf'),
  [f.NewsreaderItalic]: require('../../assets/fonts/Newsreader-Italic.ttf'),
  [f.NewsreaderMedium]: require('../../assets/fonts/Newsreader-Medium.ttf'),
  [f.NewsreaderMediumItalic]: require('../../assets/fonts/Newsreader-MediumItalic.ttf'),
  [f.NewsreaderSemiBold]: require('../../assets/fonts/Newsreader-SemiBold.ttf'),
  [f.NewsreaderBold]: require('../../assets/fonts/Newsreader-Bold.ttf'),
  [f.InstrumentSans]: require('../../assets/fonts/InstrumentSans-Regular.ttf'),
  [f.InstrumentSansItalic]: require('../../assets/fonts/InstrumentSans-Italic.ttf'),
  [f.InstrumentSansMedium]: require('../../assets/fonts/InstrumentSans-Medium.ttf'),
  [f.InstrumentSansSemiBold]: require('../../assets/fonts/InstrumentSans-SemiBold.ttf'),
  [f.InstrumentSansBold]: require('../../assets/fonts/InstrumentSans-Bold.ttf'),
};

const style = document.createElement('style');
style.textContent = Object.entries(files)
  .map(
    ([family, url]) =>
      `@font-face { font-family: '${family}'; src: url(${url}); }`,
  )
  .join('\n');
document.head.appendChild(style);
