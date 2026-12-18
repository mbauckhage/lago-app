FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY index.html vite.config.js ./
COPY scripts/race-demo.js ./scripts/
COPY server/race-weather.js server/race-buildings.js ./server/
COPY shared ./shared
COPY src ./src
COPY public ./public
ARG RAILWAY_ENVIRONMENT_NAME
RUN npm run build && npm prune --omit=dev

FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --chown=node:node package.json ./
COPY --chown=node:node server ./server
COPY --chown=node:node src/release-notes.json ./src/release-notes.json
COPY --chown=node:node shared ./shared
USER node
CMD ["node", "server/index.js"]
