// Helper validasi murni untuk keamanan P1/P2 (lateFees, distribusi kelas, cakupan Aslab, bentrok jadwal).
// Bebas dependensi firebase-admin agar dapat diuji langsung oleh Node test runner.

export const DEFAULT_GRACE_PERIOD_MINUTES = 15;
export const DEFAULT_LATE_FEE_AMOUNT = 5000;
export const DEFAULT_ALPHA_FEE_AMOUNT = 15000;
export const LATE_FEE_CURRENCY = 'IDR' as const;

export type LateFeeEventType = 'late_attendance' | 'absent_alpha';
export type LateFeeAttendanceStatus = 'hadir' | 'alpha';

export const POLA_SLUG_PRAKTIKUM = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** Mendukung format kode kelas fleksibel: A–Z maupun A1–Z9 (mencakup A–E dan roster A1–F2). */
export const POLA_KODE_KELAS = /^[A-Z][0-9]?$/;
export const POLA_KELAS_ID = /^([a-z0-9]+(?:-[a-z0-9]+)*)_([A-Z][0-9]?)$/;

export type LateCalculationServer = {
  valid: boolean;
  isLate: boolean;
  sessionStartMs: number;
  graceDeadlineMs: number;
  attendedAtMs: number;
  lateMinutes: number;
  minutesPastGrace: number;
};

export type BookingSlotRingkas = {
  kelasId: string;
  tanggal: string;
  slot: number;
};

/** Sama persis dengan slugPraktikum() di aplikasi (src/services/classService.ts). */
export function slugPraktikum(praktikum: string): string {
  return praktikum
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 60)
    .replace(/^-+|-+$/g, '');
}

export function normalisasiKodeKelas(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim().toUpperCase() : '';
}

export function kodeKelasValid(raw: unknown): boolean {
  return POLA_KODE_KELAS.test(normalisasiKodeKelas(raw));
}

/** Tanggal hari ini (YYYY-MM-DD) menurut zona waktu WIB (UTC+7). */
export function hariIniWibServer(nowMs: number = Date.now()): string {
  return new Date(nowMs + 7 * 3600 * 1000).toISOString().slice(0, 10);
}

/** Normalisasi daftar pengampu kelas dengan fallback field legacy `asistenId`. */
export function asistenIdsFromClassData(data: Record<string, unknown> | undefined): string[] {
  if (!data) return [];
  const raw = data.asistenIds;
  if (Array.isArray(raw)) {
    const clean = raw.filter((id): id is string => typeof id === 'string' && id.trim().length > 0);
    if (clean.length > 0) return clean;
  }
  const legacy = typeof data.asistenId === 'string' ? data.asistenId.trim() : '';
  return legacy ? [legacy] : [];
}

/**
 * Ambil identitas mata kuliah (`praktikumId`) secara tepercaya untuk mencegah perpindahan lintas matkul
 * pada dokumen kelas legacy yang belum menyimpan field `praktikumId`.
 * Mengembalikan null bila identitas mata kuliah tidak dapat dipastikan.
 */
export function resolvePraktikumIdKelas(
  kelasId: string,
  data: Record<string, unknown> | undefined,
): string | null {
  const rawId = typeof data?.praktikumId === 'string' ? data.praktikumId.trim() : '';
  if (rawId && POLA_SLUG_PRAKTIKUM.test(rawId)) {
    return rawId;
  }

  const matchId = POLA_KELAS_ID.exec(kelasId.trim());
  const slugDariDocId = matchId?.[1] ?? null;

  const rawNama = typeof data?.praktikum === 'string' ? data.praktikum.trim() : '';
  const slugDariNama = rawNama ? slugPraktikum(rawNama) : '';

  if (slugDariNama && slugDariDocId) {
    return slugDariNama === slugDariDocId ? slugDariDocId : null;
  }
  if (slugDariDocId) {
    return slugDariDocId;
  }
  return null;
}

/**
 * Normalisasi daftar slug mata kuliah tanggung jawab Aslab (`users.praktikumIds` / `labs.mataKuliahIds`).
 * Mendukung wildcard eksplisit `'*'` hanya jika ditetapkan secara sengaja oleh admin/koordinator.
 */
