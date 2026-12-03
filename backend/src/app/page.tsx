export default function HomePage() {
  return (
    <main style={{ maxWidth: 680, margin: '32px auto', background: '#ffffff', padding: 28, borderRadius: 16, border: '1px solid #e2e8f0' }}>
      <h1 style={{ marginTop: 0, fontSize: 22 }}>PPKApp — Backend Layanan Terpercaya</h1>
      <p style={{ color: '#475569', lineHeight: 1.6 }}>
        Layanan backend Next.js (Firebase Admin SDK) untuk distribusi Aslab (SRS-40 &amp; SRS-41),
        evaluasi denda keterlambatan (SRS-44), pembayaran Midtrans Sandbox (SRS-45 &amp; SRS-46),
        serta pengiriman notifikasi kelas.
      </p>
      <h2 style={{ fontSize: 16, marginTop: 24 }}>Endpoint Aktif</h2>
      <ul style={{ color: '#334155', lineHeight: 1.8 }}>
        <li><code>GET /api/health</code> — Pemeriksaan status layanan &amp; daftar modul aktif</li>
        <li><code>POST / DELETE /api/distribusi/kelas</code> — Tambah &amp; hapus kelas kode fleksibel A1–F2 / A–E (Aslab &amp; Asprak)</li>
        <li><code>POST /api/distribusi/import-praktikan</code> — Bulk/single import akun baru &amp; praktikan lama + aturan 1 kelas/matkul (khusus Aslab)</li>
        <li><code>POST /api/distribusi/assign-praktikan</code> — Masukkan praktikan yang sudah punya akun ke kelas via NIM (khusus Aslab)</li>
        <li><code>POST /api/distribusi/asprak</code> — Distribusi Asprak ke kelas dengan cek bentrok jadwal (khusus Aslab)</li>
        <li><code>POST /api/distribusi/pindah</code> — Pindah anggota antar kelas + cek bentrok &amp; sinkron enrollment (khusus Aslab)</li>
        <li><code>GET / DELETE /api/distribusi/anggota</code> — Lihat &amp; keluarkan anggota kelas untuk Master Kelas / pindah anggota (khusus Aslab)</li>
        <li><code>POST /api/sessions/close</code> — Tutup sesi &amp; rekonsiliasi otomatis seluruh denda keterlambatan di server</li>
        <li><code>POST /api/late-fees/evaluate</code> — Evaluasi keterlambatan &amp; pembuatan tagihan denda tepercaya</li>
        <li><code>POST /api/late-fees/notify</code> — Kirim notifikasi tagihan denda baru (idempoten)</li>
        <li><code>POST /api/payments/create</code> — Buat transaksi Midtrans Snap (wajib Firebase ID Token)</li>
        <li><code>POST /api/payments/webhook</code> — Callback HTTP Notification dari Midtrans</li>
        <li><code>POST /api/payments/sync</code> — Sinkronisasi status transaksi via Midtrans Status API</li>
        <li><code>POST /api/notifications/send</code> — Kirim notifikasi kotak masuk &amp; push kelas (khusus Asprak pengampu)</li>
      </ul>
    </main>
  );
}
