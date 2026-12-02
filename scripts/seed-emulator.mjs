// Isi Firebase Emulator (Auth + Firestore) dengan data contoh untuk uji lokal. Jalankan: `npm run seed:emulator`
// (emulator harus sudah hidup: `npm run emulator`).
//
// - HANYA bicara ke emulator lewat REST (tanpa SDK, tanpa kredensial, tanpa dependensi baru). Menolak host
//   googleapis.com, jadi tidak mungkin menulis ke project Firebase sungguhan.
// - Idempotent: dokumen ditulis dengan PATCH (upsert), akun Auth yang sudah ada dilewati. `--reset` menghapus
//   semua data emulator lebih dulu.
// - Bentuk dokumen mengikuti firestore.rules dan docs/database/KOLEKSI_FIRESTORE.md. Kunci indeks nama lab
//   memakai kunciNamaDoc dari src/utils/labSchema.ts (satu sumber dengan aplikasi), sehingga file ini dimuat
//   dengan type-stripping Node (>= 22.6; lihat script npm).
//
// Opsi lewat environment (nama yang sama dengan Firebase CLI):
//   FIREBASE_AUTH_EMULATOR_HOST (default 127.0.0.1:9099), FIRESTORE_EMULATOR_HOST (default 127.0.0.1:8080),
//   SEED_PROJECT_ID (default praktikumppk-app, sama dengan script `emulator`), SEED_PASSWORD (default Passw0rd!).
import { kunciNamaDoc, slugMataKuliah } from '../src/utils/labSchema.ts';

const PROJECT_ID = process.env.SEED_PROJECT_ID ?? 'praktikumppk-app';
const AUTH_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST ?? '127.0.0.1:9099';
const FIRESTORE_HOST = process.env.FIRESTORE_EMULATOR_HOST ?? '127.0.0.1:8080';
const PASSWORD = process.env.SEED_PASSWORD ?? 'Passw0rd!';
const RESET = process.argv.includes('--reset');
const HEADERS = { 'Content-Type': 'application/json', Authorization: 'Bearer owner' };

for (const host of [AUTH_HOST, FIRESTORE_HOST]) {
  if (/googleapis\.com|firebaseio\.com/i.test(host)) {
    console.error(`Menolak host "${host}": script ini hanya untuk emulator lokal.`);
    process.exit(1);
  }
}

// ─── Data contoh ──────────────────────────────────────────────────────────────
const MK_PPK = 'Praktikum PPK';
const MK_BASDAT = 'Basis Data';

const akun = [
  { uid: 'seed-aslab', email: 'aslab@seed.test', profil: { nama: 'Aslab Contoh', role: 'aslab' } },
  { uid: 'seed-asisten-1', email: 'asisten1@seed.test', profil: { nama: 'Asisten Satu', role: 'asisten' } },
  { uid: 'seed-asisten-2', email: 'asisten2@seed.test', profil: { nama: 'Asisten Dua', role: 'asisten' } },
  {
    uid: 'seed-praktikan-1',
    email: 'praktikan1@seed.test',
    profil: { nama: 'Praktikan Satu', role: 'praktikan', nim: '2102026001', kelasIds: [`${slugMataKuliah(MK_PPK)}_A`] },
  },
  {
    uid: 'seed-praktikan-2',
    email: 'praktikan2@seed.test',
    profil: { nama: 'Praktikan Dua', role: 'praktikan', nim: '2102026002', kelasIds: [`${slugMataKuliah(MK_BASDAT)}_A`] },
  },
];

function lab(kode, nama, mataKuliah, ekstra = {}) {
  return {
    kode,
    nama,
    lokasi: `Gedung Contoh, ruang ${kode}`,
    kapasitas: 30,
    lat: -7.0516,
    lng: 110.4381,
    radiusMeter: 50,
    mataKuliah,
    mataKuliahIds: mataKuliah.map(slugMataKuliah),
    graceMenit: null,
    status: 'aktif',
    namaKey: kunciNamaDoc(nama),
    dibuatOleh: 'seed-aslab',
    dibuatPada: new Date(),
    diperbaruiOleh: 'seed-aslab',
    diperbaruiPada: new Date(),
    ...ekstra,
  };
}

const labs = [
  lab('B', 'Lab B', [MK_PPK]),
  lab('C', 'Lab C', [MK_PPK, MK_BASDAT], { graceMenit: 10 }),
  lab('LAB1', 'Lab Basis Data', [MK_BASDAT], { lat: -7.0519, lng: 110.4384 }),
  lab('OLD1', 'Lab Lama', [MK_PPK], { status: 'arsip', diarsipkanOleh: 'seed-aslab', diarsipkanPada: new Date() }),
];

const kelas = (mk, kode, asistenId, pesertaIds) => ({
  id: `${slugMataKuliah(mk)}_${kode}`,
  data: {
    namaKelas: kode,
    kode,
    praktikum: mk,
    praktikumId: slugMataKuliah(mk),
    asistenId,
    asistenIds: [asistenId],
    pesertaIds,
  },
});

const classes = [
  kelas(MK_PPK, 'A', 'seed-asisten-1', ['seed-praktikan-1']),
  kelas(MK_BASDAT, 'A', 'seed-asisten-2', ['seed-praktikan-2']),
];

