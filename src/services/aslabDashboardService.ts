/**
 * Layanan Dashboard Aslab (SRS-42).
 *
 * Seluruh metrik ditarik secara dinamis dan real-time dari koleksi Firestore
 * (`labs`, `classes`, `sessions`, dan `lateFees`) tanpa data statis/duplikasi koleksi,
 * serta hanya menampilkan data dalam cakupan lab milik Aslab yang sedang login.
 */
import {
  collection,
  onSnapshot,
  query,
  where,
  type DocumentData,
  type FirestoreError,
  type QueryDocumentSnapshot,
} from '@react-native-firebase/firestore';

import { STATUS_SESI } from '../lib/constants';
import { db } from '../lib/firebase';
import type { ClassDoc, Lab, Profile, Session } from '../lib/types';
import {
  hitungAktivitasLab,
  koordinatValid,
  sesiMilikLab,
  tambahHari,
  tanggalWibDari,
  type Koordinat,
} from '../utils/aktivitasLab';
import { asistenIdsKelas, labelKelas, pesanFirestore } from './classService';
import { waktuWib } from './jadwalService';
import { subscribeLateFeesSejak, type LateFeeInvoice } from './lateFeeService';
import { sesiLupaDitutup } from './sessionService';

export type FilterWaktuDashboard = 'hari' | 'minggu' | 'bulan';

export type RentangWaktuDashboard = {
  filter: FilterWaktuDashboard;
  dari: string;
  sampai: string;
  label: string;
};

export type ScopedLab = Lab & {
  koordinat: Koordinat | null;
  radiusMeter: number | null;
  aslabIds: string[];
};

export type DashboardSessionItem = {
  session: Session;
  labKode: string;
  labNama: string;
  kelasNama: string;
  terlewat: boolean;
};

export type LabStatusItem = {
  lab: ScopedLab;
  statusPraktikum: 'berlangsung' | 'terjadwal' | 'kosong';
  sesiBerlangsung: DashboardSessionItem | null;
  sesiBerikutnya: DashboardSessionItem | null;
  jumlahSesiPeriode: number;
  jumlahRiwayatPeriode: number;
  jumlahPraktikan: number;
};

export type RingkasanDenda = {
  totalKejadian: number;
  totalNominal: number;
  belumLunasCount: number;
  belumLunasNominal: number;
  lunasCount: number;
  lunasNominal: number;
  dibebaskanCount: number;
  daftarTerbaru: LateFeeInvoice[];
  /** True bila koleksi denda belum bisa dibaca (mis. rules belum diaktifkan). */
  aksesTerbatas: boolean;
};

export type AslabDashboardData = {
  rentang: RentangWaktuDashboard;
  /** True bila profil atau dokumen lab memiliki konfigurasi penugasan lab untuk Aslab. */
  cakupanTerkonfigurasi: boolean;
  jumlahLab: number;
  jumlahPraktikan: number;
  statusPerLab: LabStatusItem[];
  sesiBerjalan: DashboardSessionItem[];
  sesiBerikutnya: DashboardSessionItem[];
  riwayatKegiatan: DashboardSessionItem[];
  ringkasanDenda: RingkasanDenda;
};

type ProfileWithLabScope = Profile & {
  labKode?: unknown;
  labCodes?: unknown;
  labIds?: unknown;
  assignedLabCodes?: unknown;
  labs?: unknown;
};

type LabDocRaw = Partial<Lab> & {
  lat?: unknown;
  lng?: unknown;
  radiusMeter?: unknown;
  aslabId?: unknown;
  aslabIds?: unknown;
  koordinatorId?: unknown;
  penanggungJawabId?: unknown;
};

type ClassDocWithLab = ClassDoc & {
  labKode?: unknown;
};

const WIB_OFFSET_MS = 7 * 3600 * 1000;

function extractStringList(value: unknown): string[] {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed ? [trimmed] : [];
  }
  if (Array.isArray(value)) {
    return value
      .filter((v): v is string => typeof v === 'string')
      .map((v) => v.trim())
      .filter(Boolean);
  }
  return [];
}

/**
 * Hitung rentang tanggal WIB ("TTTT-BB-HH") untuk filter Hari, Minggu, atau Bulan.
 */
