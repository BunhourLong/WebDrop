/**
 * Shared style tokens + StyleSheet for the WebDrop Android app.
 * Design direction C — "quiet editorial": warm paper, ink, one terracotta
 * accent, hairlines instead of cards, serif display type.
 *
 * Imported as `import _styles, { colors, spacing } from '@styles'`.
 *
 * Rules of the house:
 *   - One accent (colors.accent). Green is only for "trusted / done" dots.
 *   - No gradients, no drop-shadow decoration on flat surfaces. Shadows exist
 *     only for the bottom sheet and floating elements (see `shadow*`).
 *   - Dividers are hairlines (colors.hairline), not boxes.
 *   - Phone first; `tablet*` styles cap content width when width >= 600.
 *   - Fonts come from '@customs/customFonts' — never set fontWeight on
 *     Android, pick the weighted font constant instead.
 */
import { Dimensions, Platform, StyleSheet } from 'react-native';
import {
  fonts,
  Newsreader,
  NewsreaderItalic,
  NewsreaderMedium,
  NewsreaderSemiBold,
  InstrumentSans,
  InstrumentSansMedium,
  InstrumentSansSemiBold,
} from '@customs/customFonts';

/* ────────────────────────────────────────────────────────────────────────
 * Tokens
 * ──────────────────────────────────────────────────────────────────────── */

export const colors = {
  /* surfaces */
  paper: '#F7F3EC', // screen background
  paper2: '#EFE9DF', // selected row, pressed state, keypad key
  paperSheet: '#F7F3EC', // bottom-sheet surface (same as paper on purpose)
  white: '#FFFFFF',

  /* ink */
  ink: '#1F1B16', // primary text, primary button
  inkOnPaper: '#1F1B16',
  mute: '#7A7166', // secondary text, inactive tabs, glyph labels
  placeholder: '#9A9083',
  disabled: '#C9C1B4',
  onInk: '#F7F3EC', // text on ink buttons

  /* lines */
  hairline: '#D9D1C4',
  hairlineStrong: '#1F1B16',

  /* accent — terracotta, used sparingly */
  accent: '#8A3B1F',
  accentSoft: '#F2E3DB',
  onAccent: '#F7F3EC',

  /* status */
  ok: '#3E6B4A', // trusted, sent, done
  warn: '#8A3B1F', // "new" device, expiring PIN — same as accent by design
  danger: '#8A3B1F', // remove / decline text — same family, never a red badge

  /* overlays */
  scrim: 'rgba(31, 27, 22, 0.50)',
  scrimLight: 'rgba(31, 27, 22, 0.25)',

  /* platform glyph tints (used only if a filled avatar is ever needed) */
  platformWin: '#1B6EC2',
  platformMac: '#4B5563',
  platformIos: '#1F1B16',
  platformAndroid: '#3E6B4A',
} as const;

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24, // the page gutter
  xxl: 32,
  xxxl: 48,
} as const;

export const radius = {
  none: 0,
  sm: 6,
  md: 12,
  lg: 20,
  sheet: 28,
  pill: 999,
} as const;

export const hairline = StyleSheet.hairlineWidth;

export const fontSize = {
  /* Instrument Sans */
  // Floors per Apple's HIG: nothing under 12, secondary text ~13.5+.
  caption: 12,
  meta: 13.5,
  small: 14,
  body: 16,
  bodyLg: 17,
  /* Newsreader */
  glyph: 14, // italic micro label
  name: 18, // list line
  nameLg: 19,
  sheetTitle: 24,
  lead: 30,
  title: 36, // screen h1
  numeral: 56, // PIN digit
  numeralXl: 92, // progress %
} as const;

export const lineHeight = {
  tight: 1.0,
  snug: 1.15,
  body: 1.45,
  relaxed: 1.55,
} as const;

export const letterSpacing = {
  label: 1.1, // uppercase section labels (0.1em @ 11px)
  tight: -0.36, // -0.01em @ 36px
  tighter: -0.72, // -0.02em @ 36px
  numeral: -2.2, // -0.04em @ 56px
} as const;

export const layout = {
  screenWidth: Dimensions.get('window').width,
  screenHeight: Dimensions.get('window').height,
  tabletBreakpoint: 600,
  contentMaxWidth: 480, // tablets: keep the phone composition, centred
  tabBarHeight: 80,
  homeIndicatorInset: 8,
  touchTarget: 48,
  gutter: 24,
} as const;

export const isTablet = layout.screenWidth >= layout.tabletBreakpoint;

