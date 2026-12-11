# 0012 V2 /meta server

Status: accepted for the local stack; the deploy waits on the owner's domain and VPS (plan V2.5)

## What runs

Five containers in `apps/server/compose.yaml`. `app` and `translation-server` sit on an `internal` network with no route out. Every container is read-only, drops every capability but the one it needs, has `no-new-privileges`, runs as a non-root user, and has a memory and pid limit and 2 × 5 MB of local logs.

- `edge`: Caddy, built `FROM caddy:2-alpine` by digest to run as uid 1000. TLS on the VPS, and the one hop whose `X-Forwarded-For` the app believes. Caddy replaces a client's own `X-Forwarded-For` with the address it saw.
- `app`: `src/meta.ts` behind Node's `http` server, Node 24 stripping the types.
- `translation-server`: Zotero's, built from commit `dc641b4` with its submodules at the commits it records (translators `474691f`). One line changes: it follows 3 redirects, HTTP and meta refresh counted together, instead of 10 (`MAX_REDIRECTS`, set by a checked `sed` in its Dockerfile). Upstream's entrypoint pulls the latest translators on every start, so it isn't used.
- `dns`: CoreDNS 1.14.1. With a proxy set, translation-server resolves each target itself before sending it (its `allowPrivateAddresses: false` check), and the internal network has no DNS for outside names. Without an answer, that check fails every lookup. The forwarder keeps translation-server's own check as the second layer the design wants. It opens nothing new: translation-server already reaches any public host through Smokescreen.
- `egress`: Smokescreen v1.0.1 (`b464c02`), on the internal network as `proxy.internal`. Its plain service name resolved to its outside address from inside, which the internal network can't reach.

Base images are pinned by digest: `node:24-bookworm-slim`, `golang:1.26-bookworm`, `gcr.io/distroless/static:nonroot`, `caddy:2-alpine` and `coredns/coredns:1.14.1`.

## No new packages

The plan listed `hono` and `undici` for V2, and the owner approved both. Neither is used.

- **Hono:** one endpoint doesn't need a router, and Hono on Node needs a third package, `@hono/node-server`.
- **undici:** the app's only outbound call is to translation-server on the internal network, so the built-in `fetch` with an `AbortSignal` covers it.
- **Types:** `meta.ts` is written against the web `Request` and `Response`, which the repo's DOM types cover. The 40 lines bridging it to `node:http` are plain JS, so `@types/node` isn't needed either.

## Memory and CPU (plan V2.1)

Measured through the stack on 2026-12-10, Docker Desktop on an arm64 Mac. The 24 I0.6 pages were run three times one at a time, then three times four at a time: 144 lookups in all.

| | translation-server |
| --- | --- |
| Idle | 112 MiB |
| Peak (cgroup `memory.peak`) | 311 MiB |
| After the four-at-a-time rounds | 291 to 300 MiB, flat |
| CPU per lookup | 75 to 95 ms |
| 24 pages, 4 at a time | 2.1 s |

Memory grows about 40 MiB a round over the first three, then stays level. `mem_limit` is 512 MB, against the plan's guess of 512 MB to 1 GB. The VPS is amd64, so the measurement is repeated there, and over a longer run, at deploy.

## Limits

- **Deadline:** 10 s from arrival, queue time included; the client then gets a 504.
- **Queue:** 4 lookups run at once and 16 wait; past that, a 429 comes at once.
- **Per client:** 2 lookups in flight and 60 a minute. An IPv6 client is keyed by its /64.
- **Per target host:** 30 a minute, with `www.` folded.
- **What translation-server fetches:** 5 MB, counted after gzip is decoded (its `httpMaxResponseSize`), and 3 redirects. Smokescreen drops a connection that sits idle for 10 s; translation-server's own timeout is 15 s between bytes.

A pasted URL must be `http` or `https` on its default port, with no user or password, and at most 2 KB.

**Not a hard per-request kill (the design asks for one).** translation-server can't stop one request without restarting the whole process. So the app holds the request's slot after the client's 504, up to 20 s more, while translation-server keeps working. Slow pages then fill the queue and turn into 429s, instead of piling up as unseen work. A page that keeps trickling bytes runs until the hold ends; after that the slot frees and translation-server works on, bounded only by its memory and pid limits.

The upgrade, if abuse shows up: a pool of translation-servers, one restarted after each timed-out request.

**Ports.** Smokescreen has no port rule, and translation-server follows redirects. The pasted URL's port is checked, and on the VPS a `DOCKER-USER` firewall rule keeps the outside network to 80 and 443, with 53 only for `dns` at its fixed address (README, Deploy). Untested until the VPS exists.

## User agent

