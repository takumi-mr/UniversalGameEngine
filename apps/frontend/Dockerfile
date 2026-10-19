# apps/frontend/Dockerfile (multi-stage)
# Build Stage
FROM oven/bun:latest AS build

WORKDIR /app

# Copy root files for dependency resolution
COPY package.json bun.lock tsconfig.base.json ./
# bun install が当てる依存のパッチ（package.json の patchedDependencies）
COPY patches patches
COPY packages/sdk packages/sdk
COPY packages/extension-host packages/extension-host
# 拡張機能のサンドボックス（ページの中でルールを動かす。ビルドの時点でゲスト側のコードを bun build でまとめる）
COPY packages/extension-sandbox packages/extension-sandbox
COPY packages/extension-builder/package.json packages/extension-builder/package.json
# ゲーム（拡張機能）。インストール済みの一覧は packages/extension-host/installed.ts
COPY extensions extensions
COPY packages/shared packages/shared
COPY apps/frontend apps/frontend
# ルート package.json が参照する他ワークスペースは package.json だけ置く（bun install の解決に必要）
COPY apps/backend/package.json apps/backend/package.json
COPY apps/rl-server/package.json apps/rl-server/package.json

# Install dependencies
RUN bun install --ignore-scripts

# WORKDIR to frontend and build
WORKDIR /app/apps/frontend

# Environment variables for build process (VITE_*)
# Update internal API endpoint if necessary
ENV VITE_API_BASE_URL=http://localhost:3000

RUN bun x vite build

# --- Production Stage ---
FROM nginx:alpine

# Copy built files from build stage
COPY --from=build /app/apps/frontend/dist /usr/share/nginx/html
# /assets/ の CORS（拡張機能の盤面の iframe が読むスクリプト）
COPY apps/frontend/nginx.conf /etc/nginx/conf.d/default.conf

# EXPOSE port 80 (standard Nginx port)
EXPOSE 80

CMD ["nginx", "-g", "daemon off;"]
