// Helper validasi murni untuk perbaikan P1-01 (lateFees) dan P1-02 (distribusi legacy).
// Bebas dependensi firebase-admin agar dapat diuji langsung oleh Node test runner.

export const DEFAULT_GRACE_PERIOD_MINUTES = 15;
export const DEFAULT_LATE_FEE_AMOUNT = 5000;
export const LATE_FEE_CURRENCY = 'IDR' as const;

const POLA_SLUG_PRAKTIKUM = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const POLA_KELAS_ID = /^([a-z0-9]+(?:-[a-z0-9]+)*)_([A-E])$/;

export type LateCalculationServer = {
  valid: boolean;
  isLate: boolean;
  sessionStartMs: number;
  graceDeadlineMs: number;
  attendedAtMs: number;
  lateMinutes: number;
  minutesPastGrace: number;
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

export function formatLateFeeInvoiceNumber(sessionId: string, userId: string): string {
  const s = sessionId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8).toUpperCase() || 'SESI';
  const u = userId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 6).toUpperCase() || 'USER';
  return `INV-LF-${s}-${u}`;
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
}): { gracePeriodMinutes: number; amount: number } {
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

  return { gracePeriodMinutes, amount };
}

export function calculateLatenessServer(params: {
  tanggal: string;
  waktuMulai: string;
  attendedAtMs: number | null;
  gracePeriodMinutes: number;
}): LateCalculationServer {
  const sessionStartMs = waktuWibServer(params.tanggal, params.waktuMulai);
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
