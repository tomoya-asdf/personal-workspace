FROM node:24.22.3-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.json ./
RUN npm ci --no-audit --no-fund
COPY src ./src
COPY vendor ./vendor
COPY scripts/build-vendor.mjs scripts/npm-notices.mjs ./scripts/
COPY public/index.html public/style.css public/manifest.webmanifest public/icon.svg ./public/
COPY LICENSE THIRD-PARTY-NOTICES.md ./
COPY licenses/toast-ui-editor-3.2.2.txt ./licenses/
RUN npm run build && node scripts/npm-notices.mjs dist/licenses/npm && npm prune --omit=dev --no-audit --no-fund

FROM node:24.22.3-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/package.json /app/LICENSE /app/THIRD-PARTY-NOTICES.md ./
COPY --from=build /app/src ./src
COPY --from=build /app/public ./public
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist/licenses ./licenses
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s CMD ["node", "-e", "fetch('http://127.0.0.1:8080/health').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"]
CMD ["node", "--experimental-strip-types", "src/server.ts"]
