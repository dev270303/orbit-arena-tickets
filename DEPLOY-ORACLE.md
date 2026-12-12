# Host Orbit Arena on Oracle Cloud Always Free — step by step

This guide puts the **whole site on one free Oracle Cloud server**: the 3D website, the Spring Boot API and the
PostgreSQL database, with free automatic HTTPS. It's written for **Windows** and the **India South (Hyderabad)** region.

```
Visitor ──HTTPS──▶  Oracle VM (Ubuntu)
                     ├─ Caddy  : HTTPS certificate, serves the 3D site, forwards /api ─┐
                     ├─ API    : Spring Boot (not reachable from the internet)  ◀──────┘
                     └─ DB     : PostgreSQL (private network, no internet access)
```

**Time:** about 1–1.5 hours the first time. **Cost:** ₹0 if you stay inside Always Free.

You'll need:
- your Oracle Cloud account (you're signed in)
- the project on **GitHub**. If you haven't pushed it yet, do "Step 1 — Put the code on GitHub" in `README.md` first
- a free **DuckDNS** account for a domain name (step 5)

> **Tip:** go through the steps in order. Each one ends with a ✅ check. Don't move on until it passes.

---

## Part A — Create the server

### Step 1. Check your home region

Always Free servers can only be created in your **home region**. Yours is the one you signed up with,
**India South (Hyderabad)**, shown at the top right of the console. Keep it selected for every step below.

### Step 2. Create the VM instance

1. Click the **☰ menu** (top left) → **Compute** → **Instances**.
2. In the left panel, set **Compartment** to your root compartment (`devagarwal270303 (root)`).
3. Click **Create instance**.

**Basic information**
- **Name:** `orbit-arena`
- **Placement:** leave the default availability domain (Hyderabad has one: `AD-1`)

**Image and shape**
1. Under **Image**, click **Change image** → **Ubuntu** → pick **Canonical Ubuntu 24.04** (*not* "Minimal") → **Select image**.
2. Under **Shape**, click **Change shape**:
   - **Instance type:** Virtual machine
   - **Shape series:** **Ampere** (Arm)
   - Tick **VM.Standard.A1.Flex**. It shows an **Always Free-eligible** label.
   - **Number of OCPUs:** `1`
   - **Amount of memory (GB):** `6`
   - Click **Select shape**.

   > Why 1 OCPU / 6 GB? The free allowance is **2 OCPUs and 12 GB in total**, and this site easily runs in half of that.
   > It also leaves room for a second server later. If you go over the free limit, Oracle disables the instances.

**Networking**
- **Primary network:** **Create new virtual cloud network** (keep the suggested name)
- **Subnet:** **Create new public subnet**
- **Public IPv4 address:** make sure **Automatically assign public IPv4 address** is **on**

**Add SSH keys** (this is how you log in, since there's no password)
1. Choose **Generate a key pair for me**.
2. Click **Download private key**. You'll get a file like `ssh-key-2026-12-11.key`.
3. Also click **Download public key** to keep as a backup.
4. ⚠️ **Keep the private key safe.** Anyone with this file can log into your server. Never put it on GitHub.
   If you lose it, you can't log in.

**Boot volume**
- Leave the defaults (about 47–50 GB). Free storage is 200 GB in total.

4. Click **Create** (you may need to click **Review** first).

The instance shows **Provisioning**, then **Running**, after 1–3 minutes.

> **"Out of capacity for shape VM.Standard.A1.Flex"?** Free Arm servers are popular and sometimes run out.
> Options:
> - Try again a few hours later, or early morning / late night. It often works on a later try.
> - Or use the other free shape, **VM.Standard.E2.1.Micro** (AMD, 1 GB RAM). It's slow but works. If you do:
>   do the **swap file** part of step 7 with `4G` instead of `2G`, and in step 11 add these two lines to `.env`:
>   `JAVA_OPTS=-Xmx256m -Xss512k -XX:+UseSerialGC -XX:TieredStopAtLevel=1` and `PG_SHARED_BUFFERS=32MB`.
>   The first build takes 15–25 minutes on this small server.

✅ **Check:** the instance page shows **Running** and a **Public IP address** like `140.245.x.x`. **Write this IP down.**

### Step 3. Open web ports 80 and 443 in Oracle's firewall

Oracle blocks everything except SSH (port 22) by default. There are **two** firewalls to open: Oracle's
(this step) and the one inside Ubuntu (step 7).

1. On your instance page, find the **Primary VNIC** / **Networking** section and click the **Subnet** name
   (e.g. `subnet-20261211-xxxx`).
2. Open the **Security** tab (older console: **Security Lists** in the left menu) → click **Default Security List for vcn-…**.
3. Open **Security rules** / **Ingress Rules** → **Add Ingress Rules**.
4. Add the first rule:
   - **Source Type:** CIDR
   - **Source CIDR:** `0.0.0.0/0`
   - **IP Protocol:** TCP
   - **Destination Port Range:** `80,443`
   - **Description:** `Web traffic`
5. Click **+ Another Ingress Rule** and add a second one:
   - **Source CIDR:** `0.0.0.0/0`, **IP Protocol:** UDP, **Destination Port Range:** `443`, **Description:** `HTTP/3`
6. Click **Add Ingress Rules**.

✅ **Check:** the ingress rules list now shows 22 (already there), 80, 443 TCP and 443 UDP.

---

## Part B — Log in from Windows

### Step 4. Connect with SSH

Windows 10/11 already includes SSH. Open **PowerShell** (Start → type *PowerShell*) and run these one at a time.

1. Make a folder for the key and move the key into it. Change the file name to match your download:

```powershell
mkdir $env:USERPROFILE\.ssh -Force
Move-Item "$env:USERPROFILE\Downloads\ssh-key-2026-12-11.key" "$env:USERPROFILE\.ssh\orbit.key"
```

2. Lock the key's permissions. SSH refuses keys that other users can read:

```powershell
icacls "$env:USERPROFILE\.ssh\orbit.key" /inheritance:r
icacls "$env:USERPROFILE\.ssh\orbit.key" /grant:r "$($env:USERNAME):(R)"
```

3. Create a shortcut so you can type just `ssh orbit`. Put your public IP in place of `140.245.x.x`:

```powershell
Add-Content "$env:USERPROFILE\.ssh\config" "`nHost orbit`n  HostName 140.245.x.x`n  User ubuntu`n  IdentityFile ~/.ssh/orbit.key`n"
```

4. Connect:

```powershell
ssh orbit
```

The first time, it asks *"Are you sure you want to continue connecting?"*. Type `yes` and press Enter.

✅ **Check:** your prompt changes to something like `ubuntu@orbit-arena:~$`. You're now typing on the server.
All commands from here on run **on the server** unless a step says otherwise.

> To leave the server, type `exit`. To come back, run `ssh orbit` again.

---

## Part C — Prepare the server

### Step 5. Get a free domain name (DuckDNS)

HTTPS certificates need a domain name. DuckDNS gives you one for free.

1. On your PC, go to **https://www.duckdns.org** and sign in with GitHub or Google.
2. Under **domains**, type a name, e.g. `orbitarena-dev`, and click **add domain**.
   You now own `orbitarena-dev.duckdns.org`.
3. In the **current ip** box next to it, paste your server's **public IP** and click **update ip**.

> Already own a domain? Instead, add an **A record** for it (e.g. `tickets.yourdomain.com`) pointing to the public IP,
> and use that name everywhere this guide says `orbitarena-dev.duckdns.org`.

✅ **Check (on the server):**

```bash
getent hosts orbitarena-dev.duckdns.org
```

It should print your public IP. If it doesn't, wait 2–5 minutes and try again.

### Step 6. Update Ubuntu and add basic protection

```bash
sudo apt update && sudo apt -y upgrade
sudo timedatectl set-timezone Asia/Kolkata
sudo apt -y install fail2ban git
```

- `fail2ban` blocks IP addresses that keep failing to log in over SSH.
- Ubuntu installs security updates automatically (unattended-upgrades) by default.

Confirm that password logins are off (keys only) and root can't log in:

```bash
sudo sshd -T | grep -E '^(passwordauthentication|permitrootlogin)'
```

✅ **Check:** you see `passwordauthentication no` and `permitrootlogin no` (or `without-password`).

If the upgrade mentioned a new kernel, reboot, wait a minute, then reconnect from PowerShell with `ssh orbit`:

```bash
sudo reboot
```

### Step 7. Open ports 80/443 in Ubuntu's own firewall

Oracle's Ubuntu image has its own firewall rules (iptables) that block everything except SSH. Add web traffic
**above** the final "REJECT" rule:

```bash
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 80 -j ACCEPT
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 443 -j ACCEPT
sudo iptables -I INPUT 6 -m state --state NEW -p udp --dport 443 -j ACCEPT
sudo netfilter-persistent save
```

✅ **Check:**

```bash
sudo iptables -L INPUT -n --line-numbers
```

The lines with `dpt:80` and `dpt:443` must appear **before** the line that says `REJECT ... reject-with icmp-host-prohibited`.

**Swap file** (only needed for the 1 GB E2.1.Micro shape; optional on A1). It gives the server extra breathing room:

```bash
sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile
sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

### Step 8. Install Docker

```bash
curl -fsSL https://get.docker.com -o get-docker.sh
sudo sh get-docker.sh
sudo usermod -aG docker ubuntu
exit
```

That last `exit` logs you out so your new Docker permission takes effect. Reconnect from PowerShell:

```powershell
ssh orbit
```

✅ **Check:**

```bash
docker run --rm hello-world
docker compose version
```

You should see "Hello from Docker!" and a Compose version number.

---

## Part D — Deploy the site

### Step 9. Point the website at its own API (on your PC)

On the Oracle setup, the API lives on the same domain under `/api`. On **your PC**, open
`frontend/config.js` in VS Code and set:

```js
API_BASE: 'self',
```

Commit and push from your PC:

```bash
git add frontend/config.js
git commit -m "Use same-origin API on Oracle Cloud"
git push
```

> If you also deployed the frontend to GitHub Pages earlier, that copy will now look for its API on github.io and
> fall back to demo mode. That's fine: your real site is now the Oracle one.

### Step 10. Download the code onto the server

```bash
cd ~
git clone https://github.com/<your-username>/orbit-arena-tickets.git
cd orbit-arena-tickets
```

> If the repo is **private**, GitHub asks for a username and password. For the password, use a **Personal Access
> Token** (GitHub → Settings → Developer settings → Fine-grained tokens → read-only access to this repo).

### Step 11. Create the secrets file (.env)

```bash
cp .env.example .env
openssl rand -hex 24     # copy the output → POSTGRES_PASSWORD
openssl rand -hex 32     # copy the output → APP_SECRET
nano .env
```

In the editor, fill it in like this (with your own values):

```
DOMAIN=orbitarena-dev.duckdns.org
ACME_EMAIL=you@example.com
POSTGRES_PASSWORD=<first random string>
APP_SECRET=<second random string>
TURNSTILE_SECRET=
```

Save with **Ctrl+O**, **Enter**, then exit with **Ctrl+X**. Then lock the file so only you can read it:

```bash
chmod 600 .env
```

> `.env` is in `.gitignore`, so it never goes to GitHub. Keep it that way.

### Step 12. Build and start everything

```bash
docker compose up -d --build
```

The first build takes **5–10 minutes**, because Maven downloads the Java libraries and compiles the API on the Arm CPU.
Later updates are much faster.

✅ **Check:**

```bash
docker compose ps
```

All three services (`db`, `api`, `caddy`) should show **running**, and `db` should show **(healthy)**. Then watch the API start:

```bash
docker compose logs -f api
```

Wait for `Seeded event 1 with 16656 seats` and `Started TicketingApplication`, then press **Ctrl+C** to stop watching.
The site keeps running.

Caddy gets the HTTPS certificate on its own within a minute. To watch it:

```bash
docker compose logs caddy | grep -i -E "certificate obtained|error"
```

### Step 13. Open your site 🎉

On your PC, open **https://orbitarena-dev.duckdns.org**.

✅ **Check:**
- The padlock shows in the address bar (valid HTTPS).
- The badge at the top left says **LIVE**, not DEMO.
- Pick a section, choose a seat, buy it with a test name and email, and you get a booking code.
- Refresh the page: that seat now shows a fan sitting in it, because it was saved to the database.

Quick checks from the server:

```bash
curl -s https://orbitarena-dev.duckdns.org/api/health
curl -sI https://orbitarena-dev.duckdns.org | grep -i -E "strict-transport|x-frame|content-security"
```

---

## Part E — Security finishing touches

### Step 14. Turn on the bot check (Cloudflare Turnstile, free)

1. On your PC: **dash.cloudflare.com** → sign up (free) → **Turnstile** → **Add widget**.
   - **Hostname:** `orbitarena-dev.duckdns.org`
   - **Widget mode:** Managed
2. Copy the two keys:
   - **Site key** (public): put it in `frontend/config.js` → `TURNSTILE_SITE_KEY: '...'`, then commit and push from your PC.
   - **Secret key** (private): this goes **only** into `.env` on the server.
3. On the server:

```bash
cd ~/orbit-arena-tickets
git pull
nano .env            # paste the secret after TURNSTILE_SECRET=
docker compose up -d # recreates the API with the new secret
```

✅ **Check:** buying a seat still works, and `docker compose logs api | grep -i turnstile` no longer shows
"bot protection ... is OFF".

### Step 15. Lock down SSH (optional, recommended)

Your home internet IP can change, so this is optional. If your IP is fairly stable:

1. Find your PC's public IP (search "what is my ip").
2. Oracle console → your subnet → **Security** → Default Security List → edit the **port 22** rule → change
   **Source CIDR** from `0.0.0.0/0` to `<your-ip>/32`.

If you get locked out later, change it back to `0.0.0.0/0` in the console, which still works.

Also turn on **two-factor authentication** for your Oracle account (profile icon → **My profile** → security /
multi-factor authentication), and for GitHub, DuckDNS's login provider, and Cloudflare.

### Step 16. Daily database backups

```bash
cd ~/orbit-arena-tickets
chmod +x deploy/backup.sh
./deploy/backup.sh && ls -lh ~/backups
(crontab -l 2>/dev/null; echo "30 2 * * * $HOME/orbit-arena-tickets/deploy/backup.sh") | crontab -
```

This backs up every night at 2:30 AM and keeps 14 days. Every so often, copy a backup to your PC.
Run this in **PowerShell on your PC**, with the real date:

```powershell
scp orbit:~/backups/tickets-2026-12-12.sql.gz $env:USERPROFILE\Downloads\
```

Restoring a backup on the server, if you ever need it. This replaces the current data:

```bash
cd ~/orbit-arena-tickets
docker compose stop api
docker compose exec -T db psql -U tickets -d tickets -c "DROP SCHEMA public CASCADE; CREATE SCHEMA public;"
gunzip -c ~/backups/tickets-2026-12-12.sql.gz | docker compose exec -T db psql -U tickets -d tickets
docker compose start api
```

---

## Part F — Day-to-day

**Deploy a change** (after pushing from your PC):

```bash
ssh orbit
cd ~/orbit-arena-tickets
git pull
docker compose up -d --build
```

Frontend-only changes show up straight after `git pull`. Use **Ctrl+F5** in the browser if you still see the old version.

**Useful commands**

| What | Command |
|---|---|
| Status of all services | `docker compose ps` |
| API logs (live) | `docker compose logs -f api` |
| Restart the API | `docker compose restart api` |
| Stop everything | `docker compose down` (data is kept) |
| Disk space | `df -h /` |
| Memory | `free -h` |
| Clean old Docker images | `docker image prune -f` |

**After a reboot**, everything starts again by itself (`restart: unless-stopped`). Test it once with `sudo reboot`,
then reload the site after about a minute.

**Reset all seats** (deletes all bookings!):

```bash
docker compose down
docker volume rm orbit-arena-tickets_pgdata
docker compose up -d
```

---

## Things to know about Oracle Always Free

- **Stay inside the free limits.** That's 2 OCPUs and 12 GB of memory in total across Arm (A1) servers, plus up to two
  E2.1.Micro servers and 200 GB of total disk. Going over makes Oracle disable the Arm instances.
- **Idle servers can be reclaimed.** Oracle may reclaim an Always Free server if, over 7 days, its CPU, network
  and (on Arm) memory use **all** stay below 20%. A quiet demo site can match that. Keep your backups off the server
  (step 16) so you can rebuild in 15 minutes if it happens. Many people upgrade the account to **Pay As You Go** to
  avoid reclamation and capacity limits. Always Free resources stay free there, but read Oracle's current terms first,
  since anything beyond the free limits gets billed.
- **Outbound traffic:** 10 TB per month is free, far more than this site needs.

---

## Troubleshooting

| Problem | Fix |
|---|---|
| `ssh: connect ... timed out` | Is the instance **Running**? Is the IP in `~/.ssh/config` right? Does the security list still allow port 22 from your IP? |
| `Permissions for 'orbit.key' are too open` | Run the two `icacls` commands in step 4 again. |
| `Permission denied (publickey)` | Wrong key file, or the user isn't `ubuntu`. Check `IdentityFile` in `~/.ssh/config`. |
| Browser can't reach the site at all | Check **both** firewalls: the security list (step 3) and iptables (step 7). Then `docker compose ps` to see if `caddy` is running. |
| Certificate error / no padlock | DuckDNS must point to the **current** public IP (step 5). Check `docker compose logs caddy`. Ports 80 and 443 must be open for Let's Encrypt. |
| Badge says **DEMO** | `API_BASE` in `frontend/config.js` must be `'self'`, and you must have pulled that change. Check `docker compose logs api` for errors. |
| `api` keeps restarting | Run `docker compose logs api`. Usually a missing value in `.env`, or `POSTGRES_PASSWORD` changed after the first start (reset the DB volume as above). |
| Build fails with "Killed" | Out of memory. Add the swap file from step 7, then run `docker compose up -d --build` again. |
| "Bot check failed" | The site key in `config.js` and `TURNSTILE_SECRET` in `.env` must come from the same Turnstile widget, and its hostname must be your domain. |
| Out of capacity when creating the VM | Retry later, or use VM.Standard.E2.1.Micro (see step 2). |
| Instance stopped by itself | It may have been reclaimed as idle. **Start** it from the console. If it's gone, recreate it and restore a backup. |
