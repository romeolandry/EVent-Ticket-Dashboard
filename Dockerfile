# ---- Build ----
FROM node:26-alpine AS build
WORKDIR /app

COPY package.json package-lock.json ./
# Node 26 / npm 11 : plus besoin de --legacy-peer-deps (bug « edgesOut » de npm 10)
ENV NODE_OPTIONS=--dns-result-order=ipv4first
RUN npm ci

COPY . .
RUN npm run build

# ---- Production ----
# Node : sert la SPA + l'API d'authentification (liste d'emails hors racine web)
FROM node:26-alpine
WORKDIR /app

COPY --from=build /app/dist ./dist
COPY server ./server

ENV PORT=8080 \
    DATA_DIR=/data

# SUPERUSER_EMAIL / VITE_WP_* : à fournir au runtime (jamais dans l'image).
# /data : volume contenant allowed-emails.json (fichier inaccessible via HTTP).
RUN mkdir -p /data && chown node:node /data
VOLUME ["/data"]
EXPOSE 8080

USER node
CMD ["node", "server/index.mjs"]
