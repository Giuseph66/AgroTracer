import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import { ValidationPipe, VersioningType } from '@nestjs/common';
import fastifyStatic from '@fastify/static';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

import { AppModule } from './app.module';
import { assertProductionSecret } from './auth/secret';
import { allowedOrigins } from './auth/origins';

async function bootstrap() {
  assertProductionSecret();
  const proxies = Number(process.env.TRUST_PROXY_HOPS ?? 0) || 0;
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule,
    // Atrás do túnel, o IP de quem chama vem no cabeçalho; conta-se quantos
    // proxies são nossos, porque o resto do cabeçalho o cliente inventa.
    new FastifyAdapter({ trustProxy: (_address, hop) => hop < proxies }),
  );

  // Validação forte de payloads (Doc 9 §2): campos desconhecidos rejeitam.
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  // Arquivo sobe como bytes crus, sem multipart: o limite é o da tabela (8 MB).
  app.useBodyParser('application/octet-stream', { bodyLimit: 8 * 1024 * 1024 });

  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
  // Métodos declarados explicitamente: o preflight do navegador recusava PUT
  // com a configuração padrão, e a edição de contorno de piquete falhava sem
  // chegar ao servidor.
  // Publicada, só os sites listados em CORS_ORIGINS chamam a API pelo navegador.
  // O aplicativo não passa por CORS, e o site servido aqui é da mesma origem.
  app.enableCors({
    origin: allowedOrigins(),
    maxAge: 86400,
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['content-type', 'authorization', 'idempotency-key', 'x-property-id', 'x-support-session'],
  });

  // Painel apenas de desenvolvimento: os dados continuam protegidos pelas
  // rotas autenticadas da API; a página não contém segredos.
  await app.register(fastifyStatic, {
    root: resolve(__dirname, '..', '..', 'blockchain', 'dashboard'),
    prefix: '/blockchain/',
  });

  await serveSite(app);

  // 4009 é a porta de desenvolvimento combinada do projeto: o mesmo número
  // está no default do app (`app/lib/core/services.dart`) e em
  // `config/dev.json`. Mudar aqui sem mudar lá faz o app procurar a API no
  // lugar errado — foi o que aconteceu quando havia três valores diferentes
  // espalhados. Sobrescreva com a variável PORT quando precisar de outra.
  const port = Number(process.env.PORT ?? 4009);
  await app.listen(port, '0.0.0.0');
  // eslint-disable-next-line no-console
  console.log(`TraceAgro API on :${port} (v1)`);
}

/**
 * Entrega o site (`web/dist`) no mesmo endereço da API: um servidor só para
 * publicar e nada de CORS. Sem build do site, a API sobe normalmente.
 */
async function serveSite(app: NestFastifyApplication) {
  const root = process.env.WEB_DIST ?? resolve(__dirname, '..', '..', 'web', 'dist');
  if (!existsSync(resolve(root, 'index.html'))) return;
  await app.register(fastifyStatic, {
    root,
    prefix: '/',
    wildcard: false,
    decorateReply: false,
    setHeaders: (reply, path) => {
      // Os arquivos de assets/ têm hash no nome; o index precisa ser sempre novo.
      reply.header('cache-control', path.includes('/assets/')
        ? 'public, max-age=31536000, immutable'
        : 'no-cache');
    },
  });
  // Rota do navegador (/rebanho/…) recarregada: devolve o index do site.
  app.getHttpAdapter().getInstance().get('/*', (request, reply) => {
    if (request.url.startsWith('/v1/')) {
      return reply.code(404).send({ statusCode: 404, message: 'rota não encontrada' });
    }
    // Build novo do site com a API no ar: o arquivo existe mas não foi
    // registrado na subida. Devolver o index no lugar dele dava tela branca.
    const path = request.url.split('?')[0];
    if (path.startsWith('/assets/')) return reply.sendFile(path, root);
    return reply.header('cache-control', 'no-cache').sendFile('index.html', root);
  });
}

bootstrap();
