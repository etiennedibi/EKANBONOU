import Image from 'next/image';

/**
 * Page publique de vérification d'un membre — cible du QR de la carte.
 *
 * Sans authentification. Rendue côté serveur : elle appelle l'API publique,
 * qui ne renvoie que des champs sûrs (identité, matricule, statut, ancienneté).
 * Aucune donnée financière — ni nombre de parts, ni quote-part — ne transite.
 */

export const dynamic = 'force-dynamic';

interface Verif {
  verifie: boolean;
  matricule?: string;
  nom?: string;
  position?: string;
  membreDepuis?: number | null;
  societe?: { denomination: string; forme: string; ville: string };
}

async function verifier(matricule: string): Promise<Verif | null> {
  const base = process.env.API_URL ?? 'http://localhost:3001/v1';
  try {
    const res = await fetch(`${base}/public/actionnaire/${encodeURIComponent(matricule)}`, {
      cache: 'no-store',
    });
    if (!res.ok) return { verifie: false };
    return (await res.json()) as Verif;
  } catch {
    return null;
  }
}

export default async function PageVerification({
  params,
}: {
  params: Promise<{ matricule: string }>;
}) {
  const { matricule } = await params;
  const v = await verifier(matricule);

  const societe = v?.societe?.denomination ?? 'EKANBONOU SA';

  return (
    <main
      style={{
        minHeight: '100dvh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '24px',
        background: 'linear-gradient(160deg,#0a533a 0%,#083a26 55%,#06301f 100%)',
        fontFamily: 'system-ui,-apple-system,"Segoe UI",Roboto,sans-serif',
      }}
    >
      <div
        style={{
          width: '100%',
          maxWidth: '380px',
          background: '#ffffff',
          borderRadius: '20px',
          overflow: 'hidden',
          boxShadow: '0 24px 60px -20px rgba(0,0,0,.55)',
        }}
      >
        {/* Bandeau société */}
        <div style={{ background: '#0a533a', padding: '22px 24px', display: 'flex', alignItems: 'center', gap: '12px' }}>
          <Image src="/logo.jpeg" alt="" width={40} height={40} style={{ borderRadius: '10px' }} />
          <div>
            <p style={{ margin: 0, color: '#fff', fontWeight: 600, fontSize: '16px', fontFamily: 'Georgia,serif' }}>
              {societe}
            </p>
            <p style={{ margin: '2px 0 0', color: '#cfe3d8', fontSize: '11px' }}>
              Vérification d’un actionnaire
            </p>
          </div>
        </div>

        {v && v.verifie ? (
          <div style={{ padding: '28px 24px 24px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', color: '#0d6a4a' }}>
              <span
                style={{
                  width: '28px',
                  height: '28px',
                  borderRadius: '50%',
                  background: '#e6f4ec',
                  display: 'grid',
                  placeItems: 'center',
                  fontSize: '16px',
                }}
                aria-hidden
              >
                ✓
              </span>
              <span style={{ fontWeight: 600, fontSize: '14px' }}>Actionnaire authentifié</span>
            </div>

            <h1
              style={{
                margin: '18px 0 4px',
                fontSize: '24px',
                fontWeight: 600,
                color: '#12211a',
                fontFamily: 'Georgia,serif',
                lineHeight: 1.15,
              }}
            >
              {v.nom}
            </h1>
            <p
              style={{
                margin: 0,
                fontFamily: 'ui-monospace,"Cascadia Code",monospace',
                fontSize: '15px',
                letterSpacing: '.04em',
                color: '#0d6a4a',
                fontWeight: 600,
              }}
            >
              {v.matricule}
            </p>

            <dl style={{ margin: '22px 0 0', display: 'grid', gap: '14px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', borderTop: '1px solid #eef1ee', paddingTop: '14px' }}>
                <dt style={{ color: '#5a6b62', fontSize: '13px' }}>Position</dt>
                <dd style={{ margin: 0, color: '#12211a', fontSize: '14px', fontWeight: 600 }}>{v.position}</dd>
              </div>
              {v.membreDepuis && (
                <div style={{ display: 'flex', justifyContent: 'space-between', borderTop: '1px solid #eef1ee', paddingTop: '14px' }}>
                  <dt style={{ color: '#5a6b62', fontSize: '13px' }}>Actionnaire depuis</dt>
                  <dd style={{ margin: 0, color: '#12211a', fontSize: '14px', fontWeight: 600 }}>{v.membreDepuis}</dd>
                </div>
              )}
            </dl>

            <p style={{ margin: '22px 0 0', fontSize: '12px', color: '#8a978f', lineHeight: 1.5 }}>
              Le nombre de parts détenues n’est pas communiqué publiquement. Il est consultable par
              l’actionnaire sur son espace personnel.
            </p>
          </div>
        ) : (
          <div style={{ padding: '32px 24px', textAlign: 'center' }}>
            <div
              style={{
                width: '48px',
                height: '48px',
                margin: '0 auto 16px',
                borderRadius: '50%',
                background: '#fdecec',
                display: 'grid',
                placeItems: 'center',
                fontSize: '22px',
                color: '#c0392b',
              }}
              aria-hidden
            >
              ✕
            </div>
            <h1 style={{ margin: '0 0 8px', fontSize: '18px', color: '#12211a', fontFamily: 'Georgia,serif' }}>
              Matricule non reconnu
            </h1>
            <p style={{ margin: 0, fontSize: '14px', color: '#5a6b62', lineHeight: 1.5 }}>
              Ce matricule ne correspond à aucun actionnaire actif de {societe}. Vérifiez la saisie,
              ou rapprochez-vous du Secrétariat Général.
            </p>
          </div>
        )}

        {/* Pied */}
        <div style={{ borderTop: '1px solid #eef1ee', padding: '14px 24px', background: '#f7f9f7' }}>
          <p style={{ margin: 0, fontSize: '11px', color: '#8a978f' }}>
            Page officielle de vérification · {societe}
            {v?.societe?.ville ? ` · ${v.societe.ville}` : ''}
          </p>
        </div>
      </div>
    </main>
  );
}