export function rentangTanggalFilter(
  filter: FilterWaktuDashboard,
  sekarangMs: number = Date.now(),
): RentangWaktuDashboard {
  const hariIni = tanggalWibDari(sekarangMs);

  if (filter === 'hari') {
    return {
      filter,
      dari: hariIni,
      sampai: hariIni,
      label: 'Hari Ini',
    };
  }

  if (filter === 'minggu') {
    const wibDate = new Date(sekarangMs + WIB_OFFSET_MS);
    const dayOfWeek = wibDate.getUTCDay(); // 0 = Minggu, 1 = Senin, ..., 6 = Sabtu
    const offsetKeSenin = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
    const senin = tambahHari(hariIni, offsetKeSenin);
    const minggu = tambahHari(senin, 6);
    return {
      filter,
      dari: senin,
      sampai: minggu,
      label: 'Minggu Ini',
    };
  }

  const [tahunStr, bulanStr] = hariIni.split('-');
  const tahun = Number(tahunStr);
  const bulan = Number(bulanStr);
  const lastDay = new Date(Date.UTC(tahun, bulan, 0)).getUTCDate();
  return {
    filter,
    dari: `${tahunStr}-${bulanStr}-01`,
    sampai: `${tahunStr}-${bulanStr}-${String(lastDay).padStart(2, '0')}`,
    label: 'Bulan Ini',
  };
}

function mapScopedLab(d: QueryDocumentSnapshot): ScopedLab {
  const data = (d.data() ?? {}) as LabDocRaw & DocumentData;
  const aslabSet = new Set<string>([
    ...extractStringList(data.aslabIds),
    ...extractStringList(data.aslabId),
    ...extractStringList(data.koordinatorId),
    ...extractStringList(data.penanggungJawabId),
  ]);

  return {
    kode: d.id,
    nama: typeof data.nama === 'string' && data.nama.trim() ? data.nama.trim() : `Lab ${d.id}`,
    kapasitas: Number(data.kapasitas ?? 0) || 0,
    koordinat: koordinatValid(data.lat, data.lng)
      ? { lat: data.lat as number, lng: data.lng as number }
      : null,
    radiusMeter:
      typeof data.radiusMeter === 'number' && Number.isFinite(data.radiusMeter)
        ? data.radiusMeter
        : null,
    aslabIds: [...aslabSet],
  };
}

function mapClassDoc(d: QueryDocumentSnapshot): ClassDocWithLab {
  const raw = (d.data() ?? {}) as Partial<ClassDocWithLab>;
  return {
    id: d.id,
    namaKelas: raw.namaKelas ?? '',
    praktikum: raw.praktikum ?? '',
    asistenId: raw.asistenId ?? '',
    asistenIds: asistenIdsKelas(raw),
    pesertaIds: Array.isArray(raw.pesertaIds) ? raw.pesertaIds : [],
    kode: raw.kode,
    praktikumId: raw.praktikumId,
    labKode: typeof raw.labKode === 'string' ? raw.labKode : undefined,
  };
}

function mapSessionDoc(d: QueryDocumentSnapshot): Session | null {
  const raw = (d.data() ?? {}) as Partial<Session>;
  if (
    typeof raw.tanggal !== 'string' ||
    typeof raw.waktuMulai !== 'string' ||
    typeof raw.waktuSelesai !== 'string'
  ) {
    return null;
  }
  return {
    id: d.id,
    praktikum: raw.praktikum ?? '',
    kelasId: raw.kelasId ?? '',
    asistenId: raw.asistenId ?? '',
    tanggal: raw.tanggal,
    waktuMulai: raw.waktuMulai,
    waktuSelesai: raw.waktuSelesai,
    ruangan: raw.ruangan ?? '',
    status: raw.status ?? STATUS_SESI.BELUM,
    labKode: raw.labKode,
    slot: raw.slot,
  };
}

/**
 * Tentukan lab yang berada dalam cakupan Aslab yang sedang login.
 * Memeriksa penugasan pada dokumen `users/{uid}` maupun dokumen `labs/{kode}`.
 */
export function resolveScopedLabs(
  allLabs: ScopedLab[],
  profile: Profile,
): { labs: ScopedLab[]; configured: boolean } {
  const p = profile as ProfileWithLabScope;
  const profileHasScopeField =
    p.labKode !== undefined ||
    p.labCodes !== undefined ||
    p.labIds !== undefined ||
    p.assignedLabCodes !== undefined ||
    p.labs !== undefined;

  const profileLabCodes = new Set<string>([
    ...extractStringList(p.labKode),
    ...extractStringList(p.labCodes),
    ...extractStringList(p.labIds),
    ...extractStringList(p.assignedLabCodes),
    ...extractStringList(p.labs),
  ]);

  const anyLabHasAslab = allLabs.some((lab) => lab.aslabIds.length > 0);
  const configured = profileHasScopeField || anyLabHasAslab;

  const labs = allLabs
    .filter((lab) => profileLabCodes.has(lab.kode) || lab.aslabIds.includes(profile.id))
    .sort((a, b) => a.kode.length - b.kode.length || a.kode.localeCompare(b.kode));

  return { labs, configured };
}

