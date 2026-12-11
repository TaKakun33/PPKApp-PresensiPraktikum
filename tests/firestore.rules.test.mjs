import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, beforeEach, test } from 'node:test';

import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';

const PROJECT_ID = 'demo-srs37';
const ASLAB_UID = 'aslab-1';
const ASISTEN_UID = 'asisten-1';
const ASISTEN_LAIN_UID = 'asisten-2';
const PRAKTIKAN_UID = 'praktikan-1';
const PRAKTIKAN_LAIN_UID = 'praktikan-2';
const KELAS_ID = 'ppk_A';
const KELAS_LAIN_ID = 'ppk_B';
const SESI_ID = 'sesi-1';
const SESI_CREATE_ID = 'sesi-create';
const LAB_ID = 'AP';
const BOOKING_ID = `${LAB_ID}_2026-01-01_1`;
const BOOKING_CREATE_ID = `${LAB_ID}_2026-01-02_1`;
const ATTENDANCE_ID = `${SESI_ID}_${PRAKTIKAN_UID}`;

let testEnv;

function dbFor(uid) {
  return testEnv.authenticatedContext(uid, { email: `${uid}@example.com` }).firestore();
}

async function seedFixtures() {
  await testEnv.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    const profiles = [
      [ASLAB_UID, { nama: 'Aslab Satu', email: `${ASLAB_UID}@example.com`, role: 'aslab' }],
      [ASISTEN_UID, { nama: 'Asisten Satu', email: `${ASISTEN_UID}@example.com`, role: 'asisten' }],
      [ASISTEN_LAIN_UID, { nama: 'Asisten Dua', email: `${ASISTEN_LAIN_UID}@example.com`, role: 'asisten' }],
      [PRAKTIKAN_UID, {
        nama: 'Praktikan Satu',
        email: `${PRAKTIKAN_UID}@example.com`,
        role: 'praktikan',
        nim: '1234567890',
        kelasIds: [KELAS_ID],
      }],
      [PRAKTIKAN_LAIN_UID, {
        nama: 'Praktikan Dua',
        email: `${PRAKTIKAN_LAIN_UID}@example.com`,
        role: 'praktikan',
        nim: '1234567891',
        kelasIds: [KELAS_LAIN_ID],
      }],
    ];

    for (const [uid, profile] of profiles) {
      await setDoc(doc(db, 'users', uid), profile);
    }

    await setDoc(doc(db, 'allowedAssistants', `${ASISTEN_UID}@example.com`), { enabled: true });
    await setDoc(doc(db, 'allowedAssistants', `new-asisten@example.com`), { enabled: true });
    await setDoc(doc(db, 'allowedAssistants', `${ASLAB_UID}@example.com`), { enabled: true });

    await setDoc(doc(db, 'labs', LAB_ID), {
      kode: LAB_ID,
      nama: 'Lab AP',
      lat: -7.05,
      lng: 110.44,
      radiusMeter: 100,
    });

    await setDoc(doc(db, 'classes', KELAS_ID), {
      namaKelas: 'A',
      kode: 'A',
      praktikum: 'PPK',
      praktikumId: 'ppk',
      asistenId: ASISTEN_UID,
      asistenIds: [ASISTEN_UID],
      pesertaIds: [PRAKTIKAN_UID],
    });
    await setDoc(doc(db, 'classes', KELAS_LAIN_ID), {
      namaKelas: 'B',
      kode: 'B',
      praktikum: 'PPK',
      praktikumId: 'ppk',
      asistenId: ASISTEN_LAIN_UID,
      asistenIds: [ASISTEN_LAIN_UID],
      pesertaIds: [PRAKTIKAN_LAIN_UID],
    });

    await setDoc(doc(db, 'sessions', SESI_ID), {
      praktikum: 'PPK',
      kelasId: KELAS_ID,
      asistenId: ASISTEN_UID,
      tanggal: '2026-01-01',
      waktuMulai: '08:00',
      waktuSelesai: '10:00',
      ruangan: 'Lab AP',
      labKode: LAB_ID,
      slot: 1,
      status: 'dibuka',
    });
    await setDoc(doc(db, 'sessions', SESI_CREATE_ID), {
      praktikum: 'PPK',
      kelasId: KELAS_ID,
      asistenId: ASISTEN_UID,
      tanggal: '2026-01-02',
      waktuMulai: '08:00',
      waktuSelesai: '10:00',
      ruangan: 'Lab AP',
      labKode: LAB_ID,
      slot: 1,
      status: 'dibuka',
    });
    await setDoc(doc(db, 'sessionCodes', SESI_ID), {
      kode: 'A1B2C',
      expiresAt: Timestamp.fromMillis(Date.now() + 60 * 60 * 1000),
    });
    await setDoc(doc(db, 'labBookings', BOOKING_ID), {
      sessionId: SESI_ID,
      kelasId: KELAS_ID,
      labKode: LAB_ID,
      tanggal: '2026-01-01',
      slot: 1,
    });
    await setDoc(doc(db, 'classes', KELAS_ID, 'peserta', ASLAB_UID), {
      nama: 'Aslab Satu',
      nim: '',
      ditambahkanPada: Timestamp.now(),
    });
    await setDoc(doc(db, 'nimIndex', '1234567890'), { uid: PRAKTIKAN_UID });

    await setDoc(doc(db, 'attendances', `${SESI_ID}_${PRAKTIKAN_LAIN_UID}`), {
      sessionId: SESI_ID,
      kelasId: KELAS_LAIN_ID,
      userId: PRAKTIKAN_LAIN_UID,
      nama: 'Praktikan Dua',
      nim: '1234567891',
      waktuHadir: Timestamp.now(),
    });
    await setDoc(doc(db, 'attendances', `${SESI_ID}_${ASLAB_UID}`), {
      sessionId: SESI_ID,
      kelasId: KELAS_ID,
      userId: ASLAB_UID,
      nama: 'Aslab Satu',
      nim: '',
      waktuHadir: Timestamp.now(),
    });

    await setDoc(doc(db, 'leaveRequests', `${SESI_ID}_${PRAKTIKAN_UID}`), {
      sessionId: SESI_ID,
      kelasId: KELAS_ID,
      asistenId: ASISTEN_UID,
      userId: PRAKTIKAN_UID,
      status: 'menunggu',
    });
    await setDoc(doc(db, 'leaveRequests', `${SESI_ID}_${ASLAB_UID}`), {
      sessionId: SESI_ID,
      kelasId: KELAS_ID,
      asistenId: ASISTEN_UID,
      userId: ASLAB_UID,
      status: 'menunggu',
    });

    for (const uid of [ASLAB_UID, ASISTEN_UID, PRAKTIKAN_UID]) {
      await setDoc(doc(db, 'pushTokens', uid), {
        token: `token-${uid}`,
        platform: 'android',
        diperbaruiPada: Timestamp.now(),
      });
      await setDoc(doc(db, 'users', uid, 'notifications', 'notif-1'), {
        judul: 'Info',
        isi: 'Notifikasi test',
        dibaca: false,
        penting: false,
        dibuatPada: Timestamp.fromMillis(Date.now() - 4 * 24 * 60 * 60 * 1000),
      });
    }
  });
}

