# syntax=docker/dockerfile:1

# --- Build: compile the web UI and the server, then keep only production deps ---
# Same Node major and Debian release as the runtime image, so the native modules
# (better-sqlite3, sharp) installed here load there.
FROM node:26-trixie AS build
WORKDIR /app

COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci

COPY . .
RUN npm run build \
 && npm prune --omit=dev \
 && mkdir -p /data

# --- Runtime: distroless Node (no shell, no package manager), non-root ---
FROM gcr.io/distroless/nodejs26-debian13:nonroot
WORKDIR /app

ENV NODE_ENV=production \
    PORT=37291 \
    DATA_DIR=/data

COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/drizzle ./drizzle
COPY --from=build --chown=nonroot:nonroot /data /data

VOLUME ["/data"]
EXPOSE 37291

# The image's entrypoint is node itself.
CMD ["dist/index.js"]
