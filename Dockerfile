FROM node:26.15.1-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY vite.config.ts ./
COPY core core
COPY server server
COPY web web
RUN npm run build
# A checkout may be readable by its owner only; the user of the last stage has to read it too.
RUN chmod -R a+rX package.json core server dist

FROM node:26.15.1-slim
ENV NODE_ENV=production NPM_CONFIG_UPDATE_NOTIFIER=false
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/package.json ./
COPY --from=build /app/core core
COPY --from=build /app/server server
COPY --from=build /app/dist/web dist/web
RUN install -d -o node -g node -m 700 /data
USER node
VOLUME /data
# HOST, PORT, DATA_DIR and TRUST_PROXY are set in docker-compose.yml: there no .env can change them.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --start-interval=2s \
  CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.PORT || 3000}/api/health`).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "server/main.ts"]
