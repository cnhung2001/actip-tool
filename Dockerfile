# Giao diện
FROM node:26-bookworm-slim AS web
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY web ./web
RUN npm run build && npm prune --omit=dev

# Ứng dụng: Python cho phần so sánh, Node cho máy chủ và phần tra cứu
FROM python:3.12-slim-bookworm
RUN apt-get update && apt-get install -y --no-install-recommends libgl1 libglib2.0-0 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY python/requirements.txt python/
RUN pip install --no-cache-dir -r python/requirements.txt
# Node cần libatomic1, bản Python rút gọn không có sẵn.
RUN apt-get update && apt-get install -y --no-install-recommends libatomic1 && rm -rf /var/lib/apt/lists/*
COPY --from=web /usr/local/bin/node /usr/local/bin/node
COPY --from=web /app/node_modules ./node_modules
COPY --from=web /app/web/dist ./web/dist
COPY package.json ./
COPY server ./server
COPY python/*.py ./python/
RUN chmod -R a+rX server python web package.json && useradd --create-home app && mkdir data && chown app data
USER app
ENV HOST=0.0.0.0 PORT=3300 DATA_DIR=/app/data PYTHON=python3
EXPOSE 3300
CMD ["node", "server/index.mjs"]