// Sesi besok (WIB) di Lab B slot 1 untuk kelas PPK A, lengkap dengan booking-nya.
const besokWib = new Date(Date.now() + 7 * 3600 * 1000 + 24 * 3600 * 1000).toISOString().slice(0, 10);

// ─── Konversi nilai -> format REST Firestore ──────────────────────────────────
function nilai(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (v instanceof Date) return { timestampValue: v.toISOString() };
  if (typeof v === 'string') return { stringValue: v };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(nilai) } };
  if (typeof v === 'object') return { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, nilai(x)])) } };
  throw new Error(`Tipe tidak didukung: ${typeof v}`);
}

async function panggil(url, opsi) {
  let res;
  try {
    res = await fetch(url, { headers: HEADERS, ...opsi });
  } catch (e) {
    throw new Error(`Tidak bisa terhubung ke ${url}. Pastikan emulator hidup (npm run emulator). (${e.message})`);
  }
  const teks = await res.text();
  return { res, teks };
}

async function tulisDoc(path, data) {
  const url = `http://${FIRESTORE_HOST}/v1/projects/${PROJECT_ID}/databases/(default)/documents/${path}`;
  const { res, teks } = await panggil(url, {
    method: 'PATCH',
    body: JSON.stringify({ fields: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, nilai(v)])) }),
  });
  if (!res.ok) throw new Error(`Gagal menulis ${path}: ${res.status} ${teks}`);
}

async function buatAkun({ uid, email }) {
  const url = `http://${AUTH_HOST}/identitytoolkit.googleapis.com/v1/projects/${PROJECT_ID}/accounts`;
  const { res, teks } = await panggil(url, {
    method: 'POST',
    body: JSON.stringify({ localId: uid, email, password: PASSWORD, emailVerified: true, displayName: email.split('@')[0] }),
  });
  if (res.ok) return 'dibuat';
  if (/EMAIL_EXISTS|DUPLICATE_LOCAL_ID|USER_ALREADY_EXISTS/.test(teks)) return 'sudah ada';
  throw new Error(`Gagal membuat akun ${email}: ${res.status} ${teks}`);
}

async function kosongkan() {
  const a = await panggil(`http://${AUTH_HOST}/emulator/v1/projects/${PROJECT_ID}/accounts`, { method: 'DELETE' });
  const f = await panggil(`http://${FIRESTORE_HOST}/emulator/v1/projects/${PROJECT_ID}/databases/(default)/documents`, { method: 'DELETE' });
  if (!a.res.ok || !f.res.ok) throw new Error(`Gagal mengosongkan emulator: auth ${a.res.status}, firestore ${f.res.status}`);
  console.log('Emulator dikosongkan (Auth + Firestore).');
}

// ─── Jalankan ─────────────────────────────────────────────────────────────────
async function main() {
  console.log(`Seed emulator — project ${PROJECT_ID} (auth ${AUTH_HOST}, firestore ${FIRESTORE_HOST})`);
  if (RESET) await kosongkan();

  for (const a of akun) console.log(`  akun ${a.email}: ${await buatAkun(a)}`);

  for (const a of akun) {
    await tulisDoc(`users/${a.uid}`, { ...a.profil, email: a.email, createdAt: new Date() });
    if (a.profil.role === 'asisten') await tulisDoc(`allowedAssistants/${a.email}`, { enabled: true });
    if (a.profil.role === 'praktikan') await tulisDoc(`nimIndex/${a.profil.nim}`, { uid: a.uid });
  }

  for (const l of labs) {
    await tulisDoc(`labs/${l.kode}`, l);
    await tulisDoc(`labNames/${l.namaKey}`, { kode: l.kode, dibuatOleh: 'seed-aslab', dibuatPada: new Date() });
  }

  for (const k of classes) {
    await tulisDoc(`classes/${k.id}`, k.data);
    for (const uid of k.data.pesertaIds) {
      const p = akun.find((a) => a.uid === uid).profil;
      await tulisDoc(`classes/${k.id}/peserta/${uid}`, { nama: p.nama, nim: p.nim, ditambahkanPada: new Date() });
    }
  }

  const sesiId = 'seed-sesi-1';
  await tulisDoc(`sessions/${sesiId}`, {
    praktikum: MK_PPK,
    kelasId: classes[0].id,
    asistenId: 'seed-asisten-1',
    tanggal: besokWib,
    waktuMulai: '08:00',
    waktuSelesai: '10:00',
    ruangan: 'Lab B',
    labKode: 'B',
    slot: 1,
    status: 'belum_dibuka',
  });
  await tulisDoc(`labBookings/B_${besokWib}_1`, { sessionId: sesiId, kelasId: classes[0].id, labKode: 'B', tanggal: besokWib, slot: 1 });

  console.log(`\nSelesai: ${akun.length} akun, ${labs.length} lab (+indeks nama), ${classes.length} kelas, 1 sesi (${besokWib}).`);
  console.log(`Login uji (password: ${PASSWORD}):`);
  for (const a of akun) console.log(`  ${a.profil.role.padEnd(9)} ${a.email}`);
}

main().catch((e) => {
  console.error(`\n${e.message}`);
  process.exit(1);
});