export function normalisasiCakupanMatkulAslab(rawList: unknown): string[] {
  if (!Array.isArray(rawList)) return [];
  const hasil = new Set<string>();
  for (const item of rawList) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed) continue;
    if (trimmed === '*') {
      hasil.add('*');
      continue;
    }
    const slug = POLA_SLUG_PRAKTIKUM.test(trimmed) ? trimmed : slugPraktikum(trimmed);
    if (slug) hasil.add(slug);
  }
  return [...hasil];
}

/** True jika Aslab memiliki cakupan wewenang untuk mata kuliah `praktikumSlug`. */
export function aslabBerwenangAtasMatkul(scopeSlugs: string[], praktikumSlug: string): boolean {
  if (!praktikumSlug || scopeSlugs.length === 0) return false;
  if (scopeSlugs.includes('*')) return true;
  return scopeSlugs.includes(praktikumSlug);
}

/** Ambil daftar kode lab yang ditugaskan ke profil Aslab (selaras dengan aslabDashboardService). */
export function extractLabCodesFromProfile(profilData: Record<string, unknown> | undefined): string[] {
  if (!profilData) return [];
  const rawFields = [
    profilData.labCodes,
    profilData.labIds,
    profilData.assignedLabCodes,
    profilData.labs,
    profilData.labKode,
  ];
  const hasil = new Set<string>();
  for (const field of rawFields) {
    if (typeof field === 'string' && field.trim()) {
      hasil.add(field.trim().toUpperCase());
    } else if (Array.isArray(field)) {
      for (const item of field) {
        if (typeof item === 'string' && item.trim()) {
          hasil.add(item.trim().toUpperCase());
        }
      }
    }
  }
  return [...hasil];
}

/** ID dokumen deterministik untuk menegakkan aturan 1 praktikan = 1 kelas per mata kuliah. */
export function enrollmentDocId(praktikumId: string, userId: string): string {
  return `${praktikumId}_${userId}`;
}

/**
 * Temukan jadwal bentrok pertama antara booking kelas target dan booking kelas-kelas lain
 * untuk tanggal >= `hariIni` (WIB). Mengembalikan booking kelas lain yang bentrok atau null.
 */
export function cariSlotBentrok(
  targetBookings: BookingSlotRingkas[],
  otherBookings: BookingSlotRingkas[],
  hariIni: string = hariIniWibServer(),
): BookingSlotRingkas | null {
  const targetKeys = new Set(
    targetBookings
      .filter((b) => b.tanggal >= hariIni)
      .map((b) => `${b.tanggal}_${b.slot}`),
  );
  if (targetKeys.size === 0) return null;

  for (const b of otherBookings) {
    if (b.tanggal >= hariIni && targetKeys.has(`${b.tanggal}_${b.slot}`)) {
      return b;
    }
  }
  return null;
}

export function formatLateFeeInvoiceNumber(
  sessionId: string,
  userId: string,
  eventType: LateFeeEventType = 'late_attendance',
): string {
  const s = sessionId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8).toUpperCase() || 'SESI';
  const u = userId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 6).toUpperCase() || 'USER';
  const prefix = eventType === 'absent_alpha' ? 'INV-AF' : 'INV-LF';
  return `${prefix}-${s}-${u}`;
}

export function waktuWibServer(tanggal: string, jam: string): number {
  const [y, m, d] = tanggal.split('-').map(Number);
  const [h, mnt] = jam.split(':').map(Number);
  if (
    !Number.isFinite(y) ||
    !Number.isFinite(m) ||
    !Number.isFinite(d) ||
    !Number.isFinite(h) ||
    !Number.isFinite(mnt)
  ) {
    return Number.NaN;
  }
  return Date.UTC(y, m - 1, d, h - 7, mnt);
}

