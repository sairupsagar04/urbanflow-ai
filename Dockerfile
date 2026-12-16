# UrbanFlow AI — multi-stage build.
# Stage 1 builds the SPA + bundled server; stage 2 is a slim runtime
# with production dependencies only, running as a non-root user.
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build

FROM node:22-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY --from=build /app/public ./public
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/health || exit 1
# Migrations + demo seed run first (idempotent), then the app.
CMD ["sh", "-c", "node dist/migrate.cjs && node dist/server.cjs"]
