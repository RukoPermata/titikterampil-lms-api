FROM node:22-alpine AS base
WORKDIR /app

FROM base AS deps
COPY package.json package-lock.json ./
RUN npm ci

FROM deps AS build
COPY . .
RUN npm run build

# One-shot migration runner (dipakai compose bila migrasi ingin dipisah dari api).
FROM build AS migrate
CMD ["./node_modules/.bin/drizzle-kit", "migrate"]

FROM base AS prod-deps
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

FROM base AS release
ENV NODE_ENV=production
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/drizzle ./drizzle
COPY --from=build /app/drizzle.config.ts ./drizzle.config.ts
COPY --from=build /app/src ./src
COPY package.json ./

USER node
EXPOSE 4000/tcp
# Migrasi idempoten dijalankan sebelum server start agar deploy ke Dokploy/registry
# tidak pernah meninggalkan database kosong.
ENTRYPOINT ["sh", "-c", "./node_modules/.bin/drizzle-kit migrate && exec node dist/src/main.js"]