before(async () => {
  const rules = await readFile(new URL('../firestore.rules', import.meta.url), 'utf8');
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { rules },
  });
});

beforeEach(async () => {
  await testEnv.clearFirestore();
  await seedFixtures();
});

after(async () => {
  await testEnv?.cleanup();
});

test('Aslab dapat membaca profil sendiri', async () => {
  const snapshot = await assertSucceeds(getDoc(doc(dbFor(ASLAB_UID), 'users', ASLAB_UID)));
  assert.equal(snapshot.exists(), true);
  assert.equal(snapshot.data().role, 'aslab');
});

test('Pengguna baru tidak dapat membuat profil Aslab sendiri', async () => {
  const db = testEnv.authenticatedContext('aslab-new', { email: 'aslab-new@example.com' }).firestore();
  await assertFails(setDoc(doc(db, 'users', 'aslab-new'), {
    nama: 'Aslab Baru',
    email: 'aslab-new@example.com',
    role: 'aslab',
  }));
});

test('Aslab tidak dapat membaca profil pengguna lain atau membuat daftar profil', async () => {
  const db = dbFor(ASLAB_UID);
  await assertFails(getDoc(doc(db, 'users', ASISTEN_UID)));
  await assertFails(getDocs(collection(db, 'users')));
});

test('Aslab tidak dapat mengubah nama atau role profil sendiri', async () => {
  const ref = doc(dbFor(ASLAB_UID), 'users', ASLAB_UID);
  await assertFails(updateDoc(ref, { nama: 'Nama diubah' }));
  await assertFails(updateDoc(ref, { role: 'asisten' }));
});

test('Aslab tidak dapat mempromosikan atau mengubah profil pengguna lain', async () => {
  const db = dbFor(ASLAB_UID);
  await assertFails(updateDoc(doc(db, 'users', PRAKTIKAN_UID), { role: 'aslab' }));
  await assertFails(setDoc(doc(db, 'users', 'aslab-new'), {
    nama: 'Aslab Baru',
    email: 'aslab-new@example.com',
    role: 'aslab',
  }));
});

test('Aslab tidak dapat membaca atau membuat nimIndex', async () => {
  const db = dbFor(ASLAB_UID);
  await assertFails(getDoc(doc(db, 'nimIndex', '1234567890')));
  await assertFails(getDocs(collection(db, 'nimIndex')));
  await assertFails(setDoc(doc(db, 'nimIndex', '9876543210'), { uid: ASLAB_UID }));
});

test('Aslab tidak dapat membaca, membuat, mengubah, atau menghapus labBookings', async () => {
  const db = dbFor(ASLAB_UID);
  await assertFails(getDoc(doc(db, 'labBookings', BOOKING_ID)));
  await assertFails(getDocs(collection(db, 'labBookings')));
  await assertFails(setDoc(doc(db, 'labBookings', BOOKING_CREATE_ID), {
    sessionId: SESI_CREATE_ID,
    kelasId: KELAS_ID,
    labKode: LAB_ID,
    tanggal: '2026-01-02',
    slot: 1,
  }));
  await assertFails(updateDoc(doc(db, 'labBookings', BOOKING_ID), { slot: 2 }));
  await assertFails(deleteDoc(doc(db, 'labBookings', BOOKING_ID)));
});

test('Aslab tidak dapat membaca, membuat, mengubah, atau menghapus peserta kelas', async () => {
  const db = dbFor(ASLAB_UID);
  const collectionRef = collection(db, 'classes', KELAS_ID, 'peserta');
  const existingRef = doc(collectionRef, ASLAB_UID);
  await assertFails(getDoc(existingRef));
  await assertFails(getDocs(collectionRef));
  await assertFails(setDoc(doc(collectionRef, PRAKTIKAN_UID), {
    nama: 'Praktikan Satu',
    nim: '1234567890',
    ditambahkanPada: serverTimestamp(),
  }));
  await assertFails(updateDoc(existingRef, { nama: 'Nama diubah' }));
  await assertFails(deleteDoc(existingRef));
});

test('Aslab tidak dapat membaca, membuat, mengubah, atau menghapus sessionCodes', async () => {
  const db = dbFor(ASLAB_UID);
  const existingRef = doc(db, 'sessionCodes', SESI_ID);
  await assertFails(getDoc(existingRef));
  await assertFails(getDocs(collection(db, 'sessionCodes')));
  await assertFails(setDoc(doc(db, 'sessionCodes', SESI_CREATE_ID), {
    sessionId: SESI_CREATE_ID,
    dibuatOleh: ASLAB_UID,
    kode: 'Z9Y8X',
    expiresAt: Timestamp.fromMillis(Date.now() + 60 * 60 * 1000),
    createdAt: serverTimestamp(),
  }));
  await assertFails(updateDoc(existingRef, { kode: 'Z9Y8X' }));
  await assertFails(deleteDoc(existingRef));
});

// SRS-38/39: Aslab mengelola master lab
// Sama dengan kunciNamaDoc di src/utils/labSchema.ts (untuk nama ASCII).
const namaKeyDari = (nama) => `n:${nama.trim().replace(/\s+/g, ' ').toLowerCase()}`;

function labBaru(uid, kode = 'LAB1', ekstra = {}) {
  const nama = ekstra.nama ?? `Lab ${kode}`;
  return {
    kode,
    nama,
    lokasi: 'Gedung Contoh lt. 1',
    kapasitas: 40,
    lat: -7.05,
    lng: 110.44,
    radiusMeter: 50,
    mataKuliah: ['Praktikum Contoh'],
    mataKuliahIds: ['praktikum-contoh'],
    graceMenit: null,
    status: 'aktif',
    namaKey: namaKeyDari(nama),
    dibuatOleh: uid,
    dibuatPada: serverTimestamp(),
    diperbaruiOleh: uid,
    diperbaruiPada: serverTimestamp(),
    ...ekstra,
  };
}

// Simpan lab baru + indeks namanya dalam satu batch, seperti labManagementService.createLab.
// `kode` = ID dokumen; `ekstra` boleh sengaja merusak data lab (indeks tetap mengikuti ID dokumen & namaKey lab).
function simpanLabBaru(db, uid, kode = 'LAB1', ekstra = {}) {
  const data = labBaru(uid, kode, ekstra);
  const batch = writeBatch(db);
  batch.set(doc(db, 'labs', kode), data);
  batch.set(doc(db, 'labNames', data.namaKey), { kode, dibuatOleh: uid, dibuatPada: serverTimestamp() });
  return batch.commit();
}

test('Aslab dapat membaca labs (tetap tidak otomatis punya hak Asprak)', async () => {
  const db = dbFor(ASLAB_UID);
  assert.equal((await assertSucceeds(getDoc(doc(db, 'labs', LAB_ID)))).exists(), true);
  await assertSucceeds(getDocs(collection(db, 'labs')));
});

