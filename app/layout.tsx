import type { Metadata, Viewport } from 'next';
import './globals.css';

export const viewport: Viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover', themeColor: '#0a0a0a' };

export const metadata: Metadata = {
  title: 'LeadHunter — Local Business Lead Generator',
  description:
    'Search for local businesses through OpenStreetMap, check public website contact details, and review leads.',
  keywords: ['lead research', 'local business', 'OpenStreetMap', 'website contact details'],
  icons: {
    icon: [{ url: '/icon.svg?v=neutral-1', type: 'image/svg+xml' }],
    shortcut: [{ url: '/favicon.ico?v=neutral-1', type: 'image/x-icon' }],
  },
  openGraph: {
    title: 'LeadHunter — Local Business Lead Generator',
    description: 'Research local businesses using OpenStreetMap and public business websites.',
    type: 'website',
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="font-sans antialiased">{children}</body>
    </html>
  );
}
