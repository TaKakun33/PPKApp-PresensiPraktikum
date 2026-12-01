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

test('Aslab tidak dapat membaca atau mengubah labs', async () => {
  const db = dbFor(ASLAB_UID);
  await assertFails(getDoc(doc(db, 'labs', LAB_ID)));
  await assertFails(getDocs(collection(db, 'labs')));
  await assertFails(updateDoc(doc(db, 'labs', LAB_ID), {
    lat: -7.04,
    lng: 110.44,
    radiusMeter: 100,
    diperbaruiOleh: ASLAB_UID,
    diperbaruiPada: serverTimestamp(),
  }));
});

test('Aslab tidak dapat membaca atau mengubah classes', async () => {
  const db = dbFor(ASLAB_UID);
  await assertFails(getDoc(doc(db, 'classes', KELAS_ID)));
  await assertFails(getDocs(collection(db, 'classes')));
  await assertFails(updateDoc(doc(db, 'classes', KELAS_ID), { pesertaIds: [PRAKTIKAN_UID] }));
});

test('Aslab tidak dapat membaca atau mengubah sessions', async () => {
  const db = dbFor(ASLAB_UID);
  await assertFails(getDoc(doc(db, 'sessions', SESI_ID)));
  await assertFails(getDocs(collection(db, 'sessions')));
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

test('Asisten dapat mengelola daftar peserta kelas yang diampu', async () => {
  const db = dbFor(ASISTEN_UID);
  const ref = doc(db, 'classes', KELAS_ID);
  await assertSucceeds(updateDoc(ref, { pesertaIds: [PRAKTIKAN_UID, PRAKTIKAN_LAIN_UID] }));
  assert.deepEqual((await getDoc(ref)).data().pesertaIds, [PRAKTIKAN_UID, PRAKTIKAN_LAIN_UID]);
});

test('Asisten tidak dapat mengelola kelas yang tidak diampu', async () => {
  await assertFails(updateDoc(doc(dbFor(ASISTEN_UID), 'classes', KELAS_LAIN_ID), {
    pesertaIds: [PRAKTIKAN_LAIN_UID],
  }));
});

test('Asisten dapat memperbarui koordinat lab dengan field yang diizinkan', async () => {
  const db = dbFor(ASISTEN_UID);
  await assertSucceeds(updateDoc(doc(db, 'labs', LAB_ID), {
    lat: -7.04,
    lng: 110.44,
    radiusMeter: 100,
    diperbaruiOleh: ASISTEN_UID,
    diperbaruiPada: serverTimestamp(),
  }));
  assert.equal((await getDoc(doc(db, 'labs', LAB_ID))).data().lat, -7.04);
});

test('Asisten dapat menulis token sendiri tetapi tidak token pengguna lain', async () => {
  const db = dbFor(ASISTEN_UID);
  await assertSucceeds(setDoc(doc(db, 'pushTokens', ASISTEN_UID), {
    token: 'asisten-token-updated',
    platform: 'android',
    diperbaruiPada: serverTimestamp(),
  }));
  await assertFails(setDoc(doc(db, 'pushTokens', PRAKTIKAN_UID), {
    token: 'attempted-other-token',
    platform: 'android',
    diperbaruiPada: serverTimestamp(),
  }));
  assert.equal((await getDoc(doc(db, 'pushTokens', PRAKTIKAN_UID))).exists(), true);
});

test('Asisten dapat mengirim notifikasi kepada pengguna lain', async () => {
  const asistenDb = dbFor(ASISTEN_UID);
  const notificationRef = doc(asistenDb, 'users', PRAKTIKAN_UID, 'notifications', 'from-asisten');
  await assertSucceeds(setDoc(notificationRef, {
    judul: 'Pengumuman sesi',
    isi: 'Sesi praktikum diperbarui.',
    data: { layar: 'jadwal' },
    dibaca: false,
    penting: true,
    dibuatPada: serverTimestamp(),
  }));
  const praktikanSnapshot = await assertSucceeds(getDoc(
    doc(dbFor(PRAKTIKAN_UID), 'users', PRAKTIKAN_UID, 'notifications', 'from-asisten'),
  ));
  assert.equal(praktikanSnapshot.exists(), true);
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
