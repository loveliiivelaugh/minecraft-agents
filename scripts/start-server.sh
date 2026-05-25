#!/bin/zsh

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
SERVER_DIR="$ROOT_DIR/server"
RUN_DIR="$SERVER_DIR/run"
JAR_PATH="$SERVER_DIR/paperclip.jar"
JAVA_BIN="${JAVA_BIN:-/opt/homebrew/opt/openjdk@21/bin/java}"

if ! command -v java >/dev/null 2>&1 && [ ! -x "$JAVA_BIN" ]; then
  echo "Java is not installed. Install Java 21 first."
  exit 1
fi

if [ ! -f "$JAR_PATH" ]; then
  echo "Missing Paper jar at $JAR_PATH"
  exit 1
fi

mkdir -p "$RUN_DIR"

if [ ! -f "$RUN_DIR/eula.txt" ]; then
  cat <<'EOF' > "$RUN_DIR/eula.txt"
eula=true
EOF
fi

if [ ! -f "$RUN_DIR/server.properties" ]; then
  cat <<'EOF' > "$RUN_DIR/server.properties"
motd=Local Codex Minecraft Lab
server-port=25565
server-ip=127.0.0.1
online-mode=false
white-list=false
spawn-protection=0
difficulty=easy
gamemode=survival
allow-flight=true
view-distance=8
simulation-distance=6
max-players=8
enable-command-block=true
EOF
fi

cd "$RUN_DIR"
exec "${JAVA_BIN:-java}" -Xms1G -Xmx2G -jar "$JAR_PATH" --nogui
