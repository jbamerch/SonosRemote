# SonosRemote

**SonosRemote** is a lightweight, self-hosted Sonos controller packaged as a single **Docker container** with a sleek, mobile-first **installable PWA**. It discovers and controls local **Sonos S1 & S2** speakers over UPnP/SOAP and lets you control your speakers securely from **anywhere in the world** over 5G via Cloudflare Tunnel, Tailscale, or a reverse proxy.

---

## Features

- **Real-Time Live Sync (SSE):** Sub-second playback, track metadata, volume, and group topology updates across all connected phones.
- **SSRF-Safe Album Art Proxy (`/api/art`):** Proxies local LAN Sonos album art (`http://<sonos-ip>:1400/getaa`) securely over HTTPS so artwork loads reliably on remote phones over 5G.
- **Full Transport & Playback:** Play/Pause, Next/Previous, interactive Seek scrubber, Shuffle, Repeat (Off/All/One), Crossfade, Queue Viewer (jump/remove/clear), and OS Media Session lock-screen controls.
- **Multi-Room Grouping & Volume:** 1-tap **Group All (Party Mode)**, **Ungroup All**, **Pause All**, custom speaker grouping checkboxes, proportional Group Volume slider, and expandable Per-Room Volume + Mute controls.
- **Audio EQ & Soundbar Controls:** Night Mode & Speech Enhancement (on supported Sonos soundbars), plus Bass, Treble, and Loudness controls.
- **1-Tap Quick Scenes:** Capture current room grouping, volumes, and an optional favorite into reusable presets (e.g. *Dinner Service*, *Patio Chill*).
- **Sleep Timer:** Automatically pause any room or group after 15–120 minutes.
- **Sonos Favorites, Playlists & Custom Radio Streams:** Searchable artwork grid + 1-tap playback + custom HTTP/HTTPS internet radio stream URL player + Recently Played history.
- **Daily Automation Schedules (`node-cron`):** Timezone-aware recurring schedules by day of week (`play_favorite`, `set_volume`, `pause_all`) with manual **Run Now** testing.
- **Role-Based Access & Volume Safety Caps:** `admin` and `controller` roles with server-enforced per-room max volume caps, hidden-room support, bcrypt password hashing, `httpOnly` JWT cookies, rate limiting, and an Activity Audit Log.
- **Zero-Hardware Mock Mode (`MOCK_SONOS=true`):** Simulates 3 Sonos rooms (`Dining Room`, `Bar`, `Patio`) with live playback and artwork for instant testing and development.

---

## Quick Start (Docker Compose)

> For full Linux image building, Docker Hub (`bindujohal/sonosremote:latest`), Unraid Compose Manager `.env`, and remote access instructions, see **[DEPLOYMENT.md](./DEPLOYMENT.md)**.

1. **Clone the repository and create your `.env` file:**
   ```bash
   git clone https://github.com/jbamerch/SonosRemote.git
   cd SonosRemote
   cp .env.example .env
   ```

2. **Generate a strong `JWT_SECRET` (minimum 32 characters — required in production):**
   ```bash
   openssl rand -hex 32
   ```
   Edit `.env` and set:
   - `JWT_SECRET` — paste the 64-character hex string from above
   - `ADMIN_EMAIL` & `ADMIN_PASSWORD` — your initial admin login credentials
   - `TZ` — your local IANA timezone (e.g. `America/Toronto`, `America/New_York`, `Europe/London`)
   - `SONOS_SPEAKER_IPS` — leave blank for automatic SSDP discovery, or set one speaker IP if using VLANs

3. **Start the container:**
   ```bash
   docker compose up -d --build
   ```
   *(The image is tagged `bindujohal/sonosremote:latest` so you can also `docker compose push` to Docker Hub or pull directly on Unraid. If you prefer bridge networking with `ports:` instead of `network_mode: host`, comment out `network_mode: host`, uncomment `ports:` in `docker-compose.yml`, and set one speaker IP in `SONOS_SPEAKER_IPS`.)*

   For local Docker development with live code mounting and `MOCK_SONOS=true`:
   ```bash
   docker compose -f docker-compose.dev.yml up --build
   ```

4. **Open the web app:**
   Navigate to `http://<your-server-ip>:3050` on your phone or computer and sign in.

5. **Install as a Mobile App (PWA):**
   - **iOS (Safari):** Tap **Share** → **Add to Home Screen**.
   - **Android (Chrome):** Tap the menu (**⋮**) → **Install App** / **Add to Home screen**.