test('Aslab dapat membuat lab baru yang valid', async () => {
  const db = dbFor(ASLAB_UID);
  await assertSucceeds(simpanLabBaru(db, ASLAB_UID));
  assert.equal((await getDoc(doc(db, 'labs', 'LAB1'))).data().status, 'aktif');
});

test('Aslab dapat membuat lab tanpa mata kuliah (ruangan bebas dipakai semua mata kuliah)', async () => {
  const db = dbFor(ASLAB_UID);
  await assertSucceeds(simpanLabBaru(db, ASLAB_UID, 'KOS1', { mataKuliah: [], mataKuliahIds: [] }));
});

test('Aslab tidak dapat membuat lab dengan data tidak valid', async () => {
  const db = dbFor(ASLAB_UID);
  await assertFails(simpanLabBaru(db, ASLAB_UID, 'BAD1', { lat: 91 }));
  await assertFails(simpanLabBaru(db, ASLAB_UID, 'BAD2', { radiusMeter: 5 }));
  await assertFails(simpanLabBaru(db, ASLAB_UID, 'BAD3', { radiusMeter: 500 }));
  await assertFails(simpanLabBaru(db, ASLAB_UID, 'BAD4', { kapasitas: 0 }));
  await assertFails(simpanLabBaru(db, ASLAB_UID, 'BAD6', { mataKuliahIds: [] }));
  await assertFails(simpanLabBaru(db, ASLAB_UID, 'BAD7', { graceMenit: 999 }));
  await assertFails(simpanLabBaru(db, ASLAB_UID, 'BAD8', { status: 'arsip' }));
  await assertFails(simpanLabBaru(db, ASLAB_UID, 'BAD9', { dibuatOleh: ASISTEN_UID }));
  await assertFails(simpanLabBaru(db, ASLAB_UID, 'BAD10', { kode: 'LAIN' }));
  await assertFails(simpanLabBaru(db, ASLAB_UID, 'bad11'));
  await assertFails(simpanLabBaru(db, ASLAB_UID, 'BAD12', { ekstra: 'x' }));
});

test('Aslab tidak dapat menimpa lab yang sudah ada lewat create', async () => {
  const db = dbFor(ASLAB_UID);
  await assertFails(simpanLabBaru(db, ASLAB_UID, LAB_ID));
  assert.equal((await getDoc(doc(db, 'labs', LAB_ID))).data().nama, 'Lab AP');
});

test('Aslab dapat mengubah data lab, mengarsipkan, dan mengaktifkan kembali', async () => {
  const db = dbFor(ASLAB_UID);
  const ref = doc(db, 'labs', LAB_ID);
  await assertSucceeds(updateDoc(ref, {
    nama: 'Lab AP Baru',
    kapasitas: 30,
    mataKuliah: ['PPK'],
    mataKuliahIds: ['ppk'],
    graceMenit: 10,
    diperbaruiOleh: ASLAB_UID,
    diperbaruiPada: serverTimestamp(),
  }));
  await assertSucceeds(updateDoc(ref, {
    status: 'arsip',
    diarsipkanOleh: ASLAB_UID,
    diarsipkanPada: serverTimestamp(),
    diperbaruiOleh: ASLAB_UID,
    diperbaruiPada: serverTimestamp(),
  }));
  assert.equal((await getDoc(ref)).data().status, 'arsip');
  await assertSucceeds(updateDoc(ref, {
    status: 'aktif',
    diperbaruiOleh: ASLAB_UID,
    diperbaruiPada: serverTimestamp(),
  }));
  assert.equal((await getDoc(ref)).data().status, 'aktif');
});

test('Aslab tidak dapat mengubah kode/audit pembuat, memalsukan audit, atau menghapus lab aktif', async () => {
  const db = dbFor(ASLAB_UID);
  const ref = doc(db, 'labs', LAB_ID);
  await assertFails(updateDoc(ref, { kode: 'XX', diperbaruiOleh: ASLAB_UID, diperbaruiPada: serverTimestamp() }));
  await assertFails(updateDoc(ref, { dibuatOleh: ASLAB_UID, diperbaruiOleh: ASLAB_UID, diperbaruiPada: serverTimestamp() }));
  await assertFails(updateDoc(ref, { nama: 'Lab X', diperbaruiOleh: ASISTEN_UID, diperbaruiPada: serverTimestamp() }));
  await assertFails(updateDoc(ref, { nama: 'Lab X', diperbaruiOleh: ASLAB_UID, diperbaruiPada: Timestamp.fromMillis(1) }));
  await assertFails(updateDoc(ref, { lat: 200, diperbaruiOleh: ASLAB_UID, diperbaruiPada: serverTimestamp() }));
  await assertFails(updateDoc(ref, { status: 'hapus', diperbaruiOleh: ASLAB_UID, diperbaruiPada: serverTimestamp() }));
  await assertFails(deleteDoc(ref));
});

test('Aslab hanya dapat menghapus lab yang sudah diarsipkan', async () => {
  const db = dbFor(ASLAB_UID);
  const ref = doc(db, 'labs', LAB_ID);
  // Lab aktif ditolak.
  await assertFails(deleteDoc(ref));
  await assertSucceeds(updateDoc(ref, {
    status: 'arsip',
    diarsipkanOleh: ASLAB_UID,
    diarsipkanPada: serverTimestamp(),
    diperbaruiOleh: ASLAB_UID,
    diperbaruiPada: serverTimestamp(),
  }));
  // Asisten/praktikan tetap ditolak walau lab sudah arsip.
  for (const uid of [ASISTEN_UID, PRAKTIKAN_UID]) {
    await assertFails(deleteDoc(doc(dbFor(uid), 'labs', LAB_ID)));
  }
  await assertSucceeds(deleteDoc(ref));
  assert.equal((await getDoc(ref)).exists(), false);
});

test('Asisten dan praktikan tidak dapat membuat, mengubah data master, atau menghapus lab', async () => {
  for (const uid of [ASISTEN_UID, PRAKTIKAN_UID]) {
    const db = dbFor(uid);
    await assertFails(setDoc(doc(db, 'labs', 'LAB1'), labBaru(uid)));
    await assertFails(simpanLabBaru(db, uid));
    await assertFails(updateDoc(doc(db, 'labs', LAB_ID), {
      nama: 'Diubah',
      diperbaruiOleh: uid,
      diperbaruiPada: serverTimestamp(),
    }));
    await assertFails(updateDoc(doc(db, 'labs', LAB_ID), {
      status: 'arsip',
      diperbaruiOleh: uid,
      diperbaruiPada: serverTimestamp(),
    }));
    await assertFails(deleteDoc(doc(db, 'labs', LAB_ID)));
  }
});

// SRS-38: keunikan nama lab ditegakkan server (indeks labNames)
const ASLAB_LAIN_UID = 'aslab-2';

async function seedAslabLain() {
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'users', ASLAB_LAIN_UID), {
      nama: 'Aslab Dua',
      email: `${ASLAB_LAIN_UID}@example.com`,
      role: 'aslab',
    });
  });
}

const auditUbah = (uid) => ({ diperbaruiOleh: uid, diperbaruiPada: serverTimestamp() });

