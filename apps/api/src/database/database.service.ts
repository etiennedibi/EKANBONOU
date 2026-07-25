import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Pool, PoolClient, QueryResultRow } from 'pg';
import { chargerConfig } from '../config';

/**
 * Accès Postgres.
 *
 * L'API se connecte avec le rôle `postgres`, qui contourne la RLS : c'est elle
 * qui porte l'autorisation métier (cf. ADR-006, la RLS est un filet de
 * sécurité pour les accès directs, pas le mécanisme principal).
 *
 * Le pooler Supabase est en mode transaction : les requêtes préparées côté
 * serveur sont désactivées.
 */
@Injectable()
export class DatabaseService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DatabaseService.name);
  private pool!: Pool;

  async onModuleInit(): Promise<void> {
    const config = chargerConfig();
    this.pool = new Pool({
      connectionString: config.databaseUrl,
      ssl: { rejectUnauthorized: false },
      max: 8, // 8 par instance : rester loin du plafond de connexions Supabase
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
    });

    // Le pooler Supabase (mode transaction) ferme les connexions inactives. Sans
    // cet écouteur, pg émet un événement « error » sur le client au repos que
    // Node traite comme une erreur non gérée — et tue le processus. C'est le
    // piège classique du pool pg : l'écouteur laisse pg retirer le client fautif
    // et poursuivre sans interruption de service.
    this.pool.on('error', (e) => {
      this.logger.warn(`Connexion inactive fermée par le pooler : ${e.message}. Poursuite normale.`);
    });

    const { rows } = await this.pool.query<{ denomination: string }>(
      'select denomination from societe limit 1',
    );
    this.logger.log(`Base connectée — ${rows[0]?.denomination ?? 'société non initialisée'}`);
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool?.end();
  }

  async query<T extends QueryResultRow = QueryResultRow>(
    sql: string,
    params: unknown[] = [],
  ): Promise<T[]> {
    const { rows } = await this.pool.query<T>(sql, params);
    return rows;
  }

  async queryUn<T extends QueryResultRow = QueryResultRow>(
    sql: string,
    params: unknown[] = [],
  ): Promise<T | null> {
    const rows = await this.query<T>(sql, params);
    return rows[0] ?? null;
  }

  /**
   * Exécute un bloc dans une transaction. Indispensable pour toute écriture du
   * registre : l'écriture d'audit doit réussir ou échouer avec l'effet métier.
   */
  async transaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('begin');
      const r = await fn(client);
      await client.query('commit');
      return r;
    } catch (e) {
      await client.query('rollback');
      throw e;
    } finally {
      client.release();
    }
  }
}
