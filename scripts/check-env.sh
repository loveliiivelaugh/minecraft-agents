#!/bin/zsh

set -u

JAVA_BIN="/opt/homebrew/opt/openjdk@21/bin/java"

echo "Workspace: $(pwd)"

if command -v node >/dev/null 2>&1; then
  echo "Node: $(node --version)"
else
  echo "Node: missing"
fi

if command -v npm >/dev/null 2>&1; then
  echo "npm: $(npm --version)"
else
  echo "npm: missing"
fi

if [ -x "$JAVA_BIN" ]; then
  "$JAVA_BIN" -version 2>&1 | head -n 1
elif command -v java >/dev/null 2>&1; then
  java -version 2>&1 | head -n 1
else
  echo "Java: missing"
fi

if [ -f "server/paperclip.jar" ]; then
  echo "Paper jar: present"
else
  echo "Paper jar: missing at server/paperclip.jar"
fi

if [ -f "agents/package.json" ]; then
  echo "Agent package: present"
else
  echo "Agent package: missing"
fi
