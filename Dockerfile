FROM node:20-slim AS build

WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
RUN npm run build

FROM node:20-slim AS runtime

ENV NODE_ENV=production
WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev

COPY --from=build /app/dist ./dist
COPY scripts ./scripts

USER node
EXPOSE 3000

CMD ["node", "dist/server.js"]

FROM runtime AS worker

USER root
RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg \
  && rm -rf /var/lib/apt/lists/*
USER node

CMD ["node", "dist/worker.js"]

# Render builds the final stage in a multi-stage Dockerfile and cannot select
# a target stage. The API stage therefore inherits the worker image (including
# FFmpeg) so the same image can run either command. Render's web service uses
# this default command; the background worker overrides it with
# `node dist/worker.js`.
FROM worker AS api

CMD ["node", "dist/server.js"]