---

## Unraid Setup Notes

When deploying on Unraid via **Docker Compose Manager**:
- Paste [docker-compose.yml](./docker-compose.yml) into your stack and put your variables in Unraid's **`.env` file** (`JWT_SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `PORT`, `TZ`, `SONOS_SPEAKER_IPS`, and `DATA_DIR=/mnt/user/appdata/sonosremote`).
- **Network Type:** Uses `network_mode: host` so SSDP multicast (`239.255.255.250:1900`) and Sonos UPnP event callbacks reach the container across your LAN.
- **Persistent Volume:** `${DATA_DIR:-./data}:/app/data` (set `DATA_DIR=/mnt/user/appdata/sonosremote` in your Unraid `.env` file).

---

## Remote Access via Cloudflare Tunnel (Zero Open Router Ports)

Expose SonosRemote securely at `https://music.yourdomain.com` without port-forwarding on your router:

1. In the **Cloudflare Zero Trust Dashboard**, open **Networks → Tunnels** and create (or select) a tunnel running `cloudflared` on your LAN/Unraid server.
2. Under **Public Hostname**, click **Add a public hostname**:
   - **Subdomain:** `music`
   - **Domain:** `yourdomain.com`
   - **Service Type:** `HTTP`
   - **URL:** `<your-server-lan-ip>:3050` (e.g. `192.168.1.10:3050` or `localhost:3050` if `cloudflared` shares host networking)
3. Ensure `TRUST_PROXY=1` and `NODE_ENV=production` are set in `.env` so secure cookies and client IP rate limiting work accurately behind Cloudflare.
4. *(Optional)* Keep Cloudflare's default streaming/SSE support enabled — SonosRemote sends 25-second SSE heartbeats (`: ping`) and `X-Accel-Buffering: no` so live connections stay open cleanly.
5. Open `https://music.yourdomain.com` on your phone over 5G and add it to your Home Screen!

> **Tailscale alternative:** If you prefer private VPN access, install Tailscale on your server and phone, and access `http://<tailscale-ip>:3050` (or enable `tailscale serve --bg 3050` for automatic HTTPS).

---

## Local Development & Testing (No Sonos Hardware Needed)

```bash
npm install
npm run build:css
MOCK_SONOS=true NODE_ENV=development PORT=3050 npm start
```

Open `http://localhost:3050` and sign in with the default dev credentials (`admin@example.com` / `ChangeMe123!`).

### Running Verification Checks
```bash
npm run lint:syntax   # Check syntax of all JS files
npm run build:css     # Compile & minify Tailwind CSS
npm test              # Run unit tests (volume caps, SSRF proxy, JWT guard, scheduler)
npm run test:e2e      # Run end-to-end API + SSE smoke test in MOCK_SONOS=true mode
```

---

## Troubleshooting (VLANs, SSDP Multicast & Manual Speaker IPs)

### No speakers are discovered on startup
1. **Verify `network_mode: host`:** Docker's default `bridge` network blocks SSDP multicast (`239.255.255.250:1900`). Ensure `network_mode: host` is active.
2. **Speakers are on a separate IoT VLAN:** Multicast SSDP does not cross VLANs unless an mDNS/SSDP repeater is configured. Simply set **one** speaker's static IP in `.env`:
   ```env
   SONOS_SPEAKER_IPS=192.168.20.50
   ```
   Or enter it in **Settings → Manual Sonos Speaker IPs** and tap **Rescan**. Only one speaker IP is needed — SonosRemote queries that speaker's ZoneGroupTopology to discover every speaker in your household.
3. **Firewall rules across VLANs:** Allow TCP port `1400` from the SonosRemote host to your Sonos VLAN, and allow Sonos speakers to reach the container's UPnP event listener port (default `6329` on the host) for instant push events. Even if UPnP event callbacks are blocked, SonosRemote automatically falls back to lightweight periodic polling.

### Album art doesn't load remotely
- SonosRemote proxies local `http://<sonos-ip>:1400/getaa` artwork through `/api/art`. Make sure your reverse proxy forwards cookies and does not strip query strings on `/api/art`.

### Container refuses to start in production
- In `NODE_ENV=production`, SonosRemote enforces a strict `JWT_SECRET` check and will exit if `JWT_SECRET` is missing, shorter than 32 characters, or looks like a placeholder value. Generate one with `openssl rand -hex 32`.