function dalamRentang(tanggal: string, rentang: RentangWaktuDashboard): boolean {
  return tanggal >= rentang.dari && tanggal <= rentang.sampai;
}

function urutSesiNaik(a: Session, b: Session): number {
  return `${a.tanggal} ${a.waktuMulai}`.localeCompare(`${b.tanggal} ${b.waktuMulai}`);
}

function urutSesiTurun(a: Session, b: Session): number {
  return urutSesiNaik(b, a);
}

/**
 * Fungsi murni untuk menghitung seluruh metrik Dashboard Aslab dari snapshot koleksi Firestore.
 */
export function buildAslabDashboardData(params: {
  profile: Profile;
  allLabs: ScopedLab[];
  allClasses: ClassDocWithLab[];
  allSessions: Session[];
  allLateFees: LateFeeInvoice[];
  lateFeesRestricted: boolean;
  filter: FilterWaktuDashboard;
  sekarangMs?: number;
}): AslabDashboardData {
  const {
    profile,
    allLabs,
    allClasses,
    allSessions,
    allLateFees,
    lateFeesRestricted,
    filter,
    sekarangMs = Date.now(),
  } = params;

  const rentang = rentangTanggalFilter(filter, sekarangMs);
  const { labs: scopedLabs, configured: cakupanTerkonfigurasi } = resolveScopedLabs(allLabs, profile);

  const kelasById = new Map(allClasses.map((c) => [c.id, c]));
  const namaKelas = (kelasId: string): string => {
    const cls = kelasById.get(kelasId);
    return cls ? `${cls.praktikum} • ${labelKelas(cls)}` : 'Kelas';
  };

  // Petakan setiap sesi ke lab dalam cakupan Aslab.
  const findLabForSession = (sesi: Session): ScopedLab | undefined =>
    scopedLabs.find((lab) => sesiMilikLab(sesi, lab));

  const scopedSessions: { session: Session; lab: ScopedLab }[] = [];
  for (const session of allSessions) {
    const lab = findLabForSession(session);
    if (lab) scopedSessions.push({ session, lab });
  }

  const scopedSessionIds = new Set(scopedSessions.map((x) => x.session.id));
  const scopedLabCodes = new Set(scopedLabs.map((l) => l.kode));

  // Sesi dalam rentang filter waktu yang dipilih.
  const sessionsInRange = scopedSessions.filter(({ session }) =>
    dalamRentang(session.tanggal, rentang),
  );

  // Kumpulkan praktikan unik dari kelas yang terkait dengan lab Aslab.
  // Mengutamakan kelas yang memiliki sesi pada rentang waktu terpilih atau memiliki field labKode di cakupan lab;
  // jika belum ada sesi pada rentang pendek (mis. Hari), tetap hitung kelas yang pernah terjadwal di lab cakupan.
  const collectPraktikanIds = (items: { session: Session; lab: ScopedLab }[]): Set<string> => {
    const kelasIds = new Set(items.map((x) => x.session.kelasId));
    const peserta = new Set<string>();
    for (const cls of allClasses) {
      const clsLabMatch = typeof cls.labKode === 'string' && scopedLabCodes.has(cls.labKode);
      if (kelasIds.has(cls.id) || clsLabMatch) {
        cls.pesertaIds.forEach((uid) => peserta.add(uid));
      }
    }
    return peserta;
  };

  const praktikanPeriode = collectPraktikanIds(sessionsInRange);
  const praktikanTotalCakupan =
    praktikanPeriode.size > 0 ? praktikanPeriode : collectPraktikanIds(scopedSessions);

  const toDashboardItem = (
    session: Session,
    lab: ScopedLab,
    terlewat = false,
  ): DashboardSessionItem => ({
    session,
    labKode: lab.kode,
    labNama: lab.nama,
    kelasNama: namaKelas(session.kelasId),
    terlewat,
  });

  const statusPerLab: LabStatusItem[] = scopedLabs.map((lab) => {
    const labAllSessions = scopedSessions
      .filter((x) => x.lab.kode === lab.kode)
      .map((x) => x.session);
    const labRangeSessions = sessionsInRange
      .filter((x) => x.lab.kode === lab.kode)
      .map((x) => x.session);

    const aktivitas = hitungAktivitasLab(labAllSessions, lab, sekarangMs);
    const berlangsung = aktivitas.berlangsung ? toDashboardItem(aktivitas.berlangsung, lab) : null;
    const berikutnyaSesi = aktivitas.berikutnya.find((s) => dalamRentang(s.tanggal, rentang))
      ?? aktivitas.berikutnya[0]
      ?? null;
    const berikutnya = berikutnyaSesi ? toDashboardItem(berikutnyaSesi, lab) : null;

    const jumlahRiwayatPeriode = labRangeSessions.filter((s) => {
      const selesai = waktuWib(s.tanggal, s.waktuSelesai);
      return (
        s.status === STATUS_SESI.DITUTUP ||
        sesiLupaDitutup(s, sekarangMs) ||
        (s.status === STATUS_SESI.BELUM && !Number.isNaN(selesai) && sekarangMs >= selesai)
      );
    }).length;

    const labClassIds = new Set(labAllSessions.map((s) => s.kelasId));
    const labPraktikan = new Set<string>();
    for (const cls of allClasses) {
      const clsLabMatch = typeof cls.labKode === 'string' && cls.labKode === lab.kode;
      if (labClassIds.has(cls.id) || clsLabMatch) {
        cls.pesertaIds.forEach((uid) => labPraktikan.add(uid));
      }
    }

    const statusPraktikum: LabStatusItem['statusPraktikum'] = berlangsung
      ? 'berlangsung'
      : berikutnya
        ? 'terjadwal'
        : 'kosong';

    return {
      lab,
      statusPraktikum,
      sesiBerlangsung: berlangsung,
      sesiBerikutnya: berikutnya,
      jumlahSesiPeriode: labRangeSessions.length,
      jumlahRiwayatPeriode,
      jumlahPraktikan: labPraktikan.size,
    };
  });

  // Sesi berjalan: sesi yang sedang berlangsung di setiap lab (atau berstatus dibuka & belum lupa ditutup).
  const berjalanMap = new Map<string, DashboardSessionItem>();
  for (const item of statusPerLab) {
    if (item.sesiBerlangsung && dalamRentang(item.sesiBerlangsung.session.tanggal, rentang)) {
      berjalanMap.set(item.sesiBerlangsung.session.id, item.sesiBerlangsung);
    }
  }
  for (const { session, lab } of sessionsInRange) {
    if (session.status === STATUS_SESI.DIBUKA && !sesiLupaDitutup(session, sekarangMs)) {
      berjalanMap.set(session.id, toDashboardItem(session, lab));
    }
  }
  const sesiBerjalan = [...berjalanMap.values()].sort((a, b) => urutSesiNaik(a.session, b.session));

  // Sesi berikutnya: sesi belum dibuka dalam rentang filter yang jam mulainya masih di masa depan.
  const sesiBerikutnya = sessionsInRange
    .filter(({ session }) => {
      if (session.status !== STATUS_SESI.BELUM) return false;
      const mulai = waktuWib(session.tanggal, session.waktuMulai);
      return !Number.isNaN(mulai) && mulai > sekarangMs;
    })
    .sort((a, b) => urutSesiNaik(a.session, b.session))
    .map(({ session, lab }) => toDashboardItem(session, lab));

  // Riwayat kegiatan praktikum dalam rentang filter waktu.
  const riwayatKegiatan = sessionsInRange
    .map(({ session, lab }) => {
      const selesai = waktuWib(session.tanggal, session.waktuSelesai);
      const lupa = sesiLupaDitutup(session, sekarangMs);
      const terlewat =
        session.status === STATUS_SESI.BELUM && !Number.isNaN(selesai) && sekarangMs >= selesai;
      const selesaiAtauTutup = session.status === STATUS_SESI.DITUTUP || lupa;
      if (!selesaiAtauTutup && !terlewat) return null;
      return toDashboardItem(session, lab, terlewat);
    })
    .filter((item): item is DashboardSessionItem => item !== null)
    .sort((a, b) => urutSesiTurun(a.session, b.session));

  // Ringkasan denda dalam cakupan lab Aslab dan rentang waktu filter.
  const scopedInvoices = allLateFees
    .filter((inv) => {
      const inLabScope =
        (inv.labKode && scopedLabCodes.has(inv.labKode)) || scopedSessionIds.has(inv.sessionId);
      if (!inLabScope) return false;
      return inv.tanggalSesi ? dalamRentang(inv.tanggalSesi, rentang) : true;
    })
    .sort((a, b) => b.attendedAtMs - a.attendedAtMs);

  let totalNominal = 0;
  let belumLunasCount = 0;
  let belumLunasNominal = 0;
  let lunasCount = 0;
  let lunasNominal = 0;
  let dibebaskanCount = 0;

  for (const inv of scopedInvoices) {
    totalNominal += inv.amount;
    if (inv.status === 'paid') {
      lunasCount += 1;
      lunasNominal += inv.amount;
    } else if (inv.status === 'waived') {
      dibebaskanCount += 1;
    } else {
      belumLunasCount += 1;
      belumLunasNominal += inv.amount;
    }
  }

  return {
    rentang,
    cakupanTerkonfigurasi,
    jumlahLab: scopedLabs.length,
    jumlahPraktikan: praktikanTotalCakupan.size,
    statusPerLab,
    sesiBerjalan,
    sesiBerikutnya,
    riwayatKegiatan,
    ringkasanDenda: {
      totalKejadian: scopedInvoices.length,
      totalNominal,
      belumLunasCount,
      belumLunasNominal,
      lunasCount,
      lunasNominal,
      dibebaskanCount,
      daftarTerbaru: scopedInvoices.slice(0, 10),
      aksesTerbatas: lateFeesRestricted,
    },
  };
}

