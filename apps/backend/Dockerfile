# apps/backend/Dockerfile
FROM oven/bun:latest

LABEL org.opencontainers.image.source="https://github.com/takumi-mr/UniversalGameEngine"

WORKDIR /app

# Copy root files for dependency resolution
COPY package.json bun.lock tsconfig.base.json ./
# bun install が当てる依存のパッチ（package.json の patchedDependencies）
COPY patches patches
COPY packages/sdk packages/sdk
COPY packages/extension-host packages/extension-host
COPY packages/extension-sandbox packages/extension-sandbox
COPY packages/extension-builder/package.json packages/extension-builder/package.json
# ゲーム（拡張機能）。インストール済みの一覧は packages/extension-host/installed.ts
COPY extensions extensions
COPY packages/shared packages/shared
COPY apps/backend apps/backend
# ルート package.json が参照する他ワークスペースは package.json だけ置く（bun install の解決に必要）
COPY apps/frontend/package.json apps/frontend/package.json
COPY apps/rl-server/package.json apps/rl-server/package.json

# Install dependencies
RUN bun install --ignore-scripts

# Expose ports
# 3000: Express/Socket.io
# 50051: gRPC
EXPOSE 3000 50051

# Environment variables (can be overridden by compose)
ENV PORT=3000
ENV GRPC_PORT=50051
ENV NODE_ENV=production
# ビルド済みの拡張機能（uge-ext build の出力）の置き場所。ボリュームをここにマウントする
ENV EXTENSIONS_DIR=/app/installed-extensions

# Run the server
CMD ["bun", "run", "apps/backend/server.ts"]
