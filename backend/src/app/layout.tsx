import type { ReactNode } from 'react';

export const metadata = {
  title: 'PPKApp Midtrans Payment Backend',
  description: 'Backend layanan pembayaran denda praktikum PPKApp (Midtrans Sandbox)',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="id">
      <body style={{ fontFamily: 'system-ui, sans-serif', margin: 0, padding: 24, background: '#f8fafc', color: '#0f172a' }}>
        {children}
      </body>
    </html>
  );
}