export type AslabRawSnapshot = {
  labs: ScopedLab[];
  classes: ClassDocWithLab[];
  sessions: Session[];
  lateFees: LateFeeInvoice[];
  lateFeesRestricted: boolean;
};

/** Hari ke depan (dari akhir bulan ini) yang ikut dibaca agar kartu "sesi berikutnya" tetap terisi. */
const HARI_KE_DEPAN_DASHBOARD = 14;

/**
 * Jendela data dashboard: awal bulan ini s.d. akhir bulan ini + 14 hari. Filter terluas di layar adalah
 * "Bulan Ini", jadi semua tampilan tetap lengkap, tetapi sesi & denda semester lama tidak dibaca lagi.
 */
export function jendelaDataDashboard(sekarangMs: number = Date.now()): { dari: string; sampai: string } {
  const { dari, sampai } = rentangTanggalFilter('bulan', sekarangMs);
  return { dari, sampai: tambahHari(sampai, HARI_KE_DEPAN_DASHBOARD) };
}

/**
 * Subscribe real-time ke `labs`, `classes` (kecil, seluruhnya), serta `sessions` dan `lateFees` yang
 * dibatasi jendela bulan berjalan (lihat jendelaDataDashboard). Mengembalikan fungsi unsubscribe gabungan.
 */
