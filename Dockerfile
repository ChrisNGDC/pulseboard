# Multi-stage build for Koyeb or any container host. Render can build the
# Node project natively and does not need this file.
FROM node:24-bookworm-slim AS build
WORKDIR /app
ENV NODE_ENV=development

COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci

COPY . .
RUN npm run build

FROM node:24-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci --omit=dev && npm cache clean --force

COPY --from=build /app/apps/api/dist apps/api/dist
COPY --from=build /app/apps/web/dist apps/web/dist
COPY --from=build /app/packages/shared/dist packages/shared/dist
COPY apps/api/drizzle apps/api/drizzle

ENV MIGRATIONS_DIR=/app/apps/api/drizzle
ENV SPA_DIR=/app/apps/web/dist
ENV PORT=10000
EXPOSE 10000

USER node
CMD ["node", "apps/api/dist/index.js"]
