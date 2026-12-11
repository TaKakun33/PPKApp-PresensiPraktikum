// Helper rekap kehadiran satu sesi, dipakai layar Rekap (hanya lihat) dan Presensi (ubah).
import { STATUS_IZIN } from '../lib/constants';
import type { Attendance, LeaveRequest, Profile, Session } from '../lib/types';
import { waktuWib } from '../services/jadwalService';
import {
  calculateLateness,
  DEFAULT_GRACE_PERIOD_MINUTES,
  type LateFeeEventType,
  type LateFeeInvoice,
  type LateFeeStatus,
} from '../services/lateFeeService';
import { formatTanggalJam } from './format';

export function toDateFromValue(value: unknown): Date | null {
  if (!value) return null;

  if (typeof value === 'string') {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  if (typeof value === 'number') {
    return new Date(value);
  }

  if (typeof value === 'object') {
    const maybeDate = value as { toDate?: () => Date; seconds?: number; nanoseconds?: number };
    if (typeof maybeDate.toDate === 'function') {
      return maybeDate.toDate();
    }

    if (typeof maybeDate.seconds === 'number') {
      return new Date(maybeDate.seconds * 1000);
    }
  }

  return null;
}

export function normalizeTimestamp(value: unknown): string {
  const date = toDateFromValue(value);
  if (!date) return '—';
  return formatTanggalJam(date.toISOString());
}

export type RekapStatus = 'hadir' | 'izin' | 'belum' | 'tidak';

export type RekapRow = {
  key: string;
  nama: string;
  nim: string;
  status: RekapStatus;
  waktuTampil: string;
  waktuMs: number;
  /** Presensi dicatat manual oleh asisten (bukan presensi sendiri oleh praktikan). */
  manual: boolean;
  /** Dokumen izin ajuan praktikan di sesi ini (status apa pun), atau null. */
  leave: LeaveRequest | null;
  /** True jika waktu hadir melampaui waktu sesi dibuka + grace period (dan tidak berizin diterima). */
  terlambat: boolean;
  /** Selisih menit melewati waktu sesi dibuka saat terlambat. */
  telatMenit: number;
  /** Status invoice denda dari koleksi `lateFees` jika tersedia. */
  dendaStatus: LateFeeStatus | null;
  dendaNominal: number | null;
  dendaJenis: LateFeeEventType | null;
};

export const REKAP_LABEL: Record<RekapStatus, string> = {
  hadir: 'Hadir',
  izin: 'Izin',
  belum: 'Belum hadir',
  tidak: 'Tidak hadir',
};

export const REKAP_ORDER: Record<RekapStatus, number> = { hadir: 0, izin: 1, belum: 2, tidak: 3 };

/** Sesi dianggap sudah lewat waktunya jika tanggal + waktuSelesai (WIB, apa pun zona waktu perangkat) sudah terlewati. */
export function waktuSesiLewat(session: Session | null, now: number): boolean {
  if (!session) return false;
  const tgl = /^(\d{4})-(\d{2})-(\d{2})$/.exec(session.tanggal ?? '');
  const jam = /^(\d{1,2}):(\d{2})$/.exec((session.waktuSelesai ?? '').replace('.', ':'));
  if (!tgl || !jam) return false;
  const akhir = waktuWib(session.tanggal, `${jam[1]}:${jam[2]}`);
  return now >= akhir;
}

export type BuildRekapOptions = {
  session?: Pick<Session, 'tanggal' | 'waktuMulai' | 'openedAt'> | null;
  gracePeriodMinutes?: number;
  lateFees?: LateFeeInvoice[];
};

function hitungInfoTelat(
  att: Attendance | undefined,
  izinDiterima: boolean,
  invoice: LateFeeInvoice | undefined,
  options?: BuildRekapOptions,
): {
  terlambat: boolean;
  telatMenit: number;
  dendaStatus: LateFeeStatus | null;
  dendaNominal: number | null;
  dendaJenis: LateFeeEventType | null;
} {
  if (izinDiterima) {
    return { terlambat: false, telatMenit: 0, dendaStatus: null, dendaNominal: null, dendaJenis: null };
  }
  if (!att) {
    if (invoice && invoice.eventType === 'absent_alpha') {
      return {
        terlambat: false,
        telatMenit: 0,
        dendaStatus: invoice.status,
        dendaNominal: invoice.amount,
        dendaJenis: 'absent_alpha',
      };
    }
    return { terlambat: false, telatMenit: 0, dendaStatus: null, dendaNominal: null, dendaJenis: null };
  }
  if (invoice) {
    return {
      terlambat: invoice.eventType !== 'absent_alpha',
      telatMenit: invoice.lateMinutes,
      dendaStatus: invoice.status,
      dendaNominal: invoice.amount,
      dendaJenis: invoice.eventType,
    };
  }
  const sesi = options?.session;
  if (!sesi?.tanggal || !sesi?.waktuMulai) {
    return { terlambat: false, telatMenit: 0, dendaStatus: null, dendaNominal: null, dendaJenis: null };
  }
  const calc = calculateLateness({
    tanggal: sesi.tanggal,
    waktuMulai: sesi.waktuMulai,
    attendedAt: att.waktuHadir,
    openedAt: sesi.openedAt,
    gracePeriodMinutes: options?.gracePeriodMinutes ?? DEFAULT_GRACE_PERIOD_MINUTES,
  });
  return {
    terlambat: calc.valid && calc.isLate,
    telatMenit: calc.valid && calc.isLate ? calc.lateMinutes : 0,
    dendaStatus: null,
    dendaNominal: null,
    dendaJenis: null,
  };
}

/**
 * Gabungkan peserta kelas + presensi + izin menjadi satu daftar rekap.
 * Prioritas status: Hadir > Izin (hanya yang DITERIMA) > Tidak hadir (sesi selesai) > Belum hadir.
 * "Tidak hadir" tidak disimpan di database; ia hanya hasil perhitungan saat sesi sudah ditutup atau
 * waktunya lewat dan praktikan tidak punya presensi maupun izin diterima.
 * Praktikan yang tidak ada di daftar peserta tetap tampil jika sudah presensi.
 */
export function buildRekap(
  peserta: Profile[],
  attendances: Attendance[],
  izinSesi: LeaveRequest[],
  sesiSelesai: boolean,
  options?: BuildRekapOptions,
): RekapRow[] {
  const hadirByUser = new Map(attendances.map((a) => [a.userId, a]));
  const izinByUser = new Map(izinSesi.map((l) => [l.userId, l]));
  const invoiceByUser = new Map((options?.lateFees ?? []).map((inv) => [inv.userId, inv]));
  const rows = new Map<string, RekapRow>();

  for (const p of peserta) {
    const att = hadirByUser.get(p.id);
    const leave = izinByUser.get(p.id) ?? null;
    const waktu = att ? toDateFromValue(att.waktuHadir) : null;
    const izinDiterima = leave?.status === STATUS_IZIN.DITERIMA;
    const infoTelat = hitungInfoTelat(att, izinDiterima, invoiceByUser.get(p.id), options);
    rows.set(p.id, {
      key: p.id,
      nama: p.nama,
      nim: p.nim ?? '',
      status: att ? 'hadir' : izinDiterima ? 'izin' : sesiSelesai ? 'tidak' : 'belum',
      waktuTampil: att ? (att.waktuHadir == null ? 'Menunggu sinkronisasi...' : normalizeTimestamp(att.waktuHadir)) : '—',
      waktuMs: waktu?.getTime() ?? Number.MAX_SAFE_INTEGER,
      manual: att?.manual === true,
      leave,
      ...infoTelat,
    });
  }

  for (const att of attendances) {
    if (rows.has(att.userId)) continue;
    const leave = izinByUser.get(att.userId) ?? null;
    const izinDiterima = leave?.status === STATUS_IZIN.DITERIMA;
    const waktu = toDateFromValue(att.waktuHadir);
    const infoTelat = hitungInfoTelat(att, izinDiterima, invoiceByUser.get(att.userId), options);
    rows.set(att.userId, {
      key: att.userId,
      nama: att.nama || '(tanpa nama)',
      nim: att.nim ?? '',
      status: 'hadir',
      waktuTampil: att.waktuHadir == null ? 'Menunggu sinkronisasi...' : normalizeTimestamp(att.waktuHadir),
      waktuMs: waktu?.getTime() ?? Number.MAX_SAFE_INTEGER,
      manual: att.manual === true,
      leave,
      ...infoTelat,
    });
  }

  return [...rows.values()].sort(
    (a, b) =>
      REKAP_ORDER[a.status] - REKAP_ORDER[b.status] ||
      (a.status === 'hadir' ? a.waktuMs - b.waktuMs : a.nama.localeCompare(b.nama))
  );
}
