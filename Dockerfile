FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:22-slim
LABEL org.opencontainers.image.source=https://github.com/dc-dept/tabloom
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000
WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/server ./server
COPY --from=build /app/shared ./shared
COPY --from=build /app/web/dist ./web/dist
# 就是 node；有些平台只看得懂數字，才能確認不是 root。
USER 1000:1000
# tabloom 只接受 TABLOOM_URL 的主機名稱，所以要帶上相同的 Host。
HEALTHCHECK --interval=30s --start-period=60s --start-interval=2s --timeout=5s CMD ["node", "-e", "require('http').get({ port: process.env.PORT, headers: { host: new URL(process.env.TABLOOM_URL || 'http://localhost').host } }, (r) => process.exit(r.statusCode === 200 ? 0 : 1)).on('error', () => process.exit(1))"]
EXPOSE 3000
CMD ["node", "server/index.ts"]