translation-server's default is a Chrome user agent, which the I0.6 recordings used. `/meta` sends `Quotato/1 (+CONTACT_URL)` instead, as translation-server's README asks, and doesn't pose as a browser. The Art Institute, MFA Boston and the FBI vault answered 403 to it when fetched directly with it, and NPR stopped answering it after a few hundred test lookups. Pages found with the browser user agent and refused now give their students the manual form. `CONTACT_URL` is required and must be a page a site's owner can open; the GitHub repo is private.

## Logs

- **app:** one line per request, `{status, ms, host}`.
- **translation-server:** runs at `DEBUG_LEVEL=0`. At its default it logs each request's client address and full URL.
- **Smokescreen:** logs `host:port` for HTTPS, and only the host for plain HTTP; never a path. The client it sees is translation-server.
- **Caddy:** writes no access log. Its error log keeps the message and status, with the request's address, path, headers and TLS fields removed.

Removing that filter put the host's address into the logs on the first app restart; `stack-check.mjs` caught it.

## Exit (plan V2), against the local stack

`apps/server/stack-check.mjs`, run 2026-12-10 after the review fixes: 19 of 19 checks pass.

- **Containers:** each runs with its memory, pid and log settings, read-only and not as root.
- **I0.6 recordings:** 21 of 24 come back with the same type, title, authors and site, or refused as recorded. The other three are the user agent's doing, each confirmed by a direct fetch with it: MFA Boston answers 403, NPR doesn't answer at all, and the FBI vault, refused when recorded, now answers. Which pages refuse it changes from run to run (the Art Institute answered this time).
- **Redirects:** 3 hops are followed and a fourth is refused.
- **A request cut off mid-body** leaves the app running (before the fix it restarted the app).
- **`/meta` refusals:** it refuses 28 targets: private, loopback, link-local and metadata, CGNAT, IPv6 local and embedded, nip.io names, 8 redirects to them, and a rebinding name.
- **Smokescreen alone:**
  - It refuses all 17 targets by both CONNECT and GET. Each IPv6 literal is denied by a named rule; `metadata.google.internal` doesn't resolve off Google Cloud, and on it resolves to a link-local address that is refused.
  - With translation-server's own check switched off, 17 redirects (through redirectmeto.com; httpbin refuses private targets itself) and 5 lookups of a `rbndr.us` name connect to nothing private. Smokescreen refuses each IPv4 and named target.
  - translation-server's HTTP client fails IPv6 literals before they reach the proxy.
- **Slow and large pages:**
  - A page that answers after 10 s gets a 504 at 10.0 s.
  - The ECMAScript spec (0.9 MB gzipped, 7.8 MB decoded) is refused, while a 3.8 MB Gutenberg page is read.
- **Limits:**
  - A burst from 12 clients gets exactly 4 fast 429s, and the next request is served.
  - One client trips its limit at request 61 whatever `X-Forwarded-For` it sends, while another client doesn't.
  - One host trips its limit at request 31 while the client is under its own.
- **Logs:** no container logs a client address or a full URL.

Two rechecks of the perfect score:

- Pointing the app at the wrong trusted proxy fails the client and burst checks.
- Removing Caddy's log filter fails the log check.

The first run of these checks found a real bug: Node reports Caddy's address as `::ffff:172.30.0.10`, so every request looked like one client. `meta.test.ts` now covers it.

## In the app

- **Detect:** a paste that is one `http` or `https` address and nothing else is a URL, checked after DOIs and before ISBNs, so a page's numeric id that passes an ISBN checksum stays a page. It's stored without its fragment; the same address pasted again opens the source already there (V3 normalizes further).
- **Lookup:** the lookup worker posts the address to `PUBLIC_META_ORIGIN/meta` (set at build time; the local stack's `http://127.0.0.1:8787` by default), which is also in `connect-src`. `text/plain` keeps the request simple, so there's no preflight. The item comes in as the `translator` origin, which typed, imported and Crossref fields outrank.
- **The pasted address is the student's.** It's stored as a typed `URL`, so a page's canonical address doesn't replace the one they visited.
- **Offline or down:** offline, a URL stays pending and the retry queue looks it up again at start and on `online`, like a DOI. With the browser online and `/meta` unreachable, the server is down, and the source goes straight to "We couldn't find this one" and the manual form instead of waiting. Any answer but an item (not found, failed, too slow, busy) does the same.
- **The manual form** has no web page kind until V3, so a failed URL opens as a book with its URL filled in, and keeps the pasted address as its dedup key.

`e2e/urls.test.ts` covers this in three engines against the I0.6 recordings, served the way `/meta` answers them.

Left for the VPS: the deploy, the firewall rule, and the stack check run there.