test('Lab baru wajib disertai indeks nama pada batch yang sama', async () => {
  const db = dbFor(ASLAB_UID);
  // Tanpa indeks: ditolak.
  await assertFails(setDoc(doc(db, 'labs', 'LAB1'), labBaru(ASLAB_UID)));
  // Indeks tanpa lab: ditolak.
  await assertFails(setDoc(doc(db, 'labNames', namaKeyDari('Lab LAB1')), {
    kode: 'LAB1',
    dibuatOleh: ASLAB_UID,
    dibuatPada: serverTimestamp(),
  }));
  // Lab + indeks bersama: berhasil, dan keduanya benar-benar ada.
  await assertSucceeds(simpanLabBaru(db, ASLAB_UID));
  assert.equal((await getDoc(doc(db, 'labs', 'LAB1'))).exists(), true);
  assert.equal((await getDoc(doc(db, 'labNames', namaKeyDari('Lab LAB1')))).data().kode, 'LAB1');
});

test('Dua Aslab tidak dapat membuat nama lab kembar walau kodenya berbeda', async () => {
  await seedAslabLain();
  const aslab1 = dbFor(ASLAB_UID);
  const aslab2 = dbFor(ASLAB_LAIN_UID);
  await assertSucceeds(simpanLabBaru(aslab1, ASLAB_UID, 'LAB1', { nama: 'Lab Basis Data' }));
  // Nama sama menurut kunciNama (huruf besar/kecil dan spasi ganda diabaikan): indeks sudah ada -> batch ditolak utuh.
  await assertFails(simpanLabBaru(aslab2, ASLAB_LAIN_UID, 'LAB2', { nama: 'lab  BASIS data' }));
  assert.equal((await getDoc(doc(aslab2, 'labs', 'LAB2'))).exists(), false);
  // Nama lain tetap bisa.
  await assertSucceeds(simpanLabBaru(aslab2, ASLAB_LAIN_UID, 'LAB2', { nama: 'Lab Jaringan' }));
});

test('Indeks nama: hanya Aslab, harus menunjuk lab yang dibuat bersamanya, dan tidak dapat diubah', async () => {
  const aslab = dbFor(ASLAB_UID);
  // Asisten/praktikan tidak boleh membuat atau membaca indeks.
  for (const uid of [ASISTEN_UID, PRAKTIKAN_UID]) {
    const db = dbFor(uid);
    await assertFails(simpanLabBaru(db, uid));
    await assertFails(getDoc(doc(db, 'labNames', 'n:lab ap')));
  }
  // Indeks menunjuk kode lab lain: ditolak.
  const batch = writeBatch(aslab);
  const data = labBaru(ASLAB_UID, 'LAB1');
  batch.set(doc(aslab, 'labs', 'LAB1'), data);
  batch.set(doc(aslab, 'labNames', data.namaKey), { kode: 'LAIN', dibuatOleh: ASLAB_UID, dibuatPada: serverTimestamp() });
  await assertFails(batch.commit());
  // Indeks yang sudah ada tidak bisa diubah.
  await assertSucceeds(simpanLabBaru(aslab, ASLAB_UID));
  await assertFails(updateDoc(doc(aslab, 'labNames', data.namaKey), { kode: 'LAIN' }));
  assert.equal((await assertSucceeds(getDoc(doc(aslab, 'labNames', data.namaKey)))).exists(), true);
});

test('Ganti nama lab: indeks baru dibuat dan indeks lama dihapus pada batch yang sama', async () => {
  const db = dbFor(ASLAB_UID);
  await assertSucceeds(simpanLabBaru(db, ASLAB_UID, 'LAB1', { nama: 'Lab Satu' }));
  await assertSucceeds(simpanLabBaru(db, ASLAB_UID, 'LAB2', { nama: 'Lab Tiga' }));
  const kunciLama = namaKeyDari('Lab Satu');
  const kunciBaru = namaKeyDari('Lab Dua');

  const ganti = (nama, kunci, { hapusLama = true, buatBaru = true } = {}) => {
    const batch = writeBatch(db);
    batch.update(doc(db, 'labs', 'LAB1'), { nama, namaKey: kunci, ...auditUbah(ASLAB_UID) });
    if (buatBaru) batch.set(doc(db, 'labNames', kunci), { kode: 'LAB1', dibuatOleh: ASLAB_UID, dibuatPada: serverTimestamp() });
    if (hapusLama) batch.delete(doc(db, 'labNames', kunciLama));
    return batch.commit();
  };

  // Indeks lama tertinggal / indeks baru tidak dibuat / nama sudah dipakai lab lain: semua ditolak.
  await assertFails(ganti('Lab Dua', kunciBaru, { hapusLama: false }));
  await assertFails(ganti('Lab Dua', kunciBaru, { buatBaru: false }));
  await assertFails(ganti('Lab Tiga', namaKeyDari('Lab Tiga')));
  assert.equal((await getDoc(doc(db, 'labs', 'LAB1'))).data().nama, 'Lab Satu');

  await assertSucceeds(ganti('Lab Dua', kunciBaru));
  assert.equal((await getDoc(doc(db, 'labs', 'LAB1'))).data().namaKey, kunciBaru);
  assert.equal((await getDoc(doc(db, 'labNames', kunciLama))).exists(), false);
  assert.equal((await getDoc(doc(db, 'labNames', kunciBaru))).data().kode, 'LAB1');
  // Nama lama bebas dipakai lab lain lagi.
  await assertSucceeds(simpanLabBaru(db, ASLAB_UID, 'LAB3', { nama: 'Lab Satu' }));
});

test('Mengubah data lab tanpa mengganti nama tidak menyentuh indeks', async () => {
  const db = dbFor(ASLAB_UID);
  await assertSucceeds(simpanLabBaru(db, ASLAB_UID, 'LAB1', { nama: 'Lab Satu' }));
  await assertSucceeds(updateDoc(doc(db, 'labs', 'LAB1'), { kapasitas: 25, radiusMeter: 80, ...auditUbah(ASLAB_UID) }));
  // Ganti namaKey tanpa indeks pendukung ditolak.
  await assertFails(updateDoc(doc(db, 'labs', 'LAB1'), { namaKey: 'n:lab lain', ...auditUbah(ASLAB_UID) }));
});

test('Lab lama tanpa namaKey: baru terlindungi setelah diubah dengan pemasangan indeks', async () => {
  const db = dbFor(ASLAB_UID);
  const kunci = namaKeyDari('Lab AP');
  const pasang = (kodeIndeks) => {
    const batch = writeBatch(db);
    batch.update(doc(db, 'labs', LAB_ID), { namaKey: kunci, ...auditUbah(ASLAB_UID) });
    batch.set(doc(db, 'labNames', kunci), { kode: kodeIndeks, dibuatOleh: ASLAB_UID, dibuatPada: serverTimestamp() });
    return batch.commit();
  };
  await assertFails(pasang('LAIN'));
  await assertSucceeds(pasang(LAB_ID));
  // Sekarang nama itu terkunci untuk lab lain.
  await assertFails(simpanLabBaru(db, ASLAB_UID, 'LAB9', { nama: 'Lab AP' }));
});

