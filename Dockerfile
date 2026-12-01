# syntax=docker/dockerfile:1

FROM node:24-bookworm-slim AS build
WORKDIR /app

COPY package.json package-lock.json ./
COPY apps/backend/package.json ./apps/backend/
COPY apps/frontend/package.json ./apps/frontend/
COPY packages/shared/package.json ./packages/shared/
RUN npm ci

COPY tsconfig.base.json ./
COPY apps/backend/tsconfig.json ./apps/backend/
COPY apps/backend/src ./apps/backend/src
COPY apps/frontend ./apps/frontend
COPY packages/shared ./packages/shared
# Relative /api requests use the same public origin as the frontend.
ENV VITE_API_BASE_URL=""
RUN npm run build
# The source workspace points to TypeScript. The image runs compiled JS only.
RUN node -e "const fs=require('node:fs');const p='packages/shared/package.json';const value=JSON.parse(fs.readFileSync(p,'utf8'));value.main='dist/index.js';value.types='dist/index.d.ts';fs.writeFileSync(p,JSON.stringify(value));" \
    && npm prune --omit=dev

FROM node:24-bookworm-slim AS backend
WORKDIR /app
ENV NODE_ENV=production \
    DEPLOY_MODE=cloud \
    PORT=4000

COPY --from=build /app/package.json /app/package-lock.json ./
COPY --from=build /app/apps/backend/package.json ./apps/backend/
COPY --from=build /app/apps/frontend/package.json ./apps/frontend/
COPY --from=build /app/packages/shared/package.json ./packages/shared/
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/packages/shared/dist ./packages/shared/dist
# Keep the three-level source layout: config.ts resolves /app from this path.
COPY --from=build /app/apps/backend/dist/apps/backend/src ./apps/backend/src
COPY data ./data
COPY skills/ai-gm/prompt-pack.json ./skills/ai-gm/prompt-pack.json
RUN mkdir -p /app/storage && chown node:node /app/storage
USER node
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD ["node", "-e", "fetch('http://127.0.0.1:4000/health',{signal:AbortSignal.timeout(3000)}).then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node", "apps/backend/src/index.js"]

FROM nginx:stable-alpine AS web
COPY --from=build /app/apps/frontend/dist /usr/share/nginx/html
COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD wget -q -O /dev/null http://127.0.0.1:8080/health