/* ────────────────────────────────────────────────────────────────────────
 * Shadows — only for the sheet and floating actions. Flat lists get none.
 * ──────────────────────────────────────────────────────────────────────── */

const shadow = (
  elevation: number,
  opacity: number,
  radiusPx: number,
  y: number,
) =>
  Platform.select({
    android: { elevation },
    default: {
      shadowColor: colors.ink,
      shadowOpacity: opacity,
      shadowRadius: radiusPx,
      shadowOffset: { width: 0, height: y },
    },
  })!;

export const shadows = {
  none: { elevation: 0 },
  sm: shadow(2, 0.06, 4, 1),
  md: shadow(6, 0.1, 10, 4),
  lg: shadow(12, 0.16, 24, 10), // bottom sheet
} as const;

/* ────────────────────────────────────────────────────────────────────────
 * StyleSheet
 * ──────────────────────────────────────────────────────────────────────── */

const _styles = StyleSheet.create({
  /* ── flex & layout ─────────────────────────────────────────────────── */
  flx1: { flex: 1 },
  flx2: { flex: 2 },
  flx3: { flex: 3 },
  flxGrow: { flexGrow: 1 },
  flxShrink: { flexShrink: 1 },
  row: { flexDirection: 'row' },
  rowCenter: { flexDirection: 'row', alignItems: 'center' },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  rowBaseline: { flexDirection: 'row', alignItems: 'baseline' },
  col: { flexDirection: 'column' },
  center: { alignItems: 'center', justifyContent: 'center' },
  alignCenter: { alignItems: 'center' },
  justifyEnd: { justifyContent: 'flex-end' },
  wrap: { flexWrap: 'wrap' },
  absoluteFill: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
  hidden: { display: 'none' },

  /* ── screens ───────────────────────────────────────────────────────── */
  screen: { flex: 1, backgroundColor: colors.paper },
  screenContent: { flex: 1, paddingBottom: layout.tabBarHeight },
  scrollContent: { paddingBottom: layout.tabBarHeight + spacing.xl },
  safeTop: { paddingTop: spacing.lg },

  /* ── padding / margin helpers ──────────────────────────────────────── */
  p0: { padding: 0 },
  pXs: { padding: spacing.xs },
  pSm: { padding: spacing.sm },
  pMd: { padding: spacing.md },
  pLg: { padding: spacing.lg },
  pXl: { padding: spacing.xl },
  phLg: { paddingHorizontal: spacing.lg },
  phXl: { paddingHorizontal: spacing.xl }, // the page gutter
  pvSm: { paddingVertical: spacing.sm },
  pvMd: { paddingVertical: spacing.md },
  pvLg: { paddingVertical: spacing.lg },
  pvXl: { paddingVertical: spacing.xl },
  ptXl: { paddingTop: spacing.xl },
  pbXl: { paddingBottom: spacing.xl },
  mtSm: { marginTop: spacing.sm },
  mtMd: { marginTop: spacing.md },
  mtLg: { marginTop: spacing.lg },
  mtXl: { marginTop: spacing.xl },
  mbSm: { marginBottom: spacing.sm },
  mbMd: { marginBottom: spacing.md },
  mbLg: { marginBottom: spacing.lg },
  mbXl: { marginBottom: spacing.xl },
  mhXl: { marginHorizontal: spacing.xl },
  gapXs: { gap: spacing.xs },
  gapSm: { gap: spacing.sm },
  gapMd: { gap: spacing.md },
  gapLg: { gap: spacing.lg },

  /* ── backgrounds ───────────────────────────────────────────────────── */
  bgPaper: { backgroundColor: colors.paper },
  bgPaper2: { backgroundColor: colors.paper2 },
  bgInk: { backgroundColor: colors.ink },
  bgAccentSoft: { backgroundColor: colors.accentSoft },
  bgWhite: { backgroundColor: colors.white },

  /* ── dividers ──────────────────────────────────────────────────────── */
  rule: {
    height: hairline,
    backgroundColor: colors.hairline,
    marginHorizontal: spacing.xl,
  },
  ruleFull: { height: hairline, backgroundColor: colors.hairline },
  ruleStrong: { height: 1, backgroundColor: colors.hairlineStrong },
  borderTop: { borderTopWidth: hairline, borderTopColor: colors.hairline },
  borderBottom: {
    borderBottomWidth: hairline,
    borderBottomColor: colors.hairline,
  },

  /* ── header (screen title block) ───────────────────────────────────── */
  header: {
    paddingTop: 18,
    paddingHorizontal: spacing.xl,
    paddingBottom: 4,
    // Room for a 48pt header button (Home's bell) on every screen, so each
    // screen's first section starts at the same height.
    minHeight: 18 + layout.touchTarget + 4,
    justifyContent: 'center',
  },
  headerBack: {
    fontFamily: InstrumentSans,
    fontSize: fontSize.small,
    color: colors.accent,
    marginBottom: spacing.sm,
  },
  h1: {
    fontFamily: NewsreaderMedium,
    fontSize: fontSize.title,
    lineHeight: fontSize.title * lineHeight.tight,
    letterSpacing: letterSpacing.tighter,
    color: colors.ink,
  },
  subtitle: {
    fontFamily: InstrumentSans,
    fontSize: fontSize.small,
    color: colors.mute,
    marginTop: 6,
  },

  /* ── typography (reusable text roles) ──────────────────────────────── */
  textBody: {
    fontFamily: InstrumentSans,
    fontSize: fontSize.body,
    color: colors.ink,
    lineHeight: fontSize.body * lineHeight.body,
  },
  textBodyMuted: {
    fontFamily: InstrumentSans,
    fontSize: fontSize.small,
    color: colors.mute,
    lineHeight: fontSize.small * lineHeight.relaxed,
  },
  textMeta: {
    fontFamily: InstrumentSans,
    fontSize: fontSize.meta,
    color: colors.mute,
    marginTop: 2,
  },
  textCaption: {
    fontFamily: InstrumentSans,
    fontSize: fontSize.caption,
    color: colors.mute,
  },
  textFiles: {
    // A section's count (SectionHeader): bigger than its label, not a title.
    fontFamily: InstrumentSans,
    fontSize: fontSize.bodyLg,
    letterSpacing: letterSpacing.label,
    textTransform: 'uppercase',
    color: colors.mute,
  },
  textLabel: {
    // uppercase section label: "DEVICES", "TODAY", "TRUSTED DEVICES"
    fontFamily: InstrumentSans,
    fontSize: fontSize.caption,
    letterSpacing: letterSpacing.label,
    textTransform: 'uppercase',
    color: colors.mute,
  },
  textName: {
    // the serif list line: device name, file name
    fontFamily: NewsreaderMedium,
    fontSize: fontSize.name,
    letterSpacing: letterSpacing.tight,
    color: colors.ink,
  },
  textNameLg: {
    fontFamily: NewsreaderMedium,
    fontSize: fontSize.nameLg,
    letterSpacing: letterSpacing.tight,
    color: colors.ink,
  },
  textGlyph: {
    // italic serif micro-label in the left column: "Win", "Mac", "mp4"
    fontFamily: NewsreaderItalic,
    fontSize: fontSize.glyph,
    color: colors.mute,
    width: 34,
  },
  textHint: {
    // italic serif helper line under a list
    fontFamily: NewsreaderItalic,
    fontSize: 15,
    color: colors.mute,
    paddingHorizontal: spacing.xl,
    paddingVertical: 14,
  },
  textLead: {
    fontFamily: NewsreaderMedium,
    fontSize: fontSize.lead,
    lineHeight: fontSize.lead * 1.05,
    letterSpacing: letterSpacing.tighter,
    color: colors.ink,
    marginBottom: 10,
  },
  textAccent: { color: colors.accent },
  textOk: { color: colors.ok },
  // A full-size tap area for small text buttons (Clear, the bell).
  touchTarget: {
    minWidth: layout.touchTarget,
    minHeight: layout.touchTarget,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  // Home before the first device list (components/FindingDevices).
  finding: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.lg,
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.xl,
  },
  findingRadar: {
    width: 24,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  findingRing: {
    position: 'absolute',
    width: 12,
    height: 12,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: colors.accent,
  },
  findingDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: colors.accent,
  },
  findingText: {
    fontFamily: NewsreaderItalic,
    fontSize: 16,
    color: colors.ink,
  },
  // A device's meta line: platform glyph, "macOS · Browser", Trusted badge.
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4 },
  badge: {
    marginLeft: 2,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: radius.pill,
    backgroundColor: colors.accentSoft,
  },
  badgeText: {
    fontFamily: InstrumentSansSemiBold,
    fontSize: 9.5,
    letterSpacing: 0.5,
    textTransform: 'uppercase',
    color: colors.accent,
  },
  // The count on the bell: unread finished transfers.
  bellBadge: {
    position: 'absolute',
    top: 6,
    right: 4,
    minWidth: 18,
    height: 18,
    paddingHorizontal: 4,
    borderRadius: 9,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bellBadgeText: {
    fontFamily: InstrumentSansSemiBold,
    fontSize: 11,
    color: colors.onAccent,
  },
  textMute: { color: colors.mute },
  textInk: { color: colors.ink },
  textCenter: { textAlign: 'center' },
  // Row actions (components/ActionButton): the original underlined text
  // links, at a readable size; the slop still makes a 48pt touch area.
  action: {
    minHeight: 36,
    justifyContent: 'center',
    marginLeft: 'auto',
    flexShrink: 0,
  },
  actionText: {
    fontFamily: InstrumentSansMedium,
    fontSize: 15,
    color: colors.accent,
    // A border, not textDecorationLine: it can sit a little below the text.
    paddingBottom: 3,
    borderBottomWidth: 1,
    borderBottomColor: colors.accent,
  },

  /* ── section label row ("DEVICES ......... 3") ─────────────────────── */
  sectionLabel: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    paddingTop: spacing.md,
    paddingHorizontal: spacing.xl,
    paddingBottom: spacing.sm,
  },

  /* ── "You" line under the title ────────────────────────────────────── */
  meRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 10,
    paddingVertical: 14,
    paddingHorizontal: spacing.xl,
  },
  meLabel: {
    fontFamily: InstrumentSans,
    fontSize: fontSize.caption,
    letterSpacing: 0.9,
    textTransform: 'uppercase',
    color: colors.mute,
  },

  /* ── list rows (devices, files, history) ───────────────────────────── */
  listRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingVertical: spacing.lg,
    paddingHorizontal: spacing.xl,
    borderTopWidth: hairline,
    borderTopColor: colors.hairline,
    minHeight: layout.touchTarget + 8,
  },
  listRowLast: {
    borderBottomWidth: hairline,
    borderBottomColor: colors.hairline,
  },
  listRowSelected: { backgroundColor: colors.paper2 },
  listRowPressed: { backgroundColor: colors.paper2 },
  listRowBody: { flex: 1, minWidth: 0 },
  listRowTrailing: { marginLeft: 'auto', flexShrink: 0 },
  fileRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.xl,
    borderTopWidth: hairline,
    borderTopColor: colors.hairline,
  },
  // Toast: a dark pill over the top of the screen (components/Toast).
  toast: {
    position: 'absolute',
    alignSelf: 'center',
    maxWidth: '88%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: 10,
    paddingLeft: 10,
    paddingRight: spacing.xl,
    borderRadius: radius.pill,
    backgroundColor: colors.ink,
    // Lifts it off the list it floats over.
    shadowColor: colors.ink,
    shadowOpacity: 0.25,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
    elevation: 6,
  },
  toastTick: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: colors.ok,
    alignItems: 'center',
    justifyContent: 'center',
  },
  toastTickError: { backgroundColor: colors.accent },
  // Declined / cancelled / unanswered: not good, not broken.
  badgeNeutral: { backgroundColor: colors.paper2 },
  toastText: {
    fontFamily: InstrumentSansMedium,
    fontSize: 14,
    color: colors.onInk,
  },
  // "Show in Files": a link on the dark pill, with room for a thumb.
  toastAction: {
    fontFamily: InstrumentSansMedium,
    fontSize: 14,
    color: colors.onInk,
    textDecorationLine: 'underline',
    paddingVertical: spacing.sm,
  },
  // Queued files hang under their device: an accent rule ties them to it.
  queue: {
    marginLeft: spacing.xl,
    borderLeftWidth: 2,
    borderLeftColor: colors.accent,
    marginBottom: spacing.md,
  },
  queueHead: {
    paddingTop: spacing.md,
    paddingBottom: spacing.sm,
    paddingHorizontal: spacing.xl,
  },
  queueSend: { marginTop: spacing.md, marginBottom: 0 },
  fileRemove: {
    marginLeft: 'auto',
    fontSize: 18,
    color: colors.mute,
    paddingHorizontal: spacing.xs,
  },

  /* ── status dot + label ("● Trusted", "● New") ─────────────────────── */
  statusRow: {
    marginLeft: 'auto',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  statusDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: colors.ok,
  },
  statusDotNew: { backgroundColor: colors.accent },
  statusText: {
    fontFamily: InstrumentSans,
    fontSize: fontSize.caption,
    color: colors.mute,
  },
  statusTextNew: { color: colors.accent },
  statusTextRemove: { color: colors.accent },

  /* ── history direction arrow column ────────────────────────────────── */
  historyArrow: {
    fontFamily: Newsreader,
    fontSize: 18,
    width: 34,
    color: colors.mute,
  },
  historyArrowIn: { color: colors.accent },
  historyTime: {
    marginLeft: 'auto',
    fontFamily: NewsreaderItalic,
    fontSize: 14,
    color: colors.mute,
  },

  /* ── buttons ───────────────────────────────────────────────────────── */
  btn: {
    marginHorizontal: spacing.xl,
    marginVertical: 10,
    paddingVertical: 15,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.pill,
    backgroundColor: colors.ink,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: layout.touchTarget,
  },
  btnText: {
    fontFamily: InstrumentSansSemiBold,
    fontSize: fontSize.body,
    color: colors.onInk,
  },
  btnLine: {
    backgroundColor: 'transparent',
    borderWidth: 1,
    borderColor: colors.ink,
  },
  btnLineText: { color: colors.ink },
  btnAccent: { backgroundColor: colors.accent },
  btnAccentText: { color: colors.onAccent },
  btnGhost: {
    backgroundColor: 'transparent',
    paddingVertical: spacing.sm,
    minHeight: 0,
  },
  btnGhostText: {
    fontFamily: InstrumentSansMedium,
    fontSize: 13,
    color: colors.mute,
  },
  btnDisabled: { backgroundColor: colors.disabled },
  btnDisabledText: { color: colors.white },
  btnPressed: { opacity: 0.85 },
  btnDock: {
    // primary action pinned above the tab bar
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: layout.tabBarHeight + 14,
  },

  /* ── bottom tab bar ────────────────────────────────────────────────── */
  tabBar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: layout.tabBarHeight,
    backgroundColor: colors.paper,
    borderTopWidth: hairline,
    borderTopColor: colors.hairline,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'flex-start',
    paddingTop: 18,
    gap: 34,
  },
  tabItem: {
    alignItems: 'center',
    gap: 7,
    minWidth: 64,
    paddingHorizontal: spacing.sm,
    minHeight: layout.touchTarget,
  },
  tabLabel: {
    // serif, like the screen titles; body size since the serif runs small
    fontFamily: NewsreaderMedium,
    fontSize: fontSize.body,
    color: colors.mute,
  },
  tabLabelActive: { fontFamily: NewsreaderSemiBold, color: colors.ink },
  tabDot: {
    width: 5,
    height: 5,
    borderRadius: 3,
    backgroundColor: 'transparent',
  },
  tabDotActive: { backgroundColor: colors.accent },

  /* ── modal / bottom sheet ──────────────────────────────────────────── */
  modal: {
    // wrapper passed to <Modal transparent> content
    flex: 1,
    justifyContent: 'flex-end',
  },
  modalScrim: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: colors.scrim,
  },
  containerModal: {
    backgroundColor: colors.paperSheet,
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
    paddingTop: 22,
    paddingHorizontal: spacing.xl,
    paddingBottom: 28,
    alignItems: 'center',
    ...shadows.lg,
  },
  containerModalFlush: {
    // variant with edge-to-edge rows inside (incoming files list)
    paddingHorizontal: 0,
  },
  modalTitle: {
    fontFamily: NewsreaderMedium,
    fontSize: fontSize.sheetTitle,
    letterSpacing: letterSpacing.tight,
    color: colors.ink,
    textAlign: 'center',
    marginBottom: 6,
  },
  modalBody: {
    fontFamily: InstrumentSans,
    fontSize: fontSize.small,
    lineHeight: fontSize.small * lineHeight.relaxed,
    color: colors.mute,
    textAlign: 'center',
    marginBottom: 14,
  },
  modalActions: { alignSelf: 'stretch', marginTop: spacing.lg },
  modalActionsFlush: { paddingHorizontal: spacing.xl },

  /* ── PIN (pairing) ─────────────────────────────────────────────────── */
  pinRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 6,
    marginTop: 6,
    marginBottom: 4,
  },
  pinCell: {
    width: 62,
    height: 76,
    alignItems: 'center',
    justifyContent: 'center',
    borderBottomWidth: 2,
    borderBottomColor: colors.hairline,
  },
  pinCellFilled: { borderBottomColor: colors.ink },
  pinCellCurrent: { borderBottomColor: colors.accent },
  pinDigit: {
    fontFamily: Newsreader,
    fontSize: fontSize.numeral,
    lineHeight: fontSize.numeral * 1.1,
    letterSpacing: letterSpacing.numeral,
    color: colors.ink,
  },
  pinCountdown: {
    fontFamily: NewsreaderItalic,
    fontSize: 14,
    color: colors.accent,
    marginTop: 10,
    marginBottom: 12,
    textAlign: 'center',
  },
  keypad: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignSelf: 'stretch',
    marginTop: 10,
    marginBottom: 4,
  },
  keypadKey: {
    width: '33.333%',
    paddingVertical: spacing.md,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: layout.touchTarget,
  },
  keypadKeyPressed: { backgroundColor: colors.paper2, borderRadius: radius.md },
  keypadKeyText: { fontFamily: Newsreader, fontSize: 22, color: colors.ink },

  /* ── transfer progress ─────────────────────────────────────────────── */
  statBlock: {
    paddingTop: 22,
    paddingHorizontal: spacing.xl,
    paddingBottom: 18,
  },
  statBig: {
    fontFamily: Newsreader,
    fontSize: fontSize.numeralXl,
    lineHeight: fontSize.numeralXl * 0.95,
    letterSpacing: -3.7, // -0.04em @ 92px
    color: colors.ink,
  },
  statBigUnit: { fontFamily: Newsreader, fontSize: 28, color: colors.mute },
  progressTrack: {
    height: 2,
    backgroundColor: colors.hairline,
    marginTop: 18,
    marginBottom: 14,
    overflow: 'hidden',
  },
  progressFill: { height: '100%', backgroundColor: colors.accent },
  statGrid: { flexDirection: 'row', justifyContent: 'space-between' },
  statLabel: {
    fontFamily: InstrumentSans,
    fontSize: fontSize.caption,
    letterSpacing: 0.7,
    textTransform: 'uppercase',
    color: colors.mute,
  },
  statValue: {
    fontFamily: NewsreaderMedium,
    fontSize: 18,
    color: colors.ink,
    marginTop: 2,
  },

  /* ── inputs ────────────────────────────────────────────────────────── */
  input: {
    marginHorizontal: spacing.xl,
    marginVertical: spacing.sm,
    paddingVertical: spacing.md,
    paddingHorizontal: 2,
    borderBottomWidth: 1,
    borderBottomColor: colors.ink,
    fontFamily: Newsreader,
    fontSize: fontSize.bodyLg,
    color: colors.ink,
    minHeight: layout.touchTarget,
  },
  inputFocused: { borderBottomColor: colors.accent },
  inputInRow: { marginHorizontal: 0 }, // inside a list row, which pads itself
  inputError: { borderBottomColor: colors.accent },
  inputHelper: {
    fontFamily: Newsreader,
    fontSize: fontSize.caption,
    color: colors.mute,
    marginHorizontal: spacing.xl,
    marginTop: -2,
  },

  /* ── lead block (empty / guest states) ─────────────────────────────── */
  leadBlock: {
    paddingTop: 34,
    paddingHorizontal: spacing.xl,
    paddingBottom: 10,
  },

  /* ── shadows (compose with a surface style) ────────────────────────── */
  shadowSm: shadows.sm,
  shadowMd: shadows.md,
  shadowLg: shadows.lg,

  /* ── tablet (width >= 600): keep the phone composition, centred ────── */
  tabletSection: {
    width: '100%',
    maxWidth: layout.contentMaxWidth,
    alignSelf: 'center',
  },
  tabletScreen: {
    flex: 1,
    backgroundColor: colors.paper2, // slightly darker frame around the column
    alignItems: 'center',
  },
  tabletColumn: {
    flex: 1,
    width: '100%',
    maxWidth: layout.contentMaxWidth,
    backgroundColor: colors.paper,
    borderLeftWidth: hairline,
    borderRightWidth: hairline,
    borderColor: colors.hairline,
  },
  tabletModal: {
    // sheet becomes a centred card on tablets
    alignSelf: 'center',
    width: '100%',
    maxWidth: layout.contentMaxWidth,
    borderRadius: radius.sheet,
    marginBottom: spacing.xxl,
  },

  /* ── misc ──────────────────────────────────────────────────────────── */
  homeIndicatorSpacer: { height: layout.homeIndicatorInset },
  pressable: { opacity: 1 },
  pressed: { opacity: 0.7 },
  disabledOpacity: { opacity: 0.4 },
});

export default _styles;
export type Styles = typeof _styles;
export { fonts };
