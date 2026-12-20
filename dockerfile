FROM node:22 AS builder
WORKDIR /usr/app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN npm install -g pnpm@12 && pnpm i --frozen-lockfile
COPY . .
RUN pnpm run typecheck && pnpm run test && pnpm run build && pnpm run build-fe

FROM node:22-alpine
WORKDIR /usr/app
ENV NODE_ENV=production
COPY --from=builder --chown=node:node /usr/app/dist ./dist
COPY --from=builder --chown=node:node /usr/app/package.json ./
USER node
EXPOSE 3000

CMD [ "node", "./dist/app.js" ]
