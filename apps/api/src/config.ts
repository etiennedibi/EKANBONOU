import { z } from 'zod';

/**
 * Configuration validée au démarrage. Un démarrage avec une configuration
 * incomplète échoue immédiatement plutôt qu'au premier appel.
 */
const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_PORT: z.coerce.number().int().positive().default(3001),

  SUPABASE_PROJECT_REF: z.string().min(10),
  SUPABASE_DB_PASSWORD: z.string().min(1),
  SUPABASE_REGION: z.string().default('eu-west-1'),
  DATABASE_URL: z.string().optional(),

  JWT_SECRET: z.string().min(32, 'JWT_SECRET doit faire au moins 32 caractères'),
  JWT_EXPIRES_IN: z.string().default('15m'),
  REFRESH_TOKEN_EXPIRES_IN_DAYS: z.coerce.number().int().positive().default(30),

  APP_INDICATIF_TEL: z.string().default('+225'),
  APP_TIMEZONE: z.string().default('Africa/Abidjan'),

  /** Origines autorisées par CORS, séparées par des virgules. */
  CORS_ORIGINS: z.string().optional(),

  /**
   * Base de l'URL encodée dans le QR de la carte d'actionnaire.
   * Le QR pointe vers {base}/a/{matricule}. À remplacer par le vrai domaine.
   */
  CARTE_URL_BASE: z.string().default('https://ekanbonou.ci'),
});

export type Config = z.infer<typeof schema> & { databaseUrl: string };

export function chargerConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const r = schema.safeParse(env);
  if (!r.success) {
    const details = r.error.issues.map((i) => `  - ${i.path.join('.')} : ${i.message}`).join('\n');
    throw new Error(`Configuration invalide :\n${details}`);
  }
  const c = r.data;

  const databaseUrl =
    c.DATABASE_URL ??
    `postgresql://postgres.${c.SUPABASE_PROJECT_REF}:` +
      `${encodeURIComponent(c.SUPABASE_DB_PASSWORD)}@` +
      `aws-0-${c.SUPABASE_REGION}.pooler.supabase.com:5432/postgres`;

  return { ...c, databaseUrl };
}
