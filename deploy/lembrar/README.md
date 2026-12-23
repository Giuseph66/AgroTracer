# Lembrar: como rodar o projeto

Todos os comandos partem da pasta do projeto.
Usuários e senhas ficam em `ACESSOS.md`, nesta pasta. Ele existe só neste
computador e não vai para o GitHub.

## Tudo de uma vez

```bash
./deploy/lembrar/rodar.sh
```

Abra http://localhost:4009. Os logs ficam na tela; `Ctrl+C` para.

Se o código não mudou, isto é mais rápido:

```bash
./deploy/lembrar/rodar.sh rapido
```

## Separado, um terminal para cada

**1. Banco**

```bash
docker compose -f compose.dev.yml up -d
```

Logs do banco:

```bash
docker compose -f compose.dev.yml logs -f
```

**2. API** (porta 4009)

```bash
cd api
npm run build
npm start
```

**3. Site** (porta 5173, atualiza sozinho quando o código muda)

```bash
cd web
npm run dev
```

Abra http://localhost:5173. Precisa do banco e da API ligados.

Para a API entregar o site em http://localhost:4009, monte o site antes de
ligar a API:

```bash
cd web
npm run build
```

## Aplicativo do celular, no navegador

Precisa do banco e da API ligados.

```bash
cd app
flutter run -d chrome --web-port 8347 --no-web-resources-cdn
```

## Depois de baixar código novo

```bash
git pull
(cd api && npm install)
(cd web && npm install)
```

Copie o banco antes de atualizá-lo:

```bash
docker exec traceagro-postgres pg_dump -U traceagro -Fc traceagro > ../copia-$(date +%Y%m%d-%H%M).dump
(cd api && npm run migrate)
```

## Parar

A API e o site param com `Ctrl+C`. O banco:

```bash
docker compose -f compose.dev.yml stop
```

> Nunca use `down -v`: o `-v` apaga todos os dados do banco.

## Quando der errado

| O que aparece | O que fazer |
|---|---|
| Porta 4009 em uso | Já está rodando. Para desligar: `fuser -k 4009/tcp` |
| API não conecta no banco | Ligue o banco e espere alguns segundos. Ele usa a porta 5433 |
| Site antigo depois de mudar o código | `cd web && npm run build` e recarregue a página |
| `relation ... does not exist` | Falta atualizar o banco: `cd api && npm run migrate` |

Para publicar num servidor, veja [`../README.md`](../README.md).
