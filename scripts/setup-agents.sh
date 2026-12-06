#!/usr/bin/env bash
# ==============================================================================
# setup-agents.sh — Sincroniza .agents/ -> .claude/ e links raiz (Linux / macOS / WSL)
# ==============================================================================
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"

echo "==> Configurando ambiente Dual-Provider (Antigravity + Claude Code) em: $REPO_ROOT"

# Remove eventuais symlinks antigos de pasta para manter espelho fisico compativel com o CI
for d in .claude/rules .claude/skills .claude/agents; do
  if [ -L "$d" ]; then
    rm -f "$d"
  fi
done

ln -snf AGENTS.md CLAUDE.md
ln -snf AGENTS.md GEMINI.md
echo "  [OK] Symlinks raiz: CLAUDE.md -> AGENTS.md, GEMINI.md -> AGENTS.md"

if command -v node >/dev/null 2>&1; then
  node scripts/governance/sync-agent-skills.cjs "$@"
else
  echo "  [INFO] Node.js nao encontrado; sincronizando rules/skills via cp e transpilando agents via awk..."
  mkdir -p .claude/rules .claude/skills .claude/agents
  rm -rf .claude/rules/* .claude/skills/* .claude/agents/*
  cp -R .agents/rules/. .claude/rules/
  cp -R .agents/skills/. .claude/skills/
  for src in .agents/agents/*.md; do
    [ -f "$src" ] || continue
    dst=".claude/agents/$(basename "$src")"
    awk '
      BEGIN { fm=0; in_desc=0; has_cmd=0; name=""; model="inherit"; desc_n=0 }
      NR==1 && $0=="---" { fm=1; next }
      fm==1 && $0=="---" {
        fm=2
        tools = has_cmd ? "Read, Grep, Glob, Bash" : "Read, Grep, Glob"
        print "---"
        print "name: " name
        print "description: >-"
        for (i=1; i<=desc_n; i++) print "  " desc[i]
        print "model: " model
        print "tools: " tools
        print "---"
        next
      }
      fm==1 {
        if ($0 ~ /^[[:space:]]*-[[:space:]]*run_command[[:space:]]*$/) has_cmd=1
        if ($0 ~ /^name:[[:space:]]*/) { sub(/^name:[[:space:]]*/, "", $0); name=$0; in_desc=0; next }
        if ($0 ~ /^model:[[:space:]]*/) {
          sub(/^model:[[:space:]]*/, "", $0); m=tolower($0)
          if (m=="flash" || m=="flash_lite") model="haiku"
          else if (m=="pro") model="opus"
          else model=m
          in_desc=0; next
        }
        if ($0 ~ /^description:[[:space:]]*>-?[[:space:]]*$/) { in_desc=1; next }
        if (in_desc==1) {
          if ($0 ~ /^[A-Za-z0-9_-]+:/) { in_desc=0 }
          else { gsub(/^[[:space:]]+|[[:space:]]+$/, "", $0); if ($0 != "") desc[++desc_n]=$0; next }
        }
      }
      fm==2 { print }
    ' "$src" > "$dst"
  done
  echo "OK: .claude/ sincronizado a partir de .agents/ (modo shell)."
fi
