import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ServerResponse } from 'node:http';
import { Client } from 'pg';

import { AuthService } from '../auth/auth.service';
import { AuthPrincipal } from '../auth/auth.types';
import { dbConfig } from '../database/database.module';
import { canKnow, Change } from './live.rules';

/** Batida para o canal não parecer morto no meio do caminho. */
const HEARTBEAT_MS = 20_000;
/** Prazo de sessão, vínculo com data de fim: coisas que mudam sem gravação. */
const RECHECK_MS = Number(process.env.LIVE_RECHECK_MS ?? 30_000);
/** Quem não lê o que recebe perde o canal e volta quando puder. */
const MAX_BUFFER = 64 * 1024;
const MAX_PER_PERSON = 12;

type Listener = {
  user: AuthPrincipal;
  /** Confere a sessão de novo; falha quando a pessoa perdeu o acesso ou saiu. */
  check: () => Promise<AuthPrincipal>;
  out: ServerResponse;
  /** Conferir e entregar andam em fila: nada sai no meio de uma conferência. */
  queue: Promise<void>;
};

/**
 * Canal servidor→site (Doc 18, DECISÃO tempo real). Cada processo escuta o
 * Postgres e entrega aos seus, então vários processos da API funcionam.
 */
@Injectable()
export class LiveService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(LiveService.name);
  private readonly listeners = new Set<Listener>();
  private db: Client | null = null;
  private listening = false;
  private stopped = false;
  private timers: NodeJS.Timeout[] = [];

  constructor(@Inject(AuthService) private readonly auth: AuthService) {}

  onModuleInit() {
    void this.listen();
    this.timers = [
      setInterval(() => this.listeners.forEach((one) => this.write(one, ':\n\n')), HEARTBEAT_MS),
      setInterval(() => this.listeners.forEach((one) => this.recheck(one)), RECHECK_MS),
    ];
  }

  async onModuleDestroy() {
    this.stopped = true;
    this.timers.forEach(clearInterval);
    this.listeners.forEach((one) => this.drop(one));
    await this.db?.end().catch(() => {});
  }

  /** Mesma conferência do guarda de rotas, repetida enquanto o canal estiver aberto. */
  checker(token: string, supportId?: string) {
    return async () => {
      const user = await this.auth.verifyToken(token);
      return supportId ? this.auth.withSupport(user, supportId) : user;
    };
  }

  add(user: AuthPrincipal, check: Listener['check'], out: ServerResponse) {
    const listener: Listener = { user, check, out, queue: Promise.resolve() };
    const mine = [...this.listeners].filter((one) => one.user.actorId === user.actorId);
    if (mine.length >= MAX_PER_PERSON) this.drop(mine[0]!);
    this.listeners.add(listener);
    out.on('close', () => this.listeners.delete(listener));
    // Só diz "pronto" se o banco está sendo escutado: senão o site segue consultando.
    if (this.listening) this.write(listener, 'event: ready\ndata: {}\n\n');
    else this.drop(listener);
  }

  private async listen(wait = 500) {
    if (this.stopped) return;
    const db = new Client(dbConfig());
    let lost = false;
    const retry = () => {
      if (lost || this.stopped) return;
      lost = true;
      this.listening = false;
      // O que passou enquanto não escutava se perdeu: o site reconecta e busca tudo.
      this.listeners.forEach((one) => this.drop(one));
      void db.end().catch(() => {});
      setTimeout(() => void this.listen(Math.min(wait * 2, 30_000)), wait).unref();
    };
    db.on('error', (error) => { this.log.warn(`escuta do banco caiu: ${error.message}`); retry(); });
    db.on('end', retry);
    db.on('notification', ({ payload }) => this.deliver(payload));
    try {
      await db.connect();
      await db.query('LISTEN soberano_live');
      this.db = db;
      this.listening = true;
      wait = 500;
    } catch (error) {
      this.log.warn(`não consegui escutar o banco: ${(error as Error).message}`);
      retry();
    }
  }

  private deliver(payload: string | undefined) {
    let change: Change;
    try {
      change = JSON.parse(payload ?? '') as Change;
    } catch {
      return;
    }
    for (const one of this.listeners) {
      if (change.t === 'acesso') {
        const touched = change.u ? change.u.includes(one.user.actorId) : change.o === one.user.organizationId;
        if (touched) this.recheck(one);
        continue;
      }
      // Confere a sessão de novo antes de avisar: o aviso já sai com o plano novo.
      if (change.t === 'plano' && change.o === one.user.organizationId) this.recheck(one);
      one.queue = one.queue.then(() => {
        if (canKnow(one.user, change)) {
          this.write(one, `data: ${JSON.stringify({ t: change.t, i: change.i })}\n\n`);
        }
      }).catch(() => this.drop(one));
    }
  }

  private recheck(one: Listener) {
    one.queue = one.queue.then(async () => {
      const user = await one.check();
      if (user.organizationId !== one.user.organizationId) throw new Error('mudou de conta');
      one.user = user;
    }).catch(() => this.drop(one));
  }

  private write(one: Listener, text: string) {
    if (!this.listeners.has(one)) return;
    one.out.write(text);
    if (one.out.writableLength > MAX_BUFFER) this.drop(one);
  }

  private drop(one: Listener) {
    this.listeners.delete(one);
    one.out.end();
  }
}
