import type { Metadata, Viewport } from 'next';
import './globals.css';
import { FournisseurSession } from '@/lib/session-context';

export const metadata: Metadata = {
  title: 'EKANBONOU SA — Registre des actionnaires',
  description:
    'Gestion des actionnaires, du registre des titres, des dividendes et des assemblées générales de EKANBONOU SA.',
  manifest: '/manifest.webmanifest',
  appleWebApp: { capable: true, title: 'Ekanbonou', statusBarStyle: 'default' },
};

export const viewport: Viewport = {
  themeColor: '#0d6a4a',
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="fr">
      <body>
        <FournisseurSession>{children}</FournisseurSession>
        <script
          // Enregistrement du service worker. Aucune donnée nominative n'est
          // mise en cache : cf. public/sw.js.
          dangerouslySetInnerHTML={{
            __html: `if('serviceWorker' in navigator){window.addEventListener('load',function(){navigator.serviceWorker.register('/sw.js').catch(function(){})})}`,
          }}
        />
      </body>
    </html>
  );
}
