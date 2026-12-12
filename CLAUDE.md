# Orbit Arena — project context for Claude Code

3D stadium ticketing site: pick a seat in a Three.js stadium, see the view from it, hold it, book it.
Live at https://orbitarena-dev.duckdns.org (Oracle Cloud Always Free VM).

## Architecture
- `frontend/`: static site, plain ES modules, no build step. Three.js is self-hosted in `frontend/vendor/three/`.
  - `js/main.js`: scene, camera flights, raycast picking, UI, checkout, Turnstile
  - `js/stadium.js`: bowl geometry (superellipse `ring(d).at(f)` + `sweep()` profiles), roof, lights, LED boards, city
  - `js/crowd.js`: instanced fans in sold seats (custom shader via onBeforeCompile)
  - `js/layout.js`: sections/rows/seats/prices. **Must match `backend/.../layout/StadiumLayout.java`**
  - `js/api.js`: live API client + in-browser demo API with the same interface
  - `config.js`: `API_BASE` ('self' on Oracle), `TURNSTILE_SITE_KEY` (public), `DEBUG`
- `backend/`: Spring Boot 3.3, Java 21, Spring JDBC (no JPA), PostgreSQL (H2 locally)
  - `service/BookingService.java`: holds (`SELECT … FOR UPDATE`, sorted lock order, all-or-nothing, 8-min expiry), bookings, status snapshot cache
  - `security/`: RequestGuardFilter (rate limits, JSON/size checks), SecurityHeadersFilter, ClientIpResolver, TurnstileVerifier, AllowedOrigins
  - `web/`: ApiController, Dtos (strict validation), ApiExceptionHandler
  - `resources/schema.sql`: tables events, seats, bookings
- `docker-compose.yml`: caddy (HTTPS, static site, /api proxy) + api + db (internal network)
- `deploy/Caddyfile`, `deploy/backup.sh`, `.env.example` (real `.env` only on the server, never committed)

## Rules
- Never commit secrets (`.env`, keys). The Turnstile *secret* lives only in the server `.env`.
- Keep the strict CSP in `frontend/index.html`. If the inline import map changes, recompute its sha256 hash (command in README).
- Don't add CDN scripts; vendor them under `frontend/vendor/`.
- Changing seat layout or prices means changing BOTH `layout.js` and `StadiumLayout.java`, then resetting the DB.
- All SQL uses bound parameters. Prices are always computed server-side.

## Deploy (on the server)
```
ssh orbit
cd ~/orbit-arena-tickets && git pull && docker compose up -d --build
```
The server is a 1 GB E2.1.Micro with 4 GB swap. `.env` sets JAVA_OPTS=-Xmx256m and PG_SHARED_BUFFERS=32MB.

## Docs
- `README.md`: features, structure, Render/Neon option, security section, API reference
- `DEPLOY-ORACLE.md`: step-by-step Oracle Cloud setup
