# Orbit Arena — 3D Stadium Ticketing

Pick a seat inside a 3D stadium, see the actual view from that seat, then book it.

- **Front end:** plain HTML/CSS/JS + [Three.js](https://threejs.org) (self-hosted, no build step). Hosted on **GitHub Pages**.
- **Back end:** **Spring Boot 3 / Java 21** REST API with JDBC. Hosted on **Render** (free web service, Docker).
- **Database:** **Postgres on Neon** (free plan). Uses in-memory H2 when you run locally.
- **Cost to host:** ₹0.

```
 Browser (GitHub Pages)  ──fetch──▶  Spring Boot API (Render)  ──JDBC──▶  Postgres (Neon)
   Three.js stadium                  holds · bookings · status           seats · bookings
```

## Features

- Realistic 3D stadium at night: two tiers, 16,656 seats, fans sitting in every sold seat (home, away and neutral shirts),
  translucent roof on steel trusses, ring of floodlights, scrolling LED advertising boards and an upper-tier LED ribbon,
  hospitality boxes, corner screens, goal nets, dugouts, a mown pitch, and a lit city skyline around the ground
- Hover a section to see free seats and price; click it to fly the camera in
- Inside a section, free seats glow, taken seats have fans in them, and your picks turn gold (up to 6)
- **Show availability** switches the whole stadium to available/taken colours
- **View from seat**: the camera moves to your seat, and you can drag to look around
- Seat **holds** for 8 minutes with a countdown, so nobody else can grab them while you check out
- No double-booking: row-level locks (`SELECT … FOR UPDATE`) inside a transaction
- Live updates: the seat map refreshes every 15 s
- **Demo mode**: if no backend is set (or it's unreachable), everything runs in the browser
- Works on phones (touch: drag, pinch, tap)
- Hardened security, covered in its own section below

## Project structure

```
orbit-arena-tickets/
├── frontend/                 → deployed to GitHub Pages
│   ├── index.html
│   ├── style.css
│   ├── config.js             ← put your backend URL (and Turnstile site key) here
│   ├── vendor/three/         three.js, self-hosted (no CDN)
│   └── js/
│       ├── main.js           scene, camera moves, picking, UI, checkout
│       ├── stadium.js        builds the bowl, seats, roof, lights, boards, pitch, city
│       ├── crowd.js          fans in sold seats (instanced, lightly animated)
│       ├── layout.js         sections / rows / seats / prices (same as backend)
│       └── api.js            live API client + in-browser demo API
├── backend/                  → deployed to Render
│   ├── Dockerfile
│   ├── pom.xml
│   └── src/main/
│       ├── java/com/orbitarena/tickets/
│       │   ├── TicketingApplication.java
│       │   ├── config/CorsConfig.java
│       │   ├── security/                     rate limits, headers, client IP, Turnstile check
│       │   ├── layout/StadiumLayout.java
│       │   ├── service/BookingService.java   holds, bookings, seat status
│       │   ├── service/SeedData.java         creates the match + seats on first start
│       │   └── web/                          controller, DTOs, error handling
│       └── resources/
│           ├── application.properties
│           └── schema.sql
├── docker-compose.yml        one-server setup (Oracle Cloud): Caddy + API + Postgres
├── deploy/Caddyfile          HTTPS, security headers, /api proxy
├── deploy/backup.sh          nightly database backup
├── .env.example              template for server secrets (copy to .env)
├── DEPLOY-ORACLE.md          step-by-step Oracle Cloud guide
├── .github/workflows/deploy-frontend.yml     auto-deploys frontend/ to Pages
└── .github/dependabot.yml                    weekly security-update pull requests
```

---

## Run it on your computer

**Back end** (needs Java 21 and Maven, or just open `backend/` in IntelliJ and run `TicketingApplication`):

```bash
cd backend
mvn spring-boot:run
# → http://localhost:8080/api/health
```

It uses an in-memory H2 database locally, so there's nothing to set up. Data resets on restart.
Locally the API only accepts calls from `http://localhost:5500` (see `CORS_ORIGINS`).

**Front end:** it must be served over HTTP (opening the file directly won't load the JS modules).

```bash
cd frontend
python -m http.server 5500
# → http://localhost:5500
```

Or use VS Code's **Live Server** extension. To use your local backend, set `API_BASE: 'http://localhost:8080'` in `frontend/config.js`. Leave it as `''` for demo mode.

---

## Host it live for free (end to end)

There are two free options:

- **Oracle Cloud Always Free:** one server runs everything (site + API + database) with automatic HTTPS, and it
  doesn't sleep. Follow **[DEPLOY-ORACLE.md](DEPLOY-ORACLE.md)**.
- **GitHub Pages + Render + Neon:** no server to manage, but the API sleeps when idle. Steps below.

You'll need free accounts on **GitHub**, **Neon** and **Render**, plus Git on your computer. It takes about 30–40 minutes the first time.

### Step 1 — Put the code on GitHub

1. Create a new **public** repository on GitHub called `orbit-arena-tickets`. Don't add a README; this project already has one. Free GitHub Pages needs a public repo.
2. In a terminal, inside the project folder:

```bash
git init
git add .
git commit -m "Orbit Arena 3D ticketing"
git branch -M main
git remote add origin https://github.com/<your-username>/orbit-arena-tickets.git
git push -u origin main
```

### Step 2 — Create the database on Neon

1. Go to **neon.com** and sign up (GitHub login works).
2. **Create project** → name it `orbit-arena`, Postgres version: default. For region, pick the one closest to your users, for example **AWS Asia Pacific (Singapore)** for India.
3. On the project dashboard, click **Connect**.
   - Turn **Connection pooling OFF**, so the host name does *not* contain `-pooler`.
   - You'll see a connection string like
     `postgresql://neondb_owner:AbC123xyz@ep-cool-name-123456.ap-southeast-1.aws.neon.tech/neondb?sslmode=require`
4. Split it into the three values the backend needs:

| Render variable | Value from the example above |
|---|---|
| `DATABASE_URL` | `jdbc:postgresql://ep-cool-name-123456.ap-southeast-1.aws.neon.tech/neondb?sslmode=require` |
| `DATABASE_USERNAME` | `neondb_owner` |
| `DATABASE_PASSWORD` | `AbC123xyz` |

> `DATABASE_URL` is the host + database part, starting with `jdbc:postgresql://`, **without** the `user:password@` part.

You don't need to create any tables. The backend creates them and adds the seats the first time it starts.

### Step 3 — Deploy the backend on Render

1. Go to **render.com**, sign up with GitHub, and allow access to your `orbit-arena-tickets` repo.
2. **New +** → **Web Service** → pick the repo.
3. Fill in:
   - **Name:** `orbit-arena-api` (this becomes `https://orbit-arena-api.onrender.com`; if the name is taken, Render adds a suffix)
   - **Region:** Singapore, or the same region as your Neon database
   - **Branch:** `main`
   - **Root Directory:** `backend`
   - **Language / Runtime:** `Docker` (detected from the Dockerfile)
   - **Instance Type:** **Free**
4. **Environment Variables** → add:
   - `DATABASE_URL` = *(from step 2)*
   - `DATABASE_USERNAME` = *(from step 2)*
   - `DATABASE_PASSWORD` = *(from step 2)*
   - `CORS_ORIGINS` = `https://<your-username>.github.io` (your GitHub Pages origin: no path, no trailing slash)
   - `APP_SECRET` = a long random string. Click **Generate** if Render offers it, or run `openssl rand -hex 32`
   - `TURNSTILE_SECRET` and `TURNSTILE_HOSTNAME`: add these in step 5
5. **Advanced** → **Health Check Path:** `/api/health`
6. Click **Deploy Web Service**. The first build takes about 5–10 minutes while Maven downloads dependencies. Watch the **Logs** tab for `Seeded event 1 with 16656 seats` and `Started TicketingApplication`.
7. Test it in your browser:
   - `https://<your-service>.onrender.com/api/health` → `{"status":"ok",...}`
   - `https://<your-service>.onrender.com/api/events/1` → match + layout JSON

### Step 4 — Deploy the frontend on GitHub Pages

1. Open `frontend/config.js` and set your Render URL (no trailing slash):

```js
window.APP_CONFIG = {
  API_BASE: 'https://orbit-arena-api.onrender.com',
};
```

   If your API is **not** on `onrender.com` (say you added a custom domain), also edit the
   `connect-src` part of the `Content-Security-Policy` line in `frontend/index.html` to your API's URL.
   Otherwise the browser will block the calls.

2. Commit and push:

```bash
git add frontend/config.js
git commit -m "Point frontend at live API"
git push
```

3. On GitHub: repo **Settings → Pages → Build and deployment → Source: GitHub Actions**.
4. Go to the **Actions** tab. The "Deploy frontend to GitHub Pages" workflow runs on every push that changes `frontend/`. If it failed earlier because Pages wasn't switched on yet, open it and click **Re-run all jobs** (or **Run workflow**).
5. When it finishes, your site is live at
   **`https://<your-username>.github.io/orbit-arena-tickets/`**

The badge in the top-left should say **LIVE**. If it says **DEMO**, see Troubleshooting below.

### Step 5 — Turn on the bot check (Cloudflare Turnstile, free)

This stops scripts from grabbing seats. Every seat hold needs a human check, which is usually invisible.

1. Sign up at **dash.cloudflare.com** (free) → **Turnstile** → **Add widget**.
   - Widget name: `Orbit Arena`
   - Hostname: `<your-username>.github.io`
   - Widget mode: **Managed**
2. Copy the two keys it shows:
   - **Site key** (public) → put it in `frontend/config.js` as `TURNSTILE_SITE_KEY`, then commit and push.
   - **Secret key** (private) → on Render add env var `TURNSTILE_SECRET`. **Never** put this in the repo.
3. On Render also add `TURNSTILE_HOSTNAME` = `<your-username>.github.io`. The server then rejects tokens made on any other site.
4. Save. Render redeploys.

If `TURNSTILE_SECRET` isn't set, the API logs a warning and runs without the bot check. That's fine for testing, but not for a public launch.

### Step 6 (optional) — Stop the server from sleeping

A free Render web service goes to sleep after 15 minutes with no traffic, and the next visitor waits about a minute while it wakes. The site handles this: it shows "Waking up the ticket server…" and offers a **Use demo mode instead** button.

To keep it awake, use a free pinger:

1. Sign up at **cron-job.org**.
2. Create a cron job: URL `https://<your-service>.onrender.com/api/health`, every **10 minutes**.

Notes:
- Render gives each account **750 free instance hours per month**, which is enough for one service running all month. If you run other free Render services (like another portfolio project), they share those hours, so ping only the one you're showing off.
- `/api/health` doesn't touch the database, so Neon's free compute can still scale to zero when nobody is booking.

### Updating the site later

- Push changes to `backend/` → Render rebuilds and redeploys automatically.
- Push changes to `frontend/` → GitHub Actions redeploys Pages automatically.

### Free-tier limits to know

| Service | What's free | Watch out for |
|---|---|---|
| GitHub Pages | Static hosting for public repos | Repo must be public |
| Render (web service) | 750 instance hours/month | Sleeps after 15 min idle; ~1 min to wake |
| Neon (Postgres) | 1 GB storage, 100 CU-hours/month per project | Compute sleeps after 5 min idle, wakes in well under a second |

Why Neon instead of Render's own free Postgres? Render's free database expires after 30 days. Neon's free plan doesn't expire.

---

## Troubleshooting

| Problem | Fix |
|---|---|
| Badge says **DEMO** on the live site | `API_BASE` in `config.js` is empty or wrong, or the server didn't wake up within 90 s. Open the browser console (F12) for details. |
| Console shows a **CORS** error | `CORS_ORIGINS` on Render must exactly match your site origin, e.g. `https://dev123.github.io`, with no path or trailing slash. |
| Console shows **Content Security Policy** errors | Your API URL isn't in `connect-src` in `index.html`. Add it. |
| "Bot check failed" | The Turnstile site key in `config.js` and `TURNSTILE_SECRET` on Render must come from the same widget, and `TURNSTILE_HOSTNAME` must match your site's host. |
| "Too many requests" | The rate limit kicked in. Wait a minute. Limits are set in `RequestGuardFilter.java`. |
| Render log: `password authentication failed` | Recheck `DATABASE_USERNAME` / `DATABASE_PASSWORD`. Copy them again from Neon's Connect dialog. |
| Render log: `Connection refused` / `UnknownHost` | `DATABASE_URL` must start with `jdbc:postgresql://` and must not contain `user:password@`. |
| GitHub Pages shows 404 | Settings → Pages → Source must be **GitHub Actions**, and the workflow must have run successfully. |
| Blank page locally | Serve the folder over HTTP (see "Run it on your computer"); don't double-click `index.html`. |
| Want to reset all seats | In Neon → **SQL Editor** run `DROP TABLE bookings, seats, events;` then on Render click **Manual Deploy → Restart service**. The seats are re-created on startup. |

---

## API reference

| Method | Path | What it does |
|---|---|---|
| GET | `/api/health` | Health check (no database) |
| GET | `/api/events/1` | Match details, stadium layout, section prices |
| GET | `/api/events/1/status` | Seat status per section as a string: `A` free, `H` held, `S` sold (row by row, seat by seat) |
| POST | `/api/events/1/holds` | Body `{"seats":[{"section":"112","row":7,"seat":12}], "turnstileToken":"…"}` → `{holdToken, expiresAt, total}`; **409** with `unavailable` list if any seat is taken; **429** if this visitor already has 2 active holds |
| DELETE | `/api/holds/{token}` | Release a hold |
| POST | `/api/bookings` | Body `{"holdToken","name","email"}` → booking with code like `OA-7KQ2MXP4`; **410** if the hold expired |
| POST | `/api/bookings/lookup` | Body `{"code","email"}` → the booking (email masked). Needs **both**, so codes can't be guessed |

## Security

What's built in, and why.

**Front end (GitHub Pages)**
- **Strict Content-Security-Policy** (in `index.html`): only the site's own scripts can run (plus Cloudflare's bot check),
  and data can only be sent to your API. This blocks injected scripts (XSS) and data being sent elsewhere.
- **No third-party CDN.** three.js is self-hosted in `vendor/`, so a hacked CDN can't inject code. The one inline script
  (the import map) is allowed by its exact SHA-256 hash, so editing it without updating the hash blocks it.
- **Anti-clickjacking**: the app refuses to run inside another site's frame.
- **No unsafe HTML**: user-supplied text (names, server messages) is only ever inserted with `textContent`.
- **No secrets in the browser**: `config.js` holds only public values. Requests send no cookies or referrer.

**API (Spring Boot on Render)**
- **No double-selling**: seats are locked row by row (`SELECT … FOR UPDATE`) in a fixed order inside one transaction.
- **Server decides prices.** The client only says *which* seats; the server looks up prices and totals.
- **Strict input validation** on every field (section format, row/seat ranges, max 6 seats, name/email patterns,
  UUID-format tokens). Unknown JSON fields are rejected, bodies over 4 KB are refused, and POST must be JSON.
- **SQL injection safe**: every query uses bound parameters; no SQL is built from user input.
- **Rate limiting per IP**: 120 requests/min overall, 10 holds, 6 bookings and 8 lookups per minute.
- **Hold abuse limits**: max 2 active holds per visitor, and every hold expires after 8 minutes.
  Visitors are tracked by a keyed HMAC of their IP, so raw IPs are never stored.
- **Bot protection**: Cloudflare Turnstile check verified on the server before any hold (fails closed if Cloudflare can't be reached).
- **Spoof-resistant client IP**: uses Cloudflare's `CF-Connecting-IP`, and never trusts the client-controlled left side of `X-Forwarded-For`.
- **Strict CORS**: only your site's origin may call the API from a browser (default: localhost only), with no credentials.
- **Security headers** on every response: HSTS, `nosniff`, `frame-ancestors 'none'`, `no-store`, `no-referrer`, etc.
- **No information leaks**: no stack traces or internal errors in responses, no server banner, and booking
  lookups give the same error whether the code or the email is wrong.
- **Least privilege at runtime**: the Docker container runs as a non-root user. Secrets live only in Render env vars.
- **Database**: TLS-encrypted connection to Neon (`sslmode=require`).
- **Dependabot** opens pull requests when a dependency gets a security fix.

**Your checklist before going public**
1. Turn on **2-factor authentication** on GitHub, Render, Neon and Cloudflare.
2. Set `CORS_ORIGINS`, `APP_SECRET`, `TURNSTILE_SECRET`, `TURNSTILE_HOSTNAME` on Render (step 3 and step 5).
3. Never commit `.env` files or keys. If a secret ever leaks, rotate it: create a new Neon password or Turnstile key,
   then update Render.
4. On GitHub: **Settings → Code security** → enable **Dependabot alerts**, **Secret scanning** and **Push protection**.
5. Optional, stronger database TLS: change `sslmode=require` to
   `sslmode=verify-full&sslfactory=org.postgresql.ssl.DefaultJavaSSLFactory` in `DATABASE_URL`. This also checks Neon's
   certificate. If the app then fails to connect, switch back to `require`.
6. Payments are in **test mode**. Before taking real money, use Razorpay and verify the payment **signature on the
   server** (see the comment in `BookingService.book()`). Never trust a "payment succeeded" message from the browser.

**Limits to know (honest list)**
- Rate limits live in memory, so they reset when the free server restarts or sleeps. That's fine for one instance;
  with several instances you'd move them to Redis.
- Free hosting can't absorb a large DDoS. Cloudflare in front of Render helps, but a determined attacker can still
  make a free service slow.
- `connect-src` allows any `*.onrender.com` host. Narrow it to your exact API URL for the tightest policy.

## Ideas for next steps

- **Real payments:** create a Razorpay order when holding seats, verify the payment signature in `BookingService.book()` (a comment marks the spot), and use Razorpay's test keys while developing.
- **Email tickets** with a QR code after booking.
- **Admin page:** sales per section, revenue, and releasing seats.
- **Several matches:** the `events` table is ready. Add more rows and an event picker in the UI.
- **Real-time updates:** swap the 15 s polling for WebSocket/STOMP.

## Customising

- Stadium name and sponsors: `SPONSORS`, `fasciaTexture()` and `screenTexture()` in `stadium.js`, plus the text in `index.html`.
- Crowd shirt colours: `HOME`, `AWAY`, `NEUTRAL` in `crowd.js`.
- If you edit the import map in `index.html`, recompute its hash for the CSP:
  `python3 -c "import hashlib,base64,re;s=open('frontend/index.html').read();b=re.search(r'<script type=\"importmap\">(.*?)</script>',s,re.S).group(1);print('sha256-'+base64.b64encode(hashlib.sha256(b.encode()).digest()).decode())"`
- Match details: `SeedData.java` (backend) and `DEFAULT_EVENT` in `layout.js` (demo mode).
- Seat counts / prices: change **both** `StadiumLayout.java` and `layout.js` the same way, then reset the database.
- Colours: the `COL` object at the top of `main.js` and the CSS variables in `style.css`.
