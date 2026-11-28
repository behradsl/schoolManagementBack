FROM node:22-bookworm-slim

COPY openssl-libs/libssl.so.3 openssl-libs/libcrypto.so.3 /usr/lib/x86_64-linux-gnu/
RUN ldconfig

WORKDIR /app

COPY prisma-engines /opt/prisma-engines
RUN chmod 755 /opt/prisma-engines/libquery_engine.so.node /opt/prisma-engines/schema-engine

ENV PRISMA_QUERY_ENGINE_LIBRARY=/opt/prisma-engines/libquery_engine.so.node \
    PRISMA_SCHEMA_ENGINE_BINARY=/opt/prisma-engines/schema-engine \
    PRISMA_ENGINES_CHECKSUM_IGNORE_MISSING=1 \
    NPM_CONFIG_REGISTRY=https://mirror.abrha.net/repository/npm/ \
    NEXT_TELEMETRY_DISABLED=1

RUN npm install -g pnpm@9.15.9

COPY package.json pnpm-lock.yaml ./
COPY prisma ./prisma

RUN pnpm install --frozen-lockfile --ignore-scripts \
    && pnpm exec prisma generate

COPY . .

RUN pnpm run build

COPY docker-entrypoint.sh /docker-entrypoint.sh
RUN sed -i 's/\r$//' /docker-entrypoint.sh && chmod 755 /docker-entrypoint.sh

EXPOSE 3000

CMD ["/docker-entrypoint.sh"]
