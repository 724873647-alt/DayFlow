FROM node:22-bookworm-slim AS build
WORKDIR /opt/dayflow
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig*.json vite.config.ts index.html ./
COPY server/src ./server/src
COPY src ./src
COPY public ./public
COPY shared ./shared
RUN npm run build && npm prune --omit=dev --ignore-scripts

FROM node:22-bookworm-slim
WORKDIR /opt/dayflow
ENV NODE_ENV=production
COPY --from=build /opt/dayflow/package.json ./
COPY --from=build /opt/dayflow/node_modules ./node_modules
COPY --from=build /opt/dayflow/dist ./dist
COPY --from=build /opt/dayflow/dist-server ./dist-server
COPY --from=build /opt/dayflow/shared ./shared
USER node
CMD ["node","dist-server/cloud.js"]