test('Menghapus lab arsip wajib ikut menghapus indeks namanya', async () => {
  const db = dbFor(ASLAB_UID);
  await assertSucceeds(simpanLabBaru(db, ASLAB_UID, 'LAB1', { nama: 'Lab Satu' }));
  const kunci = namaKeyDari('Lab Satu');
  await assertSucceeds(updateDoc(doc(db, 'labs', 'LAB1'), {
    status: 'arsip',
    diarsipkanOleh: ASLAB_UID,
    diarsipkanPada: serverTimestamp(),
    ...auditUbah(ASLAB_UID),
  }));
  // Hapus lab saja (indeks tertinggal) atau indeks saja (lab tetap menunjuknya): ditolak.
  await assertFails(deleteDoc(doc(db, 'labs', 'LAB1')));
  await assertFails(deleteDoc(doc(db, 'labNames', kunci)));
  const batch = writeBatch(db);
  batch.delete(doc(db, 'labs', 'LAB1'));
  batch.delete(doc(db, 'labNames', kunci));
  await assertSucceeds(batch.commit());
  assert.equal((await getDoc(doc(db, 'labs', 'LAB1'))).exists(), false);
  assert.equal((await getDoc(doc(db, 'labNames', kunci))).exists(), false);
});

// SRS-38: lab arsip tidak bisa dipakai jadwal sesi baru (ditegakkan server)
async function buatLabUntukJadwal(kode, status, ekstra = {}) {
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'labs', kode), {
      kode,
      nama: `Lab ${kode}`,
      lat: -7.05,
      lng: 110.44,
      radiusMeter: 100,
      ...(status ? { status } : {}),
      ...ekstra,
    });
  });
}

async function simpanJadwalBaru(db, labKode, sessionId) {
  const tanggal = '2026-02-03';
  const batch = writeBatch(db);
  batch.set(doc(db, 'sessions', sessionId), {
    praktikum: 'PPK',
    kelasId: KELAS_ID,
    asistenId: ASISTEN_UID,
    tanggal,
    waktuMulai: '08:00',
    waktuSelesai: '10:00',
    ruangan: `Lab ${labKode}`,
    labKode,
    slot: 1,
    status: 'belum_dibuka',
  });
  batch.set(doc(db, 'labBookings', `${labKode}_${tanggal}_1`), {
    sessionId,
    kelasId: KELAS_ID,
    labKode,
    tanggal,
    slot: 1,
  });
  return batch.commit();
}

test('Asisten dapat menjadwalkan sesi di lab aktif, dengan atau tanpa field status (dokumen lama)', async () => {
  await buatLabUntukJadwal('NEWA', 'aktif');
  await buatLabUntukJadwal('OLDX', null);
  const db = dbFor(ASISTEN_UID);
  await assertSucceeds(simpanJadwalBaru(db, 'NEWA', 'sesi-lab-aktif'));
  await assertSucceeds(simpanJadwalBaru(db, 'OLDX', 'sesi-lab-lama'));
});

test('Asisten tidak dapat menjadwalkan sesi baru di lab yang diarsipkan Aslab', async () => {
  await buatLabUntukJadwal('ARSP', 'arsip');
  const db = dbFor(ASISTEN_UID);
  await assertFails(simpanJadwalBaru(db, 'ARSP', 'sesi-lab-arsip'));
});

// Relasi mata kuliah (SRS-38): lab hanya untuk praktikum yang didukungnya. Kelas fixture: praktikumId 'ppk'.
test('Asisten tidak dapat menjadwalkan sesi di lab yang tidak mendukung praktikum kelasnya', async () => {
  await buatLabUntukJadwal('BASD', 'aktif', { mataKuliah: ['Basis Data'], mataKuliahIds: ['basis-data'] });
  await assertFails(simpanJadwalBaru(dbFor(ASISTEN_UID), 'BASD', 'sesi-lab-beda-mk'));
});

test('Asisten dapat menjadwalkan sesi di lab yang mendukung praktikum kelasnya (satu dari beberapa mata kuliah)', async () => {
  await buatLabUntukJadwal('MULT', 'aktif', { mataKuliah: ['Basis Data', 'PPK'], mataKuliahIds: ['basis-data', 'ppk'] });
  await assertSucceeds(simpanJadwalBaru(dbFor(ASISTEN_UID), 'MULT', 'sesi-lab-sama-mk'));
});

test('Lab lama tanpa daftar mata kuliah (atau daftar kosong) tidak membatasi praktikum', async () => {
  await buatLabUntukJadwal('KOSO', 'aktif', { mataKuliah: [], mataKuliahIds: [] });
  await assertSucceeds(simpanJadwalBaru(dbFor(ASISTEN_UID), 'KOSO', 'sesi-lab-kosong'));
});

test('Lab yang diarsipkan tidak menghentikan sesi yang sudah dijadwalkan di lab itu', async () => {
  const aslab = dbFor(ASLAB_UID);
  await assertSucceeds(updateDoc(doc(aslab, 'labs', LAB_ID), {
    status: 'arsip',
    diarsipkanOleh: ASLAB_UID,
    diarsipkanPada: serverTimestamp(),
    diperbaruiOleh: ASLAB_UID,
    diperbaruiPada: serverTimestamp(),
  }));
  // Sesi lama di lab arsip tetap terbaca. Penutupan sesi kini hanya lewat backend (Admin SDK), jadi dari
  // klien ditolak walau labnya diarsipkan.
  const asisten = dbFor(ASISTEN_UID);
  assert.equal((await assertSucceeds(getDoc(doc(asisten, 'sessions', SESI_ID)))).exists(), true);
  await assertFails(updateDoc(doc(asisten, 'sessions', SESI_ID), {
    status: 'ditutup',
    closedAt: serverTimestamp(),
  }));
});

test('Asprak tidak dapat menutup sesi dari klien (hanya backend yang merekonsiliasi denda)', async () => {
  const asisten = dbFor(ASISTEN_UID);
  await assertFails(updateDoc(doc(asisten, 'sessions', SESI_ID), {
    status: 'ditutup',
    closedAt: serverTimestamp(),
  }));
  await assertFails(updateDoc(doc(asisten, 'sessions', SESI_ID), { closedAt: serverTimestamp() }));
});

test('Aslab dapat membaca classes (Dashboard Aslab, SRS-42) tetapi tidak dapat mengubahnya', async () => {
  const db = dbFor(ASLAB_UID);
  await assertSucceeds(getDoc(doc(db, 'classes', KELAS_ID)));
  await assertSucceeds(getDocs(collection(db, 'classes')));
  await assertFails(updateDoc(doc(db, 'classes', KELAS_ID), { pesertaIds: [PRAKTIKAN_UID] }));
});

test('Aslab dapat membaca sessions (Dashboard Aslab, SRS-42) tetapi tidak dapat mengubahnya', async () => {
  const db = dbFor(ASLAB_UID);
  await assertSucceeds(getDoc(doc(db, 'sessions', SESI_ID)));
  await assertSucceeds(getDocs(collection(db, 'sessions')));
  await assertFails(updateDoc(doc(db, 'sessions', SESI_ID), { status: 'ditutup' }));
});

