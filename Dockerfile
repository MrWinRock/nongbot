# syntax=docker/dockerfile:1

# Pin to the Bun version you use locally for consistency
FROM oven/bun:1.2.21-debian AS base

ENV NODE_ENV=production
WORKDIR /app

# System deps: ffmpeg + yt-dlp from Debian repos (avoids PEP 668 pip restriction)
RUN apt-get update \
    && apt-get install -y --no-install-recommends \
    ffmpeg \
    yt-dlp \
    ca-certificates \
    python3 \
    build-essential \
    && rm -rf /var/lib/apt/lists/*

# Copy lockfiles & manifests first to leverage Docker layer caching
COPY bun.lock package.json tsconfig.json env.d.ts ./

# Install node modules
RUN bun install --frozen-lockfile

# Copy the rest of the app
COPY src ./src
COPY scripts ./scripts
COPY README.md ./

# Default command – relies on DISCORD_TOKEN env, provided at run-time
CMD ["bun", "run", "src/index.ts"]
