# Manual Installs

This repo mixes Node, Bun, Java, a local Paper server, and a normal Minecraft
Java client, so a few pieces are intentionally installed outside the repo.

## Required Tools

### Java

The current server workflow targets Java 21.

Recommended on macOS:

```bash
brew install openjdk@21
```

The workspace currently detects and uses:

- `/opt/homebrew/opt/openjdk@21/bin/java`

If Homebrew prints shell setup instructions after install, apply them exactly.

### Node.js

`minecraft-cli/` declares `node >=20`.

This workspace is currently running successfully with:

- Node `v25.7.0`
- npm `11.10.1`

### Bun

`autonomy/` and `app/backend/` use Bun.

This workspace is currently running with:

- Bun `1.3.9`

Install from:

- [bun.sh](https://bun.sh)

## Minecraft Client

You need:

- Minecraft Java Edition
- a valid account if you want a normal launcher flow
- a local client version that matches the Paper server target

Current repo target:

- Minecraft Java / Paper `1.21.11`

That version is the safest choice because the existing local server runtime in
`server/run/` is already on `1.21.11`.

## Prism Launcher

Prism Launcher is recommended so you can keep a clean dedicated instance for
this repo instead of mixing experiments into your main Minecraft install.

Download from:

- [Prism Launcher](https://prismlauncher.org/download/)

Recommended instance setup:

1. Create a fresh Minecraft Java instance.
2. Set the game version to `1.21.11`.
3. Keep this instance local/dev-only.

## Fabric

Fabric is optional right now, but it is the expected path for later local
player-recorder or telemetry-mod work.

If you want a modded client instance:

1. Open Prism Launcher instance settings.
2. Install Fabric for the same Minecraft version as the server.
3. Keep mod experimentation isolated to this repo-specific instance.

## Paper

The repo expects the server jar at:

- `server/paperclip.jar`

Recommended flow:

1. Download the Paper jar for Minecraft `1.21.11`.
2. Rename it to `paperclip.jar`.
3. Place it in `server/` at the repo root.

This jar is intentionally ignored so it does not get pushed to a public repo.
