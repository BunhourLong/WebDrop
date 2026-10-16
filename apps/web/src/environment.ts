/** Same server as apps/app's environment.ts, unless VITE_SIGNALLING_URL is set. */
export const environment = {
  SIGNALLING_URL:
    import.meta.env.VITE_SIGNALLING_URL || 'https://webdrop-tmzh.onrender.com',
} as const;
