# ─── Build: typecheck, bundle the frontend and the server ──────────────────────────────
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
# Bake frontend build settings in at build time, e.g. --build-arg VITE_LIVE_API=off
ARG VITE_LIVE_API=
ARG BASE_PATH=/
ARG SITE_URL=
RUN VITE_LIVE_API="$VITE_LIVE_API" BASE_PATH="$BASE_PATH" SITE_URL="$SITE_URL" npm run build

# ─── Run: the server bundle has no runtime dependencies ────────────────────────────────
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production \
    PORT=8080
COPY --from=build /app/dist ./dist
COPY --from=build /app/dist-server ./dist-server
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD wget -qO- "http://127.0.0.1:${PORT}/api/health" > /dev/null || exit 1
CMD ["node", "dist-server/node.js"]
