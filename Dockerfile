# Debian (not Alpine) because `argon2` is a native addon and `@prisma/client`
# wants glibc + openssl — both build without extra work here.
#
# Targets: `dev` (used by docker-compose.yml, runs nest --watch) and `prod`
# (used by .github/workflows/docker-publish.yml, runs the compiled dist).
FROM node:22.23.2-bookworm-slim AS base

RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Puts `prisma`, `tsx` and friends on PATH. Needed by `prisma db seed`, which
# spawns the bare command `tsx prisma/seed.ts` from prisma.config.ts and would
# otherwise fail with `spawn tsx ENOENT`. Also means `docker compose exec api
# prisma ...` works in an interactive shell.
ENV PATH="/app/node_modules/.bin:${PATH}"


# ---- deps: node_modules + a generated Prisma client, shared by every stage --
FROM base AS deps

# python3/make/g++ only exist in this stage — argon2 needs them to compile, and
# leaving them out of `prod` keeps the published image smaller.
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*

# Deps in their own layer so editing `src/` doesn't reinstall them.
# `npm install`, not `npm ci`: package-lock.json is currently out of sync with
# package.json (typescript ^6 vs a pinned 5.9.3), which `npm ci` refuses.
# Switch this back to `npm ci` once the lockfile is regenerated.
COPY package.json package-lock.json ./
RUN npm install --no-audit --no-fund

COPY prisma ./prisma
COPY prisma.config.ts ./
# prisma.config.ts resolves DATABASE_URL eagerly, so generate needs *a* value
# at build time; the real one is injected at run time.
RUN DATABASE_URL=postgresql://placeholder:placeholder@localhost:5432/placeholder \
    npx prisma generate


# ---- dev: source is bind-mounted over this by compose, nest recompiles it ---
FROM deps AS dev

COPY . .

EXPOSE 3000
CMD ["npm", "run", "start:dev"]


# ---- build: compile to dist/, then drop devDependencies ---------------------
FROM deps AS build

COPY . .
RUN npm run build

# Leaves the generated client in place (prune only removes extraneous packages)
# and keeps the `prisma` CLI, which is a prod dependency — so `prisma migrate
# deploy` still runs from the published image.
RUN npm prune --omit=dev


# ---- prod: the published image ---------------------------------------------
FROM base AS prod

ENV NODE_ENV=production

COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json prisma.config.ts ./
COPY prisma ./prisma

USER node
EXPOSE 3000
CMD ["node", "dist/main.js"]
