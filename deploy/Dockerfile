# syntax=docker/dockerfile:1
# Single-container build for platforms that run one web service (Render, HF Spaces, etc.).
# nginx serves the built client and proxies /api to the Node API; the Python chatbot
# runs beside it on loopback. One public port, one origin, so the refresh cookie works.

# ---- 1. Build the React client ----
FROM node:22-bookworm-slim AS client-build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig.json vite.config.ts index.html ./
COPY src ./src
COPY public ./public
RUN npm run build

# ---- 2. Install API production dependencies ----
FROM node:22-bookworm-slim AS server-deps
WORKDIR /srv/server
COPY server/package.json server/package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force

# ---- 3. Runtime: nginx + Node API + Python chatbot ----
FROM python:3.12-slim-bookworm

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    NODE_ENV=production

RUN apt-get update && apt-get install -y --no-install-recommends \
      nginx supervisor gettext-base curl ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && rm -f /etc/nginx/conf.d/default.conf /etc/nginx/sites-enabled/default

# Node binary from the same Debian 12 (glibc) base as the build stages.
COPY --from=server-deps /usr/local/bin/node /usr/local/bin/node

# Python chatbot
WORKDIR /srv/chatbot
COPY chatbot/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY chatbot/app ./app

# Node API
WORKDIR /srv/server
COPY --from=server-deps /srv/server/node_modules ./node_modules
COPY server/package.json ./
COPY server/src ./src
COPY server/scripts ./scripts

# Client build, nginx template, process manager
COPY --from=client-build /app/dist /usr/share/nginx/html
COPY deploy/nginx.conf.template /etc/nginx/sure.conf.template
COPY deploy/supervisord.conf /etc/supervisor/conf.d/sure.conf
COPY deploy/entrypoint.sh /usr/local/bin/sure-entrypoint
RUN chmod +x /usr/local/bin/sure-entrypoint

# The host usually sets PORT (Render uses 10000); 8080 is the local default.
ENV PORT=8080
EXPOSE 8080
CMD ["/usr/local/bin/sure-entrypoint"]
