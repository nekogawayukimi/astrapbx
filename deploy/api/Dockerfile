# Console AstraPBX : API Express + interface React compilée (contexte de construction = racine du dépôt)
FROM node:22-trixie-slim AS build
RUN corepack enable
WORKDIR /src
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json tsconfig.base.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
COPY packages/asterisk-gen/package.json packages/asterisk-gen/
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm --filter @astrapbx/api exec prisma generate \
    && pnpm --filter @astrapbx/web build \
    && pnpm --filter @astrapbx/api build \
    && pnpm --filter @astrapbx/api deploy --legacy --prod /out \
    && cp -r apps/api/dist apps/api/prisma /out/ && cp -r apps/web/dist /out/web \
    && cd /out && ./node_modules/.bin/prisma generate --schema prisma/schema.prisma

FROM node:22-trixie-slim
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends ffmpeg postgresql-client tini ca-certificates espeak-ng \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build /out/ /app/
ENV NODE_ENV=production PORT=3000 WEB_DIST=/app/web DATA_DIR=/data \
    ASTERISK_CONF_DIR=/etc/asterisk SPOOL_DIR=/var/spool/asterisk SOUNDS_DIR=/var/lib/asterisk/sounds/astrapbx MOH_DIR=/var/lib/asterisk/moh/astrapbx \
    INSTALL_DIR=/opt/astrapbx TTS_COMMAND="espeak-ng -v fr -s 150 -w {out} {text}"
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s CMD node -e "fetch('http://127.0.0.1:3000/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["sh", "-c", "./node_modules/.bin/prisma migrate deploy --schema prisma/schema.prisma && node dist/server.js"]
