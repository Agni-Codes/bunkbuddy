FROM node:24-slim AS build
WORKDIR /workspace
RUN npm install --global pnpm@11.25.0
COPY . .
RUN HUSKY=0 pnpm install --frozen-lockfile
RUN pnpm --filter @bunkbuddy/academic-api deploy --prod --legacy /runtime

FROM node:24-slim
WORKDIR /app
COPY --from=build /runtime .
ENV NODE_ENV=production
USER node
CMD ["./node_modules/.bin/tsx","src/server.ts"]
