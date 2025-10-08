# nongbot

## Run with Docker (recommended on Windows)

The container has everything the bot needs (ffmpeg + yt-dlp), so you don’t need to install native binaries locally.

### 1) Create an env file

Create `.env.docker` in the project root (a template exists). At minimum set your Discord bot token:

```dotenv
DISCORD_TOKEN= // discord bot token
# optional
TZ=UTC
```

### 2) Start with docker-compose

PowerShell:

```powershell
docker compose up -d --build
```

- Tail logs to see startup and interactions:

```powershell
docker compose logs -f
```

- Stop the bot:

```powershell
docker compose down
```

### 3) Register slash commands (once or when they change)

```powershell
docker compose run --rm nongbot bun run scripts/register.ts
```

### Alternative: plain docker run

```powershell
# Build the image
docker build -t nongbot:local .

# Run using the env file
docker run -d --name nongbot --env-file .env.docker nongbot:local

# Follow logs
docker logs -f nongbot

# Stop & remove
docker stop nongbot; docker rm nongbot
```

## Notes

- Base image: `oven/bun:1.2.21-debian`.
- System deps installed via apt: `ffmpeg`, `yt-dlp`, `ca-certificates`, plus build tools used during install. `yt-dlp` and `ffmpeg` are on PATH inside the container.
- Default command inside the container is `bun run src/index.ts`.
- No host ports are required.
- If you see a compose warning about the `version` field being obsolete, it’s harmless and can be ignored or removed.

This project was created using `bun init` with Bun v1.2.21. [Bun](https://bun.com) is a fast all‑in‑one JavaScript runtime.