export function resolveTrustedLateFeeConfig(sources: {
  labGraceMenit?: unknown;
  sessionGracePeriodMinutes?: unknown;
  settingsGracePeriodMinutes?: unknown;
  settingsAmount?: unknown;
  settingsAlphaAmount?: unknown;
}): { gracePeriodMinutes: number; amount: number; alphaAmount: number } {
  const pickGrace = (val: unknown): number | null => {
    if (typeof val === 'number' && Number.isFinite(val) && val >= 0 && val <= 120) {
      return Math.round(val);
    }
    return null;
  };

  const gracePeriodMinutes =
    pickGrace(sources.labGraceMenit) ??
    pickGrace(sources.sessionGracePeriodMinutes) ??
    pickGrace(sources.settingsGracePeriodMinutes) ??
    DEFAULT_GRACE_PERIOD_MINUTES;

  const rawAmount = sources.settingsAmount;
  const amount =
    typeof rawAmount === 'number' && Number.isFinite(rawAmount) && rawAmount >= 1000
      ? Math.round(rawAmount)
      : DEFAULT_LATE_FEE_AMOUNT;

  const rawAlphaAmount = sources.settingsAlphaAmount;
  const alphaAmount =
    typeof rawAlphaAmount === 'number' && Number.isFinite(rawAlphaAmount) && rawAlphaAmount >= 1000
      ? Math.round(rawAlphaAmount)
      : DEFAULT_ALPHA_FEE_AMOUNT;

  return { gracePeriodMinutes, amount, alphaAmount };
}

/**
 * Menentukan apakah praktikan tanpa presensi pada suatu sesi dikenai denda alpha:
 * - Sesi belum ditutup atau praktikan sudah hadir -> `'skip'`
 * - Izin berstatus `'diterima'` -> `'exempt_excused'` (bebas denda)
 * - Izin berstatus `'menunggu'` -> `'pending_leave'` (tunggu keputusan asisten; bila nanti ditolak baru kena denda)
 * - Tidak mengajukan izin atau izin `'ditolak'` -> `'create'` (denda alpha Rp 15.000)
 */
export function shouldCreateAlphaFeeServer(params: {
  sessionClosed: boolean;
  hasAttendance: boolean;
  leaveStatus?: string | null;
}): 'create' | 'exempt_excused' | 'pending_leave' | 'skip' {
  if (!params.sessionClosed || params.hasAttendance) return 'skip';
  const status = (params.leaveStatus ?? '').trim().toLowerCase();
  if (status === 'diterima') return 'exempt_excused';
  if (status === 'menunggu') return 'pending_leave';
  return 'create';
}

/**
 * Titik mulai hitung keterlambatan = saat sesi DIBUKA asisten (`openedAt`, waktu server).
 * Sesi tidak bisa dibuka sebelum jam jadwal, jadi dipakai max(jadwal, openedAt) supaya aman.
 * Jika `openedAt` belum ada (data lama), kembali memakai jam jadwal sesi.
 */
export function titikMulaiTerlambatServer(jadwalMs: number, openedAtMs?: number | null): number {
  if (typeof openedAtMs !== 'number' || !Number.isFinite(openedAtMs)) return jadwalMs;
  if (Number.isNaN(jadwalMs)) return openedAtMs;
  return Math.max(jadwalMs, openedAtMs);
}

export function calculateLatenessServer(params: {
  tanggal: string;
  waktuMulai: string;
  attendedAtMs: number | null;
  gracePeriodMinutes: number;
  /** Waktu sesi dibuka (ms). Timer denda dimulai dari sini, bukan dari jadwal. */
  openedAtMs?: number | null;
}): LateCalculationServer {
  const sessionStartMs = titikMulaiTerlambatServer(
    waktuWibServer(params.tanggal, params.waktuMulai),
    params.openedAtMs,
  );
  const attendedAtMs = params.attendedAtMs;
  if (Number.isNaN(sessionStartMs) || attendedAtMs === null) {
    return {
      valid: false,
      isLate: false,
      sessionStartMs: Number.isNaN(sessionStartMs) ? 0 : sessionStartMs,
      graceDeadlineMs: 0,
      attendedAtMs: attendedAtMs ?? 0,
      lateMinutes: 0,
      minutesPastGrace: 0,
    };
  }

  const graceDeadlineMs = sessionStartMs + params.gracePeriodMinutes * 60_000;
  const isLate = attendedAtMs > graceDeadlineMs;
  const lateMinutes = Math.max(0, Math.floor((attendedAtMs - sessionStartMs) / 60_000));
  const minutesPastGrace = isLate
    ? Math.max(1, Math.ceil((attendedAtMs - graceDeadlineMs) / 60_000))
    : 0;

  return {
    valid: true,
    isLate,
    sessionStartMs,
    graceDeadlineMs,
    attendedAtMs,
    lateMinutes,
    minutesPastGrace,
  };
}
