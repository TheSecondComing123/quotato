# Zotero's translation-server from a pinned upstream commit with its submodules (translators included) at
# the commits that commit records, changed in one line: 3 redirects (HTTP and meta refresh together), not 10
# (plan V2, decision 0012). Not the Docker Hub image, which predates upstream's
# redirect and DNS-rebinding checks (plan VD2). Upstream's entrypoint pulls the latest translators on
# every start, so it isn't used.
FROM node:24-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8 AS build
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates
ARG COMMIT=dc641b4e03bd0ac9060ece42e4b823301475afbd
RUN git clone https://github.com/zotero/translation-server.git /app \
 && git -C /app checkout "$COMMIT" \
 && git -C /app submodule update --init --recursive
WORKDIR /app
RUN sed -i 's/^const MAX_REDIRECTS = 10;$/const MAX_REDIRECTS = 3;/' src/http.js \
 && grep -qx 'const MAX_REDIRECTS = 3;' src/http.js \
 && npm ci --omit=dev

FROM node:24-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8
COPY --from=build --exclude=.git --exclude=modules/*/.git /app /app
WORKDIR /app
USER node
EXPOSE 1969
CMD ["node", "src/server.js"]
