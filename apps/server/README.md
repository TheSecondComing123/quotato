# /meta server

One endpoint, `POST /meta`, with a pasted URL as `text/plain`: it answers `{ "item": <CSL-JSON> }` or `{ "error": … }`, and never returns page content. Why it's built this way: [decision 0012](../../docs/decisions/0012-meta-server.md).

| Service | What it is | Networks |
| --- | --- | --- |
| `edge` | Caddy: TLS, and the one trusted hop for client addresses | internal, outside |
| `app` | `src/server.js` and `src/meta.ts`: limits, queue, deadline, CORS | internal |
| `translation-server` | Zotero's, unmodified, from a pinned commit | internal |
| `dns` | CoreDNS: answers translation-server's own address check | internal, outside |
| `egress` | Smokescreen: the only way out, refusing non-public addresses | internal, outside |

## Run it here

```bash
cd apps/server
APP_ORIGIN=http://localhost:4173 CONTACT_URL=http://localhost:4173 docker compose up -d --build
APP_ORIGIN=http://localhost:4173 CONTACT_URL=http://localhost:4173 node stack-check.mjs
```

`/meta` is then on `http://127.0.0.1:8787/meta`. The web app's build reads its origin from `PUBLIC_META_ORIGIN`. `stack-check.mjs` runs V2's exit list against the running stack and reaches real sites.

## Deploy (owner: plan V2.5, VD12)

1. A small VPS with Docker, and a name for it in DNS (`meta.<domain>`).
2. A `.env` beside `compose.yaml`:
   ```
   APP_ORIGIN=https://<the app's origin>
   CONTACT_URL=https://<a public page about Quotato>
   SITE_ADDRESS=meta.<domain>
   ```
3. Smokescreen has no port rule, so the host firewall keeps the outside network (`172.31.0.0/24`) to web ports. Docker's `DOCKER-USER` chain sees container traffic. Each `-I` goes on top, so the rules below end up in reverse: 80 and 443 out for anything on the network, 53 out only for `dns` (`172.31.0.53`), and every other new connection dropped. Set them before the stack first starts, and save them so they come back at boot before Docker does (Docker keeps a `DOCKER-USER` chain it finds):
   ```bash
   apt-get install -y iptables-persistent
   iptables -N DOCKER-USER 2>/dev/null || true
   iptables -F DOCKER-USER
   iptables -A DOCKER-USER -j RETURN
   iptables -I DOCKER-USER -s 172.31.0.0/24 -m conntrack --ctstate NEW -j DROP
   iptables -I DOCKER-USER -s 172.31.0.53 -p udp --dport 53 -j RETURN
   iptables -I DOCKER-USER -s 172.31.0.53 -p tcp --dport 53 -j RETURN
   iptables -I DOCKER-USER -s 172.31.0.0/24 -p tcp -m multiport --dports 80,443 -j RETURN
   netfilter-persistent save
   ```
4. `docker compose -f compose.yaml -f compose.vps.yaml up -d --build`. After any reboot, `iptables -S DOCKER-USER` should list the four rules above before the final `RETURN`.
5. On the VPS, run `stack-check.mjs` with `META=https://meta.<domain>/meta EDGE=https://meta.<domain>/meta` and the same `.env`.
