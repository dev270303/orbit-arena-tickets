import { DEFAULT_EVENT, DEFAULT_TIERS, buildSections, indexOf } from './layout.js';

export class ApiError extends Error {
  constructor(message, status, body) {
    super(message);
    this.status = status;
    this.body = body || {};
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ------------------------------------------------------------------ */
/* Live API: talks to the Spring Boot backend                          */
/* ------------------------------------------------------------------ */
export function createLiveApi(base, eventId = 1) {
  async function req(path, opts = {}) {
    let res;
    try {
      res = await fetch(base + path, {
        ...opts,
        credentials: 'omit',
        cache: 'no-store',
        referrerPolicy: 'no-referrer',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      });
    } catch (e) {
      throw new ApiError('Network error — is the server awake?', 0);
    }
    const text = await res.text();
    let body = {};
    try { body = text ? JSON.parse(text) : {}; } catch { body = {}; }
    if (res.status === 429) throw new ApiError(body.message || 'Too many requests. Please wait a minute and try again.', 429, body);
    if (!res.ok) throw new ApiError(String(body.message || `Server error (${res.status})`).slice(0, 200), res.status, body);
    return body;
  }

  return {
    mode: 'live',
    // Free hosting sleeps when idle, so the first call retries until the server wakes up.
    async event({ deadlineMs = 90000 } = {}) {
      const until = Date.now() + deadlineMs;
      for (;;) {
        try {
          return await req(`/api/events/${eventId}`);
        } catch (e) {
          if (Date.now() > until || (e.status >= 400 && e.status < 500)) throw e;
          await sleep(3000);
        }
      }
    },
    status: () => req(`/api/events/${eventId}/status`),
    hold: (seats, turnstileToken) =>
      req(`/api/events/${eventId}/holds`, { method: 'POST', body: JSON.stringify({ seats, turnstileToken }) }),
    release: (token, { keepalive = false } = {}) =>
      req(`/api/holds/${encodeURIComponent(token)}`, { method: 'DELETE', keepalive }),
    book: (holdToken, name, email) =>
      req('/api/bookings', { method: 'POST', body: JSON.stringify({ holdToken, name, email }) }),
  };
}

/* ------------------------------------------------------------------ */
/* Demo API: same interface, runs fully in the browser                 */
/* Used when no API_BASE is configured or the server can't be reached. */
/* ------------------------------------------------------------------ */
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function createDemoApi() {
  const sections = buildSections(DEFAULT_TIERS);
  const byCode = new Map(sections.map((s) => [s.code, s]));
  const rand = mulberry32(2027);
  const status = {};
  for (const s of sections) {
    const arr = [];
    s.rowSeats.forEach((n) => {
      const heat = 0.15 + rand() * 0.45 + (s.price >= 2400 ? 0.15 : 0);
      for (let j = 0; j < n; j++) arr.push(rand() < heat ? 'S' : 'A');
    });
    status[s.code] = arr;
  }
  const holds = new Map();
  const HOLD_MIN = 8;

  function expireHolds() {
    const now = Date.now();
    for (const [token, h] of holds) {
      if (h.expiresAt < now) {
        h.seats.forEach((x) => { if (status[x.section][x.idx] === 'H') status[x.section][x.idx] = 'A'; });
        holds.delete(token);
      }
    }
  }

  return {
    mode: 'demo',
    async event() {
      await sleep(200);
      return {
        event: DEFAULT_EVENT,
        tiers: DEFAULT_TIERS,
        sections: sections.map(({ code, tier, index, price }) => ({ code, tier, index, price })),
        holdMinutes: HOLD_MIN,
      };
    },
    async status() {
      expireHolds();
      const out = {};
      for (const k in status) out[k] = status[k].join('');
      return { sections: out, serverTime: Date.now() };
    },
    async hold(seats) {
      await sleep(250);
      expireHolds();
      const resolved = seats.map((x) => ({ ...x, idx: indexOf(byCode.get(x.section), x.row, x.seat) }));
      const unavailable = resolved.filter((x) => status[x.section][x.idx] !== 'A')
        .map(({ section, row, seat }) => ({ section, row, seat }));
      if (unavailable.length) throw new ApiError('Some seats were just taken by someone else.', 409, { unavailable });
      const token = crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2);
      const expiresAt = Date.now() + HOLD_MIN * 60000;
      resolved.forEach((x) => { status[x.section][x.idx] = 'H'; });
      holds.set(token, { seats: resolved, expiresAt });
      const total = resolved.reduce((sum, x) => sum + byCode.get(x.section).price, 0);
      return { holdToken: token, expiresAt, total };
    },
    async release(token) {
      const h = holds.get(token);
      if (h) {
        h.seats.forEach((x) => { status[x.section][x.idx] = 'A'; });
        holds.delete(token);
      }
      return { released: true };
    },
    async book(token, name, email) {
      await sleep(600);
      expireHolds();
      const h = holds.get(token);
      if (!h) throw new ApiError('Your hold expired. Please pick your seats again.', 410);
      h.seats.forEach((x) => { status[x.section][x.idx] = 'S'; });
      holds.delete(token);
      const code = 'OA-' + Math.random().toString(36).slice(2, 8).toUpperCase();
      const total = h.seats.reduce((sum, x) => sum + byCode.get(x.section).price, 0);
      return {
        code, name, email, total, createdAt: Date.now(),
        seats: h.seats.map(({ section, row, seat }) => ({ section, row, seat, price: byCode.get(section).price })),
      };
    },
  };
}