test('Aslab tidak dapat membaca atau membuat attendance', async () => {
  const db = dbFor(ASLAB_UID);
  await assertFails(getDoc(doc(db, 'attendances', `${SESI_ID}_${ASLAB_UID}`)));
  await assertFails(getDocs(collection(db, 'attendances')));
  await assertFails(setDoc(doc(db, 'attendances', `${SESI_ID}_${ASLAB_UID}_new`), {
    sessionId: SESI_ID,
    kelasId: KELAS_ID,
    userId: ASLAB_UID,
    nama: 'Aslab Satu',
    nim: '',
    waktuHadir: serverTimestamp(),
    manual: true,
    dicatatOleh: ASLAB_UID,
  }));
});

test('Aslab tidak dapat membaca atau membuat leaveRequests', async () => {
  const db = dbFor(ASLAB_UID);
  await assertFails(getDoc(doc(db, 'leaveRequests', `${SESI_ID}_${ASLAB_UID}`)));
  await assertFails(getDocs(collection(db, 'leaveRequests')));
  await assertFails(setDoc(doc(db, 'leaveRequests', `${SESI_ID}_${ASLAB_UID}_new`), {
    sessionId: SESI_ID,
    kelasId: KELAS_ID,
    asistenId: ASISTEN_UID,
    userId: ASLAB_UID,
    status: 'menunggu',
  }));
});

test('Aslab tidak dapat membaca atau mengubah pushTokens', async () => {
  const db = dbFor(ASLAB_UID);
  await assertFails(getDoc(doc(db, 'pushTokens', ASLAB_UID)));
  await assertFails(setDoc(doc(db, 'pushTokens', ASLAB_UID), {
    token: 'new-token',
    platform: 'android',
    diperbaruiPada: serverTimestamp(),
  }));
  await assertFails(setDoc(doc(db, 'pushTokens', 'aslab-new'), {
    token: 'new-token',
    platform: 'android',
    diperbaruiPada: serverTimestamp(),
  }));
});

test('Aslab tidak dapat membaca atau mengubah notifications', async () => {
  const db = dbFor(ASLAB_UID);
  const ref = doc(db, 'users', ASLAB_UID, 'notifications', 'notif-1');
  await assertFails(getDoc(ref));
  await assertFails(getDocs(collection(db, 'users', ASLAB_UID, 'notifications')));
  await assertFails(updateDoc(ref, { dibaca: true }));
  await assertFails(setDoc(doc(db, 'users', ASLAB_UID, 'notifications', 'new-notif'), {
    judul: 'Pesan',
    isi: 'Tes',
    dibaca: false,
    dibuatPada: serverTimestamp(),
  }));
});

test('Akun Asisten baru tanpa profil tetap dapat memeriksa allowlist email sendiri', async () => {
  const db = testEnv.authenticatedContext('new-asisten', { email: 'new-asisten@example.com' }).firestore();
  const snapshot = await assertSucceeds(getDoc(doc(db, 'allowedAssistants', 'new-asisten@example.com')));
  assert.equal(snapshot.exists(), true);
});

test('Akun Aslab yang sudah memiliki profil tidak dapat membaca allowedAssistants', async () => {
  await assertFails(getDoc(doc(dbFor(ASLAB_UID), 'allowedAssistants', `${ASLAB_UID}@example.com`)));
});

test('Asisten tetap dapat membaca labs, sessions, dan kelasnya', async () => {
  const db = dbFor(ASISTEN_UID);
  assert.equal((await assertSucceeds(getDoc(doc(db, 'labs', LAB_ID)))).exists(), true);
  assert.equal((await assertSucceeds(getDoc(doc(db, 'sessions', SESI_ID)))).exists(), true);
  assert.equal((await assertSucceeds(getDoc(doc(db, 'classes', KELAS_ID)))).exists(), true);
});

test('Asisten tidak dapat mengubah kelas, peserta, atau membuat/menghapus kelas secara langsung (P1-03)', async () => {
  const db = dbFor(ASISTEN_UID);
  await assertFails(updateDoc(doc(db, 'classes', KELAS_ID), { pesertaIds: [PRAKTIKAN_UID, PRAKTIKAN_LAIN_UID] }));
  await assertFails(updateDoc(doc(db, 'classes', KELAS_LAIN_ID), { pesertaIds: [PRAKTIKAN_LAIN_UID] }));
  await assertFails(setDoc(doc(db, 'classes', 'matkul-baru_A'), {
    namaKelas: 'A',
    kode: 'A',
    praktikum: 'Matkul Baru',
    praktikumId: 'matkul-baru',
    asistenId: ASISTEN_UID,
    asistenIds: [ASISTEN_UID],
    pesertaIds: [],
  }));
  await assertFails(updateDoc(doc(db, 'users', PRAKTIKAN_UID), { kelasIds: [KELAS_ID] }));
  assert.equal((await assertSucceeds(getDoc(doc(db, 'classes', KELAS_ID, 'peserta', PRAKTIKAN_UID)))).exists(), true);
});

test('Asisten tidak dapat memperbarui koordinat atau konfigurasi lab (P1-03)', async () => {
  const db = dbFor(ASISTEN_UID);
  await assertFails(updateDoc(doc(db, 'labs', LAB_ID), {
    lat: -7.04,
    lng: 110.44,
    radiusMeter: 100,
    diperbaruiOleh: ASISTEN_UID,
    diperbaruiPada: serverTimestamp(),
  }));
});

test('Asisten dapat menulis token sendiri tetapi tidak membaca atau menulis token pengguna lain (P1-04)', async () => {
  const db = dbFor(ASISTEN_UID);
  await assertSucceeds(setDoc(doc(db, 'pushTokens', ASISTEN_UID), {
    token: 'asisten-token-updated',
    platform: 'android',
    namaDevice: 'Pixel Test',
    email: `${ASISTEN_UID}@example.com`,
    diperbaruiPada: serverTimestamp(),
  }));
  assert.equal((await assertSucceeds(getDoc(doc(db, 'pushTokens', ASISTEN_UID)))).exists(), true);
  await assertFails(setDoc(doc(db, 'pushTokens', PRAKTIKAN_UID), {
    token: 'attempted-other-token',
    platform: 'android',
    namaDevice: 'Pixel Test',
    email: `${PRAKTIKAN_UID}@example.com`,
    diperbaruiPada: serverTimestamp(),
  }));
  await assertFails(getDoc(doc(db, 'pushTokens', PRAKTIKAN_UID)));
});

test('Asisten tidak dapat membaca profil praktikan/Aslab atau melakukan list users (P1-04)', async () => {
  const db = dbFor(ASISTEN_UID);
  assert.equal((await assertSucceeds(getDoc(doc(db, 'users', ASISTEN_UID)))).exists(), true);
  await assertFails(getDoc(doc(db, 'users', PRAKTIKAN_UID)));
  await assertFails(getDoc(doc(db, 'users', ASLAB_UID)));
  await assertFails(getDocs(collection(db, 'users')));
});