export function subscribeAslabDashboardSource(
  onData: (raw: AslabRawSnapshot) => void,
  onError?: (message: string) => void,
): () => void {
  let labs: ScopedLab[] | null = null;
  let classes: ClassDocWithLab[] | null = null;
  let sessions: Session[] | null = null;
  let lateFees: LateFeeInvoice[] = [];
  let lateFeesRestricted = false;
  let lateFeesReady = false;

  const emitIfReady = () => {
    if (labs !== null && classes !== null && sessions !== null && lateFeesReady) {
      onData({ labs, classes, sessions, lateFees, lateFeesRestricted });
    }
  };

  const handleCoreError = (err: FirestoreError, fallback: string) => {
    onError?.(pesanFirestore(err, fallback));
  };

  const unsubLabs = onSnapshot(
    collection(db, 'labs'),
    (snap) => {
      labs = snap.docs.map(mapScopedLab);
      emitIfReady();
    },
    (err: FirestoreError) => handleCoreError(err, 'Gagal memuat data lab.'),
  );

  const unsubClasses = onSnapshot(
    collection(db, 'classes'),
    (snap) => {
      classes = snap.docs.map(mapClassDoc);
      emitIfReady();
    },
    (err: FirestoreError) => handleCoreError(err, 'Gagal memuat data kelas.'),
  );

  const jendela = jendelaDataDashboard();

  const unsubSessions = onSnapshot(
    query(collection(db, 'sessions'), where('tanggal', '>=', jendela.dari), where('tanggal', '<=', jendela.sampai)),
    (snap) => {
      sessions = snap.docs.map(mapSessionDoc).filter((s): s is Session => s !== null);
      emitIfReady();
    },
    (err: FirestoreError) => handleCoreError(err, 'Gagal memuat data sesi praktikum.'),
  );

  const unsubLateFees = subscribeLateFeesSejak(
    jendela.dari,
    (items) => {
      lateFees = items;
      lateFeesRestricted = false;
      lateFeesReady = true;
      emitIfReady();
    },
    () => {
      // Rules `lateFees` mungkin belum diaktifkan pada integrasi awal; dashboard tetap jalan.
      lateFees = [];
      lateFeesRestricted = true;
      lateFeesReady = true;
      emitIfReady();
    },
  );

  return () => {
    unsubLabs();
    unsubClasses();
    unsubSessions();
    unsubLateFees();
  };
}
