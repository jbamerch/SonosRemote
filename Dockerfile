# Stage 1: Install dependencies and build minified Tailwind CSS
FROM node:22-alpine AS builder

WORKDIR /app

COPY package.json package-lock.json tailwind.config.js ./
RUN npm ci

COPY src ./src
COPY public ./public
COPY scripts ./scripts

RUN npm run build:css && npm prune --omit=dev

# Stage 2: Minimal production runtime (drops to non-root `node` via su-exec)
FROM node:22-alpine AS runtime

WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3050
ENV DB_PATH=/app/data/sonosremote.db

RUN apk add --no-cache su-exec ffmpeg yt-dlp espeak-ng

COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/src ./src
COPY --from=builder /app/public ./public
COPY --from=builder /app/scripts/docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh

RUN chmod +x /usr/local/bin/docker-entrypoint.sh \
  && mkdir -p /app/data \
  && chown -R node:node /app

EXPOSE 3050

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD wget -qO- http://127.0.0.1:${PORT:-3050}/health || exit 1

ENTRYPOINT ["/usr/local/bin/docker-entrypoint.sh"]
CMD ["node", "--experimental-sqlite", "src/server.js"]
