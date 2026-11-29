FROM mirror.gcr.io/library/node:22-slim AS builder

WORKDIR /app

COPY package.json ./
RUN npm install --no-package-lock

COPY . .
RUN npm run build && npm run build:server

FROM mirror.gcr.io/library/node:22-slim AS runtime

WORKDIR /app

COPY package.json ./
RUN npm install --omit=dev --no-package-lock

COPY --from=builder /app/dist ./dist
COPY --from=builder /app/dist-server ./dist-server
COPY --from=builder /app/data ./data

ENV NODE_ENV=production
ENV PORT=8080
EXPOSE 8080

CMD ["node", "dist-server/server.mjs"]
