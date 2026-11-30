/** Same server as apps/app's environment.ts, unless VITE_SIGNALLING_URL is set. */
export const environment = {
  SIGNALLING_URL:
    import.meta.env.VITE_SIGNALLING_URL || 'https://webdrop-tmzh.onrender.com',
  /**
   * WebRTC ICE servers, comma-separated. STUN helps when local addresses are
   * hidden (Chrome's .local names); empty = local network only.
   */
  ICE_SERVERS: (
    import.meta.env.VITE_ICE_SERVERS ?? 'stun:stun.l.google.com:19302'
  )
    .split(',')
    .map(s => s.trim())
    .filter(Boolean),
  FORCE_TURN_RELAY: import.meta.env.VITE_FORCE_TURN_RELAY === 'true',
} as const;
