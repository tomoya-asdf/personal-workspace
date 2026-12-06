FROM node:26.14.0-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY config/tsconfig.client.json ./config/
COPY src ./src
COPY vendor ./vendor
COPY scripts/build-vendor.mjs scripts/npm-notices.mjs ./scripts/
COPY public/index.html public/style.css public/manifest.webmanifest public/icon.svg public/sw.js public/offline.html ./public/
COPY public/icons ./public/icons
COPY LICENSE ./
COPY licenses/toast-ui-editor-3.2.2.txt ./licenses/
RUN npm run build && node scripts/npm-notices.mjs dist/licenses/npm && npm prune --omit=dev --no-audit --no-fund

FROM node:26.14.0-trixie-slim
WORKDIR /app
ENV NODE_ENV=production
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates postgresql-client-17 rclone \
    && rm -rf /var/lib/apt/lists/* && install -d -m 0700 -o node -g node /app/backups
COPY --from=build /app/package.json /app/LICENSE ./
COPY --from=build /app/src ./src
COPY --from=build /app/public ./public
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist/licenses ./licenses
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s CMD ["node", "-e", "fetch('http://127.0.0.1:8080/health').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"]
CMD ["node", "--experimental-strip-types", "src/server.ts"]