test('Asisten tidak dapat menulis notifikasi langsung ke kotak masuk pengguna lain (P1-04)', async () => {
  const asistenDb = dbFor(ASISTEN_UID);
  const notificationRef = doc(asistenDb, 'users', PRAKTIKAN_UID, 'notifications', 'from-asisten');
  await assertFails(setDoc(notificationRef, {
    judul: 'Pengumuman sesi',
    isi: 'Sesi praktikum diperbarui.',
    data: { layar: 'jadwal' },
    dibaca: false,
    penting: true,
    dibuatPada: serverTimestamp(),
  }));
});

test('Praktikan dan Asisten tidak dapat membuat dokumen lateFees palsu dari klien (P1-01)', async () => {
  const fakePayload = {
    sessionId: SESI_ID,
    userId: PRAKTIKAN_UID,
    status: 'unpaid',
    amount: 1,
    paymentOrderId: null,
    paidAt: null,
  };
  await assertFails(setDoc(doc(dbFor(PRAKTIKAN_UID), 'lateFees', `${SESI_ID}_${PRAKTIKAN_UID}`), fakePayload));
  await assertFails(setDoc(doc(dbFor(PRAKTIKAN_UID), 'lateFees', `${SESI_ID}_${PRAKTIKAN_LAIN_UID}`), {
    ...fakePayload,
    userId: PRAKTIKAN_LAIN_UID,
    amount: 0,
  }));
  await assertFails(setDoc(doc(dbFor(ASISTEN_UID), 'lateFees', `${SESI_ID}_${PRAKTIKAN_UID}`), fakePayload));
});

test('Klien tidak dapat menulis koleksi enrollments secara langsung (hanya backend Admin SDK)', async () => {
  const payload = {
    praktikumId: 'ppk',
    kelasId: KELAS_ID,
    userId: PRAKTIKAN_UID,
  };
  await assertFails(setDoc(doc(dbFor(PRAKTIKAN_UID), 'enrollments', `ppk_${PRAKTIKAN_UID}`), payload));
  await assertFails(setDoc(doc(dbFor(ASISTEN_UID), 'enrollments', `ppk_${PRAKTIKAN_UID}`), payload));
  await assertFails(setDoc(doc(dbFor(ASLAB_UID), 'enrollments', `ppk_${PRAKTIKAN_UID}`), payload));
});

test('Praktikan dapat membaca profil sendiri, kelas terdaftar, dan sessions', async () => {
  const db = dbFor(PRAKTIKAN_UID);
  assert.equal((await assertSucceeds(getDoc(doc(db, 'users', PRAKTIKAN_UID)))).exists(), true);
  assert.equal((await assertSucceeds(getDoc(doc(db, 'classes', KELAS_ID)))).exists(), true);
  assert.equal((await assertSucceeds(getDoc(doc(db, 'sessions', SESI_ID)))).exists(), true);
  await assertFails(getDoc(doc(db, 'classes', KELAS_LAIN_ID)));
});

test('Praktikan dapat membuat presensi sendiri saat seluruh syarat valid', async () => {
  const db = dbFor(PRAKTIKAN_UID);
  const ref = doc(db, 'attendances', ATTENDANCE_ID);
  await assertSucceeds(setDoc(ref, {
    sessionId: SESI_ID,
    kelasId: KELAS_ID,
    userId: PRAKTIKAN_UID,
    nama: 'Praktikan Satu',
    nim: '1234567890',
    waktuHadir: serverTimestamp(),
    kode: 'A1B2C',
    lokasi: { lat: -7.05, lng: 110.44 },
    akurasiMeter: 5,
    jarakMeter: 0,
  }));
  const snapshot = await assertSucceeds(getDoc(ref));
  assert.equal(snapshot.exists(), true);
  assert.equal(snapshot.data().userId, PRAKTIKAN_UID);
});

test('Presensi ditolak bila akurasi GPS lebih buruk dari 100 m atau jarakMeter tidak masuk akal', async () => {
  const db = dbFor(PRAKTIKAN_UID);
  const dasar = {
    sessionId: SESI_ID,
    kelasId: KELAS_ID,
    userId: PRAKTIKAN_UID,
    nama: 'Praktikan Satu',
    nim: '1234567890',
    waktuHadir: serverTimestamp(),
    kode: 'A1B2C',
    lokasi: { lat: -7.05, lng: 110.44 },
    akurasiMeter: 5,
    jarakMeter: 0,
  };
  const ref = doc(db, 'attendances', ATTENDANCE_ID);
  await assertFails(setDoc(ref, { ...dasar, akurasiMeter: 5000 }));
  await assertFails(setDoc(ref, { ...dasar, akurasiMeter: 101 }));
  await assertFails(setDoc(ref, { ...dasar, jarakMeter: 5000 }));
  await assertFails(setDoc(ref, { ...dasar, jarakMeter: -1 }));
  await assertSucceeds(setDoc(ref, { ...dasar, akurasiMeter: 100 }));
});

test('Praktikan tidak dapat membuat atau membaca attendance pengguna lain', async () => {
  const db = dbFor(PRAKTIKAN_UID);
  await assertFails(getDoc(doc(db, 'attendances', `${SESI_ID}_${PRAKTIKAN_LAIN_UID}`)));
  await assertFails(setDoc(doc(db, 'attendances', `${SESI_ID}_${PRAKTIKAN_LAIN_UID}`), {
    sessionId: SESI_ID,
    kelasId: KELAS_ID,
    userId: PRAKTIKAN_LAIN_UID,
    nama: 'Praktikan Dua',
    nim: '1234567891',
    waktuHadir: serverTimestamp(),
    kode: 'A1B2C',
    lokasi: { lat: -7.05, lng: 110.44 },
    akurasiMeter: 5,
    jarakMeter: 0,
  }));
});

test('Praktikan dapat membaca notifikasi sendiri dan menandainya dibaca', async () => {
  const db = dbFor(PRAKTIKAN_UID);
  const ref = doc(db, 'users', PRAKTIKAN_UID, 'notifications', 'notif-1');
  assert.equal((await assertSucceeds(getDoc(ref))).exists(), true);
  await assertSucceeds(updateDoc(ref, { dibaca: true }));
  assert.equal((await getDoc(ref)).data().dibaca, true);
  await assertFails(getDoc(doc(db, 'users', ASISTEN_UID, 'notifications', 'notif-1')));
  await assertSucceeds(setDoc(doc(db, 'users', PRAKTIKAN_UID, 'notifications', 'own-notif'), {
    judul: 'Pengingat',
    isi: 'Tes',
    dibaca: false,
    dibuatPada: serverTimestamp(),
  }));
});

test('Praktikan dapat menulis token sendiri tetapi tidak mengelola kelas', async () => {
  const db = dbFor(PRAKTIKAN_UID);
  await assertSucceeds(setDoc(doc(db, 'pushTokens', PRAKTIKAN_UID), {
    token: 'praktikan-token-updated',
    platform: 'android',
    namaDevice: 'Pixel Praktikan',
    email: `${PRAKTIKAN_UID}@example.com`,
    diperbaruiPada: serverTimestamp(),
  }));
  await assertFails(updateDoc(doc(db, 'classes', KELAS_ID), { pesertaIds: [PRAKTIKAN_UID] }));
});

