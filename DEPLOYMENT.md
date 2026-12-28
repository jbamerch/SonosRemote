# SonosRemote Deployment Guide

This guide covers building the **SonosRemote** Docker image on a Linux machine, pushing to Docker Hub, deploying on **Unraid** or any Linux server, and exposing it securely over the internet via **Cloudflare Tunnel** or **Tailscale**.

---

## 1. Build the Docker Image on a Linux Machine

### First-Time Clone & Build
```bash
git clone https://github.com/jbamerch/SonosRemote.git
cd SonosRemote

# Build and tag the Docker image
docker build -t bindujohal/sonosremote:latest .
```

### Push to Docker Hub (Optional — lets Unraid pull without building locally)
```bash
docker login
docker push bindujohal/sonosremote:latest
```

### Multi-Arch Build (`amd64` + `arm64` for Unraid & Raspberry Pi)
```bash
docker buildx build \
  --platform linux/amd64,linux/arm64 \
  -t bindujohal/sonosremote:latest \
  --push .
```

### Updating the Image Later
```bash
cd SonosRemote
git pull
docker build -t bindujohal/sonosremote:latest .
docker push bindujohal/sonosremote:latest   # if using Docker Hub
```

---

## 2. Deploy on Unraid (Docker Compose Manager)

1. Open **Docker → Compose** in Unraid and create a new stack (e.g. `sonosremote`).
2. Paste the contents of [`docker-compose.yml`](./docker-compose.yml) into the Compose file editor.
   - If pulling your prebuilt image from Docker Hub (`bindujohal/sonosremote:latest`), you can remove the `build: .` line in Unraid's editor.
   - `docker-compose.yml` mounts `/etc/localtime:/etc/localtime:ro` and `${DATA_DIR:-./data}:/app/data` (set `DATA_DIR=/mnt/user/appdata/sonosremote` in `.env` so SQLite lives on Unraid `appdata` rather than `/boot`).
3. Open the stack's **`.env` file** editor in Unraid and add:
   ```env
   NODE_ENV=production
   PORT=3050
   TZ=America/Toronto
   APP_TITLE=SonosRemote
   DATA_DIR=/mnt/user/appdata/sonosremote
   TRUST_PROXY=1

   # Generate a 64-char secret with: openssl rand -hex 32
   JWT_SECRET=replace-with-output-of-openssl-rand-hex-32

   # Initial admin account (created on first startup)
   ADMIN_NAME=Admin
   ADMIN_EMAIL=you@example.com
   ADMIN_PASSWORD=YourStrongPassword!

   # Leave blank for automatic SSDP LAN discovery, or set 1 speaker IP for VLANs
   SONOS_SPEAKER_IPS=
   MOCK_SONOS=false
   ```
4. Click **Compose Up** (or **Update Stack** whenever you push a new `bindujohal/sonosremote:latest` image).

### Host vs. Bridge Networking
- **Recommended (`network_mode: host`):** Required for automatic Sonos SSDP multicast discovery (`239.255.255.250:1900`) and real-time UPnP event callbacks.
- **Bridge Mode Alternative (`ports:`):** If you prefer bridge networking (e.g. to share a Docker network with a `cloudflared` container), comment out `network_mode: host`, uncomment `ports: - "${PORT:-3050}:${PORT:-3050}"` in `docker-compose.yml`, and set at least **one** speaker's local IP in `SONOS_SPEAKER_IPS`.

---

## 3. Build & Run Directly on Linux / Raspberry Pi

```bash
git clone https://github.com/jbamerch/SonosRemote.git
cd SonosRemote
cp .env.example .env

# Generate a strong JWT secret and update .env
openssl rand -hex 32
nano .env

docker compose up -d --build
```

Check container health:
```bash
curl http://127.0.0.1:3050/health
# Expected: {"status":"ok","db":true,"speakers":...}
```

Update later:
```bash
cd SonosRemote
git pull
docker compose up -d --build
```

---

## 4. Remote Access (5G / Anywhere in the World)

### Option A: Cloudflare Tunnel (Recommended — Zero Open Router Ports)
1. In **Cloudflare Zero Trust → Networks → Tunnels**, select your LAN/Unraid `cloudflared` tunnel.
2. Add a **Public Hostname**:
   - **Subdomain:** `music`
   - **Domain:** `yourdomain.com`
   - **Type:** `HTTP`
   - **URL:** `<server-or-unraid-ip>:3050` (or `localhost:3050` if `cloudflared` uses host networking)
3. Ensure `NODE_ENV=production` and `TRUST_PROXY=1` are set in `.env`.
4. Visit `https://music.yourdomain.com` on your phone. Album art is proxied through `/api/art` and live updates stream over `/api/events` (with 25-second SSE keep-alive heartbeats).

### Option B: Tailscale
Run `tailscale serve --bg 3050` on the host, or access `http://<tailscale-ip>:3050` directly from any device on your tailnet.

---

## 5. Install as a Phone App (PWA)

- **iPhone / iPad (Safari):** Open your SonosRemote URL → tap **Share** → **Add to Home Screen**.
- **Android (Chrome):** Open your SonosRemote URL → tap **⋮** → **Install App**.

---

## 6. Troubleshooting

| Symptom | Cause & Fix |
|---|---|
| Container exits immediately in production | `JWT_SECRET` is missing, `< 32` chars, or a placeholder. Generate one via `openssl rand -hex 32`. |
| `0 speakers` discovered | Ensure `network_mode: host` is active, OR set one speaker's static IP in `SONOS_SPEAKER_IPS` (required if Sonos is on a separate IoT VLAN). |
| VLAN firewall blocking speakers | Allow TCP port `1400` from the SonosRemote host to the Sonos VLAN. Optionally allow Sonos speakers to reach host TCP port `6329` for instant UPnP push events (otherwise SonosRemote falls back to periodic sync). |
| Album art fails on 5G | Verify your reverse proxy forwards cookies and query strings to `/api/art`. |
| SQLite database resets on rebuild | Ensure `${DATA_DIR:-./data}:/app/data` is mapped to persistent host storage (e.g. `/mnt/user/appdata/sonosremote`). |
