#!/usr/bin/env bash
# Sobe banco, site e API neste computador e deixa os logs da API na tela.
# Ctrl+C para a API; o banco continua ligado.
#
#   deploy/lembrar/rodar.sh          monta tudo e roda
#   deploy/lembrar/rodar.sh rapido   só roda, sem montar de novo
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."

modo=${1:-tudo}
case $modo in tudo | rapido) ;; *) echo "Use: rodar.sh [rapido]"; exit 1 ;; esac

if (exec 3<>/dev/tcp/127.0.0.1/4009) 2>/dev/null; then
  echo "A porta 4009 já está em uso: o projeto parece já estar rodando."
  echo "Abra http://localhost:4009 ou desligue com:  fuser -k 4009/tcp"
  exit 1
fi

echo "== Banco"
docker compose -f compose.dev.yml up -d --wait

[ -f api/.env ] || cp api/.env.example api/.env
[ -d api/node_modules ] || (cd api && npm install)
[ -d web/node_modules ] || (cd web && npm install)

if [ "$modo" = tudo ]; then
  echo "== Site"
  (cd web && npm run build)
  echo "== API"
  (cd api && npm run build)
fi

echo "== Rodando em http://localhost:4009  (Ctrl+C para parar)"
cd api
exec npm start
