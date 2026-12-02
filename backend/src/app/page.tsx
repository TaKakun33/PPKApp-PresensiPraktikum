export default function HomePage() {
  return (
    <main style={{ maxWidth: 680, margin: '32px auto', background: '#ffffff', padding: 28, borderRadius: 16, border: '1px solid #e2e8f0' }}>
      <h1 style={{ marginTop: 0, fontSize: 22 }}>PPKApp — Midtrans Payment Gateway Backend</h1>
      <p style={{ color: '#475569', lineHeight: 1.6 }}>
        Layanan backend terpercaya untuk pembuatan transaksi Snap, verifikasi callback/webhook Midtrans Sandbox,
        dan pengiriman notifikasi pembayaran denda praktikum (SRS-45 &amp; SRS-46).
      </p>
      <h2 style={{ fontSize: 16, marginTop: 24 }}>Endpoint Aktif</h2>
      <ul style={{ color: '#334155', lineHeight: 1.8 }}>
        <li><code>GET /api/health</code> — Pemeriksaan status layanan</li>
        <li><code>POST /api/payments/create</code> — Buat transaksi Midtrans Snap (wajib Firebase ID Token)</li>
        <li><code>POST /api/payments/webhook</code> — Callback HTTP Notification dari Midtrans</li>
        <li><code>POST /api/payments/sync</code> — Sinkronisasi status transaksi via Midtrans Status API</li>
        <li><code>POST /api/late-fees/notify</code> — Kirim notifikasi tagihan denda baru (idempoten)</li>
      </ul>
    </main>
  );
}
