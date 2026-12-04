FROM node:22-alpine AS base
RUN corepack enable
WORKDIR /app

FROM base AS deps
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile

FROM base AS builder
# NEXT_PUBLIC_* dibekukan saat build, bukan dibaca saat runtime. Tanpa ARG ini
# nilai di Environment Dokploy tidak berpengaruh apa pun pada bundle.
# page.tsx bertanda "use client", jadi ORG_ID juga termasuk build-time.
ARG NEXT_PUBLIC_API_BASE
ARG NEXT_PUBLIC_SATUSEHAT_ORG_ID
ENV NEXT_PUBLIC_API_BASE=$NEXT_PUBLIC_API_BASE
ENV NEXT_PUBLIC_SATUSEHAT_ORG_ID=$NEXT_PUBLIC_SATUSEHAT_ORG_ID
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN pnpm build

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000
ENV HOSTNAME=0.0.0.0
COPY --from=builder /app/public ./public
COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static
USER node
EXPOSE 3000
CMD ["node", "server.js"]
