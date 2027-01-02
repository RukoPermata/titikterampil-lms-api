FROM node:22-alpine AS base
WORKDIR /app

FROM base AS deps
COPY package.json package-lock.json ./
RUN npm ci

FROM deps AS build
COPY . .
RUN npm run build

# One-shot migration runner: has drizzle-kit (devDependency), drizzle/ folder and drizzle.config.ts.
FROM build AS migrate
CMD ["npx", "drizzle-kit", "migrate"]

FROM base AS prod-deps
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

FROM base AS release
ENV NODE_ENV=production
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./

USER node
EXPOSE 4000/tcp
ENTRYPOINT ["node", "dist/src/main.js"]