test('Pengguna tanpa autentikasi tidak dapat membaca data terlindungi', async () => {
  const db = testEnv.unauthenticatedContext().firestore();
  await assertFails(getDoc(doc(db, 'users', ASLAB_UID)));
  await assertFails(getDoc(doc(db, 'labs', LAB_ID)));
  await assertFails(getDoc(doc(db, 'sessions', SESI_ID)));
});

// Satu sesi dibuka per asisten (openLocks) dan presensi manual vs izin diterima.
const SESI_BARU_ID = 'sesi-buka-baru';

async function seedSesiBelumDibuka(id, { kelasId = KELAS_ID, asistenId = ASISTEN_UID } = {}) {
  // Jam booking 00:00-23:59 WIB hari ini agar `dalamJamBooking` selalu terpenuhi saat tes dijalankan.
  const wib = new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'sessions', id), {
      praktikum: 'PPK',
      kelasId,
      asistenId,
      tanggal: wib,
      waktuMulai: '00:00',
      waktuSelesai: '23:59',
      ruangan: 'Lab AP',
      labKode: LAB_ID,
      slot: 1,
      status: 'belum_dibuka',
    });
  });
}

function bukaSesiBatch(db, sessionId, uids, { kelasId = KELAS_ID } = {}) {
  const batch = writeBatch(db);
  batch.update(doc(db, 'sessions', sessionId), { status: 'dibuka', openedAt: serverTimestamp() });
  for (const uid of uids) {
    batch.set(doc(db, 'openLocks', uid), {
      sessionId,
      kelasId,
      dibukaOleh: ASISTEN_UID,
      createdAt: serverTimestamp(),
    });
  }
  return batch;
}

test('Buka sesi tanpa kunci openLocks ditolak', async () => {
  await seedSesiBelumDibuka(SESI_BARU_ID);
  const db = dbFor(ASISTEN_UID);
  await assertFails(updateDoc(doc(db, 'sessions', SESI_BARU_ID), { status: 'dibuka', openedAt: serverTimestamp() }));
});

test('Buka sesi bersama kunci openLocks lolos', async () => {
  await seedSesiBelumDibuka(SESI_BARU_ID);
  await assertSucceeds(bukaSesiBatch(dbFor(ASISTEN_UID), SESI_BARU_ID, [ASISTEN_UID]).commit());
});

test('Asisten yang masih punya kunci tidak dapat membuka sesi kedua', async () => {
  await seedSesiBelumDibuka(SESI_BARU_ID);
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'openLocks', ASISTEN_UID), {
      sessionId: SESI_ID,
      kelasId: KELAS_ID,
      dibukaOleh: ASISTEN_UID,
      createdAt: Timestamp.now(),
    });
  });
  await assertFails(bukaSesiBatch(dbFor(ASISTEN_UID), SESI_BARU_ID, [ASISTEN_UID]).commit());
});

test('Kunci openLocks tidak bisa dibuat untuk sesi yang tidak dibuka dalam batch yang sama', async () => {
  await seedSesiBelumDibuka(SESI_BARU_ID);
  const db = dbFor(ASISTEN_UID);
  await assertFails(setDoc(doc(db, 'openLocks', ASISTEN_UID), {
    sessionId: SESI_BARU_ID,
    kelasId: KELAS_ID,
    dibukaOleh: ASISTEN_UID,
    createdAt: serverTimestamp(),
  }));
});

test('Kunci openLocks: tidak bisa diubah, tidak bisa di-list, dan tidak bisa dibuat Aslab/praktikan', async () => {
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'openLocks', ASISTEN_UID), {
      sessionId: SESI_ID,
      kelasId: KELAS_ID,
      dibukaOleh: ASISTEN_UID,
      createdAt: Timestamp.now(),
    });
  });
  const asisten = dbFor(ASISTEN_UID);
  await assertFails(getDocs(collection(asisten, 'openLocks')));
  await assertFails(updateDoc(doc(asisten, 'openLocks', ASISTEN_UID), { sessionId: 'lain' }));
  // Sesi masih dibuka -> kunci tidak boleh dihapus dari klien.
  await assertFails(deleteDoc(doc(asisten, 'openLocks', ASISTEN_UID)));
  await assertFails(setDoc(doc(dbFor(PRAKTIKAN_UID), 'openLocks', PRAKTIKAN_UID), {
    sessionId: SESI_ID, kelasId: KELAS_ID, dibukaOleh: PRAKTIKAN_UID, createdAt: serverTimestamp(),
  }));
});

test('Kunci yatim (sesi sudah ditutup) boleh dihapus pengampu kelas', async () => {
  await testEnv.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, 'sessions', 'sesi-tutup'), {
      praktikum: 'PPK', kelasId: KELAS_ID, asistenId: ASISTEN_UID, tanggal: '2026-01-03',
      waktuMulai: '08:00', waktuSelesai: '10:00', ruangan: 'Lab AP', labKode: LAB_ID, slot: 1, status: 'ditutup',
    });
    await setDoc(doc(db, 'openLocks', ASISTEN_UID), {
      sessionId: 'sesi-tutup', kelasId: KELAS_ID, dibukaOleh: ASISTEN_UID, createdAt: Timestamp.now(),
    });
  });
  await assertSucceeds(deleteDoc(doc(dbFor(ASISTEN_UID), 'openLocks', ASISTEN_UID)));
});

test('Presensi manual ditolak bila izin praktikan sudah diterima', async () => {
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'leaveRequests', ATTENDANCE_ID), {
      sessionId: SESI_ID, kelasId: KELAS_ID, asistenId: ASISTEN_UID, userId: PRAKTIKAN_UID, status: 'diterima',
    });
  });
  await assertFails(setDoc(doc(dbFor(ASISTEN_UID), 'attendances', ATTENDANCE_ID), {
    sessionId: SESI_ID,
    kelasId: KELAS_ID,
    userId: PRAKTIKAN_UID,
    nama: 'Praktikan Satu',
    nim: '1234567890',
    waktuHadir: serverTimestamp(),
    manual: true,
    dicatatOleh: ASISTEN_UID,
  }));
});

test('Presensi manual tetap lolos bila izin masih menunggu (izin ditolak otomatis di transaksi yang sama)', async () => {
  const db = dbFor(ASISTEN_UID);
  const batch = writeBatch(db);
  batch.update(doc(db, 'leaveRequests', ATTENDANCE_ID), {
    status: 'ditolak',
    catatanAsisten: 'Dibatalkan otomatis karena asisten mencatat kamu hadir pada sesi ini.',
  });
  batch.set(doc(db, 'attendances', ATTENDANCE_ID), {
    sessionId: SESI_ID,
    kelasId: KELAS_ID,
    userId: PRAKTIKAN_UID,
    nama: 'Praktikan Satu',
    nim: '1234567890',
    waktuHadir: serverTimestamp(),
    manual: true,
    dicatatOleh: ASISTEN_UID,
  });
  await assertSucceeds(batch.commit());
});
