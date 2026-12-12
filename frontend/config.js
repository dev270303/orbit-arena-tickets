// Front-end settings. Everything here is public — never put secrets in this file.
window.APP_CONFIG = {
  // Where the API lives:
  //   'self'  -> same website, under /api   (Oracle Cloud setup: one server for everything)
  //   'https://orbit-arena-api.onrender.com' -> a separate API server (Render setup), no trailing slash
  //   ''      -> demo mode, everything stays in the browser
  API_BASE: 'self',

  // Cloudflare Turnstile *site key* (public). Leave '' to skip the bot check.
  // The matching *secret key* goes only on the server (Render env var TURNSTILE_SECRET).
  TURNSTILE_SITE_KEY: '0x4AAAAAAGsiPulO6Pobjjzg',

  // Exposes window.__arena for debugging. Keep false in production.
  DEBUG: false,
};
