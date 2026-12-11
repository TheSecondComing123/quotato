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
3. `docker compose -f compose.yaml -f compose.vps.yaml up -d --build`
4. Smokescreen has no port rule, so the host firewall keeps the outside network to web ports. Docker's `DOCKER-USER` chain sees container traffic: allow 80 and 443 out of the `outside` subnet, and 53 for `dns`, and drop the rest.
   ```bash
   SUBNET=$(docker network inspect quotato-meta_outside -f '{{(index .IPAM.Config 0).Subnet}}')
   iptables -I DOCKER-USER -s "$SUBNET" -p tcp -m multiport ! --dports 80,443,53 -m conntrack --ctstate NEW -j DROP
   iptables -I DOCKER-USER -s "$SUBNET" -p udp ! --dport 53 -m conntrack --ctstate NEW -j DROP
   ```
5. On the VPS, run `stack-check.mjs` with `META=https://meta.<domain>/meta EDGE=https://meta.<domain>/meta` and the same `.env`.
