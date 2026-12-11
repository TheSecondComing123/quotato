FROM node:24-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8
WORKDIR /app
COPY package.json ./
COPY src/meta.ts src/server.js ./src/
USER node
EXPOSE 8080
CMD ["node", "src/server.js"]
