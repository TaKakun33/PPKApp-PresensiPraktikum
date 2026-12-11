import Ionicons from '@expo/vector-icons/Ionicons';
import { useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { type LayoutChangeEvent, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { STATUS_SESI } from '../lib/constants';
import type { Attendance, ClassDoc, LeaveRequest, Profile, Session } from '../lib/types';
import { subscribeClass, subscribePesertaKelas } from '../services/classService';
import { subscribeLateFeesForSession, type LateFeeInvoice } from '../services/lateFeeService';
import {
  labelTanggal,
  labelWaktu,
  sesiLupaDitutup,
  subscribeAttendances,
  subscribeLeaveRequestsForSession,
  subscribeSessions,
} from '../services/sessionService';
import EmptyState from '../components/EmptyState';
import LoadingState from '../components/LoadingState';
import ScreenHeader from '../components/ScreenHeader';
import StatusBadge from '../components/StatusBadge';
import { colors, font, layout, radius, text } from '../constants/theme';
import { useAuth } from '../context/AuthContext';
import {
  REKAP_LABEL,
  buildRekap,
  toDateFromValue,
  waktuSesiLewat,
} from '../utils/rekap';
import { formatRupiah } from '../utils/paymentFormat';
import { useNamaKelas } from '../hooks/useNamaKelas';

/**
 * Urutan pilihan sesi: yang masih berjalan di depan.
 * Dibuka -> Belum Dibuka (keduanya yang terdekat dulu) -> Ditutup (yang terbaru dulu).
 */
const BATAS_TAMPIL_REKAP = 5;
const PADDING_VERTIKAL_SCROLL = 2;
const TINGGI_AWAL_REKAP = 345;

const SESI_ORDER: Record<Session['status'], number> = {
  [STATUS_SESI.DIBUKA]: 0,
  [STATUS_SESI.BELUM]: 1,
  [STATUS_SESI.DITUTUP]: 2,
};

function urutkanSesiRekap(items: Session[]): Session[] {
  return [...items].sort((a, b) => {
    const grup = (SESI_ORDER[a.status] ?? 3) - (SESI_ORDER[b.status] ?? 3);
    if (grup !== 0) return grup;
    const waktu = `${a.tanggal} ${a.waktuMulai}`.localeCompare(`${b.tanggal} ${b.waktuMulai}`);
    return a.status === STATUS_SESI.DITUTUP ? -waktu : waktu;
  });
}

export default function RecapScreen() {
  const { sessionId: paramSessionId } = useLocalSearchParams<{ sessionId?: string }>();
  const { profile, role, loading: authLoading } = useAuth();
  const profileId = profile?.id;
  const { labelKelas } = useNamaKelas();
  const [sessionState, setSessionState] = useState<{
    profileId: string;
    sessions: Session[];
    loading: boolean;
    error: string | null;
  } | null>(null);
  const [manualSelection, setManualSelection] = useState<{
    param: string | undefined;
    sessionId: string;
  } | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [kelasState, setKelasState] = useState<{ kelasId: string; cls: ClassDoc | null } | null>(null);
  const [pesertaState, setPesertaState] = useState<{ key: string; items: Profile[] } | null>(null);
  const [izinAll, setIzinAll] = useState<LeaveRequest[]>([]);
  const [lateFeeState, setLateFeeState] = useState<{
    sessionId: string;
    items: LateFeeInvoice[];
  } | null>(null);
  const selectedSessionId =
    (manualSelection && manualSelection.param === paramSessionId
      ? manualSelection.sessionId
      : null) ??
    paramSessionId ??
    null;
  const [attendanceResult, setAttendanceResult] = useState<{
    sessionId: string;
    items: Attendance[];
    loading: boolean;
    error: string | null;
  } | null>(null);

  // Jam sekarang, diperbarui berkala supaya status "Tidak hadir" muncul saat waktu sesi habis.
  const [now, setNow] = useState(() => Date.now());
  const [tinggiRekap, setTinggiRekap] = useState<number | null>(null);

  const ukurKartuKelima = useCallback((event: LayoutChangeEvent) => {
    const { y, height } = event.nativeEvent.layout;
    // Ruang bawah setara padding vertikal agar border kartu ke-5 utuh dan kartu ke-6 tetap tersembunyi di balik gap (10dp).
    const tinggiPas = Math.ceil(y + height) + PADDING_VERTIKAL_SCROLL;
    setTinggiRekap((prev) => (prev === tinggiPas ? prev : tinggiPas));
  }, []);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!profile || role !== 'asisten') {
      return;
    }

    const unsubscribe = subscribeSessions(
      profile,
      (items) => {
        setSessionState({
          profileId: profile.id,
          sessions: urutkanSesiRekap(items),
          loading: false,
          error: null,
        });
      },
      (error) => {
        setSessionState({
          profileId: profile.id,
          sessions: [],
          loading: false,
          error: error.message || 'Gagal memuat sesi praktikum.',
        });
      }
    );

    return unsubscribe;
    // profile berganti objek tiap snapshot profil; cukup bergantung pada id & peran.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profileId, role]);

  const currentSessionState =
    sessionState && sessionState.profileId === profile?.id ? sessionState : null;
  const sessions = useMemo(
    () => currentSessionState?.sessions ?? [],
    [currentSessionState]
  );
  const isLoadingSessions =
    role === 'asisten' && (!currentSessionState || currentSessionState.loading);
  const loadError = currentSessionState?.error ?? null;

  const selectedSession = useMemo(
    () =>
      sessions.find((session) => session.id === selectedSessionId) ??
      sessions.find((session) => session.status === STATUS_SESI.DIBUKA) ??
      sessions[0] ??
      null,
    [sessions, selectedSessionId]
  );

  const selectedSessionKey = selectedSession?.id ?? null;

  useEffect(() => {
    if (!selectedSessionKey) {
      return;
    }

    let active = true;

    const unsubscribe = subscribeAttendances(
      selectedSessionKey,
      (items) => {
        const sorted = [...items].sort((a, b) => {
          const timeA = toDateFromValue(a.waktuHadir)?.getTime() ?? Number.MAX_SAFE_INTEGER;
          const timeB = toDateFromValue(b.waktuHadir)?.getTime() ?? Number.MAX_SAFE_INTEGER;
          return timeA - timeB;
        });
        if (active) {
          setAttendanceResult({
            sessionId: selectedSessionKey,
            items: sorted,
            loading: false,
            error: null,
          });
        }
      },
      (error) => {
        if (active) {
          setAttendanceResult({
            sessionId: selectedSessionKey,
            items: [],
            loading: false,
            error: error.message || 'Gagal memuat rekap kehadiran.',
          });
        }
      }
    );

    return () => {
      active = false;
      unsubscribe();
    };
  }, [selectedSessionKey]);

  const selectedKelasId = selectedSession?.kelasId ?? null;

  // Kelas sesi terpilih -> daftar peserta (untuk menghitung yang belum hadir).
  useEffect(() => {
    if (!selectedKelasId) return;
    return subscribeClass(
      selectedKelasId,
      (cls) => setKelasState({ kelasId: selectedKelasId, cls }),
      () => setKelasState({ kelasId: selectedKelasId, cls: null })
    );
  }, [selectedKelasId]);

  const kelasAktif =
    kelasState && kelasState.kelasId === selectedKelasId ? kelasState.cls : null;
  const pesertaIds = kelasAktif?.pesertaIds ?? [];
  const pesertaKey = `${selectedKelasId ?? ''}:${pesertaIds.join(',')}`;

  useEffect(() => {
    if (!selectedKelasId || pesertaIds.length === 0) return;
    return subscribePesertaKelas(
      selectedKelasId,
      (items) => setPesertaState({ key: pesertaKey, items }),
      () => setPesertaState({ key: pesertaKey, items: [] })
    );
    // pesertaKey sudah mewakili isi pesertaIds.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedKelasId, pesertaKey]);

  // Izin untuk sesi terpilih saja (yang dipakai hanya yang DITERIMA). Dulu membaca izin semua kelas asisten.
  useEffect(() => {
    if (!profileId || role !== 'asisten' || !selectedKelasId || !selectedSessionKey) {
      setIzinAll([]);
      return;
    }
    return subscribeLeaveRequestsForSession(selectedKelasId, selectedSessionKey, setIzinAll, () => setIzinAll([]));
  }, [profileId, role, selectedKelasId, selectedSessionKey]);

  useEffect(() => {
    if (!selectedSessionKey) return;
    return subscribeLateFeesForSession(
      selectedSessionKey,
      (items) => setLateFeeState({ sessionId: selectedSessionKey, items }),
      () => setLateFeeState({ sessionId: selectedSessionKey, items: [] }),
    );
  }, [selectedSessionKey]);

  const lateFees = useMemo(
    () => (lateFeeState && lateFeeState.sessionId === selectedSessionKey ? lateFeeState.items : []),
    [lateFeeState, selectedSessionKey],
  );

  const currentAttendanceResult =
    attendanceResult && attendanceResult.sessionId === selectedSessionKey
      ? attendanceResult
      : null;
  const attendances = useMemo(
    () => (selectedSessionKey ? currentAttendanceResult?.items ?? [] : []),
    [selectedSessionKey, currentAttendanceResult],
  );
  const isLoadingAttendances =
    !!selectedSessionKey &&
    (!currentAttendanceResult || currentAttendanceResult.loading);
  const attendanceError = currentAttendanceResult?.error ?? null;
  const pesertaItems = useMemo(
    () =>
      pesertaIds.length > 0 && pesertaState && pesertaState.key === pesertaKey
        ? pesertaState.items
        : [],
    [pesertaIds.length, pesertaState, pesertaKey],
  );
  const izinSesi = useMemo(
    () => izinAll.filter((l) => l.sessionId === selectedSessionKey),
    [izinAll, selectedSessionKey]
  );
  // "Tidak hadir" hanya berlaku untuk sesi yang sudah ditutup, atau yang sedang dibuka tetapi
  // waktu selesainya sudah lewat. Sesi Belum Dibuka tidak pernah menandai siapa pun tidak hadir.
  const sesiLupa = !!selectedSession && sesiLupaDitutup(selectedSession);
  const sesiSelesai =
    selectedSession?.status === STATUS_SESI.DITUTUP ||
    sesiLupa ||
    (selectedSession?.status === STATUS_SESI.DIBUKA && waktuSesiLewat(selectedSession, now));
  const attendanceRows = useMemo(
    () => buildRekap(pesertaItems, attendances, izinSesi, sesiSelesai, { session: selectedSession, lateFees }),
    [pesertaItems, attendances, izinSesi, sesiSelesai, selectedSession, lateFees]
  );
  const jumlah = {
    hadir: attendanceRows.filter((r) => r.status === 'hadir').length,
    terlambat: attendanceRows.filter((r) => r.status === 'hadir' && r.terlambat).length,
    izin: attendanceRows.filter((r) => r.status === 'izin').length,
    belum: attendanceRows.filter((r) => r.status === 'belum').length,
    tidak: attendanceRows.filter((r) => r.status === 'tidak').length,
  };

  if (authLoading) {
    return (
      <View style={styles.screen}>
        <ScreenHeader title="Rekap" />
        <View style={styles.state}>
          <LoadingState message="Memuat profil asisten..." />
        </View>
      </View>
    );
  }

  if (role !== 'asisten') {
    return (
      <View style={styles.screen}>
        <ScreenHeader title="Rekap" />
        <View style={styles.state}>
          <EmptyState
            icon="lock-closed-outline"
            title="Fitur khusus asisten"
            message="Pilih identitas asisten untuk melihat rekap kehadiran."
          />
        </View>
      </View>
    );
  }

  const pakaiFixScrollRekap = attendanceRows.length > BATAS_TAMPIL_REKAP;

  const renderBarisRekap = (
    item: (typeof attendanceRows)[number],
    onLayout?: (event: LayoutChangeEvent) => void,
  ) => (
    <View key={item.key} onLayout={onLayout} style={styles.attendanceCard}>
      <View style={styles.attendanceRow}>
        <View style={styles.studentBadge}>
          <Text style={styles.studentInitial}>{item.nama.trim().charAt(0).toUpperCase() || '?'}</Text>
        </View>
        <View style={styles.studentInfo}>
          <Text style={styles.studentName}>{item.nama}</Text>
          <Text style={styles.studentNim}>NIM: {item.nim || '—'}</Text>
        </View>
        <View style={styles.timeContainer}>
          <Text
            style={[
              styles.statusText,
              item.status === 'hadir' && styles.statusHadir,
              item.status === 'izin' && styles.statusIzin,
              item.status === 'tidak' && styles.statusTidak,
            ]}
          >
            {REKAP_LABEL[item.status]}
          </Text>
          {item.status === 'hadir' ? <Text style={styles.timeValue}>{item.waktuTampil}</Text> : null}
          {item.status === 'hadir' && item.terlambat ? (
            <Text style={styles.lateTag}>
              Terlambat · {item.telatMenit} mnt
              {item.dendaStatus === 'paid'
                ? ' (Denda lunas)'
                : item.dendaStatus === 'waived'
                  ? ' (Denda dibebaskan)'
                  : item.dendaStatus === 'unpaid' || item.dendaStatus === 'pending'
                    ? ' (Ada denda)'
                    : ''}
            </Text>
          ) : null}
          {item.status === 'tidak' && item.dendaStatus ? (
            <Text style={styles.alphaFeeTag}>
              {item.dendaStatus === 'paid'
                ? 'Denda alpha lunas'
                : item.dendaStatus === 'waived'
                  ? 'Denda dibebaskan'
                  : `Denda alpha · ${formatRupiah(item.dendaNominal ?? 15000)}`}
            </Text>
          ) : null}
          {item.status === 'hadir' && item.manual ? (
            <Text style={styles.manualTag}>Dicatat asisten</Text>
          ) : null}
        </View>
      </View>
    </View>
  );

  return (
    <View style={styles.screen}>
      <ScreenHeader title="Rekap" />
      <View style={styles.content}>
        <View style={styles.header}>
          <Text style={styles.subtitle}>Pilih sesi</Text>

          {loadError ? (
            <View style={[styles.feedback, styles.errorFeedback]}>
              <Text style={styles.feedbackText}>{loadError}</Text>
            </View>
          ) : null}

          {sessions.length > 0 ? (
            <View style={styles.dropdownWrap}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Pilih sesi rekap"
                accessibilityValue={{
                  text: selectedSession
                    ? `${selectedSession.praktikum}, ${labelKelas(selectedSession.kelasId)}`
                    : 'Belum dipilih',
                }}
                onPress={() => setPickerOpen(true)}
                style={({ pressed }) => [styles.dropdownButton, pressed && styles.optionPressed]}
              >
                <View style={styles.dropdownTextWrap}>
                  <Text style={styles.dropdownCaption}>Sesi / Kelas</Text>
                  <Text numberOfLines={1} style={styles.dropdownValue}>
                    {selectedSession
                      ? `${selectedSession.praktikum} · ${labelKelas(selectedSession.kelasId)} · ${labelTanggal(selectedSession.tanggal)}`
                      : 'Pilih sesi'}
                  </Text>
                </View>
                <Ionicons name="chevron-down" size={18} color={colors.text} />
              </Pressable>

              <Modal
                transparent
                animationType="fade"
                visible={pickerOpen}
                onRequestClose={() => setPickerOpen(false)}
              >
                <View style={styles.pickerBackdrop}>
                  <Pressable
                    style={styles.pickerBackdropPress}
                    onPress={() => setPickerOpen(false)}
                    accessibilityLabel="Tutup pilihan sesi"
                  />
                  <View style={styles.pickerCard}>
                    <Text style={styles.pickerTitle}>Pilih Sesi Rekap</Text>
                    <ScrollView style={styles.pickerList} showsVerticalScrollIndicator={false}>
                      {sessions.map((session) => {
                        const selected = session.id === selectedSession?.id;
                        return (
                          <Pressable
                            key={session.id}
                            accessibilityRole="menuitem"
                            accessibilityState={{ selected }}
                            accessibilityLabel={`${session.praktikum}, ${labelKelas(session.kelasId)}, ${session.tanggal}`}
                            onPress={() => {
                              setManualSelection({ param: paramSessionId, sessionId: session.id });
                              setPickerOpen(false);
                            }}
                            style={({ pressed }) => [
                              styles.pickerOption,
                              selected && styles.pickerOptionSelected,
                              pressed && styles.optionPressed,
                            ]}
                          >
                            <View style={styles.dropdownTextWrap}>
                              <Text
                                numberOfLines={2}
                                style={[
                                  styles.pickerOptionTitle,
                                  selected && styles.sessionOptionTitleSelected,
                                ]}
                              >
                                {session.praktikum}
                              </Text>
                              <Text
                                style={[
                                  styles.sessionOptionDetails,
                                  selected && styles.sessionOptionTitleSelected,
                                ]}
                              >
                                {labelKelas(session.kelasId)} · {labelTanggal(session.tanggal)}
                              </Text>
                            </View>
                            {selected ? <Ionicons name="checkmark" size={18} color={colors.primaryText} /> : null}
                          </Pressable>
                        );
                      })}
                    </ScrollView>
                  </View>
                </View>
              </Modal>
            </View>
          ) : null}

          {selectedSession ? (
            <View style={styles.selectedSessionCard}>
              <View style={styles.selectedSessionTop}>
                <View style={styles.selectedSessionInfo}>
                  <Text style={styles.selectedSessionTitle}>{selectedSession.praktikum}</Text>
                  <Text style={styles.selectedSessionDetails}>{labelKelas(selectedSession.kelasId)}</Text>
                </View>
                <StatusBadge status={sesiLupa ? STATUS_SESI.DITUTUP : selectedSession.status} />
              </View>
              <Text style={styles.selectedSessionDetails} numberOfLines={1}>
                {labelTanggal(selectedSession.tanggal)}, {labelWaktu(selectedSession)} · {selectedSession.ruangan}
              </Text>
              {!isLoadingAttendances && selectedSession.status !== STATUS_SESI.BELUM ? (
                <View style={styles.countContainer}>
                  <View style={styles.countItem}>
                    <Text style={styles.countValue}>{jumlah.hadir}</Text>
                    <Text style={styles.countLabel}>hadir</Text>
                  </View>
                  {jumlah.terlambat > 0 ? (
                    <View style={styles.countItem}>
                      <Text style={[styles.countValue, styles.countIzin]}>{jumlah.terlambat}</Text>
                      <Text style={styles.countLabel}>terlambat</Text>
                    </View>
                  ) : null}
                  <View style={styles.countItem}>
                    <Text style={[styles.countValue, styles.countIzin]}>{jumlah.izin}</Text>
                    <Text style={styles.countLabel}>izin</Text>
                  </View>
                  {sesiSelesai ? (
                    <View style={styles.countItem}>
                      <Text style={[styles.countValue, styles.countTidak]}>{jumlah.tidak}</Text>
                      <Text style={styles.countLabel}>tidak hadir</Text>
                    </View>
                  ) : (
                    <View style={styles.countItem}>
                      <Text style={[styles.countValue, styles.countBelum]}>{jumlah.belum}</Text>
                      <Text style={styles.countLabel}>belum hadir</Text>
                    </View>
                  )}
                </View>
              ) : null}
            </View>
          ) : null}
        </View>

        {attendanceRows.length === 0 ? (
          <View style={styles.emptyWrap}>
            {isLoadingSessions ? (
              <LoadingState message="Memuat sesi aktif..." />
            ) : sessions.length === 0 ? (
              <EmptyState
                icon="calendar-outline"
                title="Belum ada sesi yang ditugaskan"
                message="Sesi yang ditugaskan kepadamu akan muncul di sini."
              />
            ) : selectedSession?.status === STATUS_SESI.BELUM ? (
              <EmptyState
                icon="lock-closed-outline"
                title="Sesi belum dibuka"
                message="Rekap kehadiran tersedia setelah sesi dibuka."
              />
            ) : isLoadingAttendances ? (
              <LoadingState message="Memuat rekap kehadiran..." />
            ) : attendanceError ? (
              <EmptyState title="Tidak dapat memuat rekap" message={attendanceError} />
            ) : (
              <EmptyState
                icon="people-outline"
                title="Belum ada praktikan yang hadir"
                message="Daftar kehadiran untuk sesi ini masih kosong."
              />
            )}
          </View>
        ) : pakaiFixScrollRekap ? (
          <ScrollView
            key={selectedSessionKey ?? 'rekap'}
            style={[styles.rekapScroll, tinggiRekap !== null && { maxHeight: tinggiRekap }]}
            contentContainerStyle={styles.rekapScrollContent}
            showsVerticalScrollIndicator
          >
            {attendanceRows.map((item, index) =>
              renderBarisRekap(item, index === BATAS_TAMPIL_REKAP - 1 ? ukurKartuKelima : undefined),
            )}
          </ScrollView>
        ) : (
          <View style={styles.rekapList}>
            {attendanceRows.map((item) => renderBarisRekap(item))}
          </View>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  state: { flex: 1 },
  content: {
    flex: 1,
    paddingHorizontal: layout.screenPadding,
    paddingTop: 4,
    paddingBottom: 88,
    gap: 8,
  },
  header: { gap: 8 },
  subtitle: { fontSize: 15, fontFamily: font.bold, color: colors.heading },
  feedback: {
    padding: 10,
    borderWidth: 1,
    borderRadius: 14,
    backgroundColor: colors.card,
  },
  errorFeedback: { borderColor: colors.danger, backgroundColor: colors.dangerTint },
  feedbackText: { fontSize: 12, lineHeight: 17, fontFamily: font.medium, color: colors.text },
  optionPressed: { opacity: 0.8 },
  dropdownWrap: { gap: 6 },
  dropdownButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.input,
    backgroundColor: colors.card,
  },
  dropdownTextWrap: { flex: 1, gap: 2 },
  dropdownCaption: { fontSize: 11, fontFamily: font.semibold, color: colors.textSecondary },
  dropdownValue: { fontSize: 14, fontFamily: font.bold, color: colors.text },
  sessionOptionTitleSelected: { color: colors.primaryText },
  sessionOptionDetails: { fontSize: 12, fontFamily: font.medium, color: colors.textSecondary },
  pickerBackdrop: {
    flex: 1,
    justifyContent: 'center',
    padding: 24,
    backgroundColor: colors.overlay,
  },
  pickerBackdropPress: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
  pickerCard: {
    maxHeight: '75%',
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 12,
    borderRadius: radius.card,
    backgroundColor: colors.card,
  },
  pickerTitle: { fontSize: 16, fontFamily: font.bold, color: colors.text },
  pickerList: { marginTop: 8 },
  pickerOption: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 12,
    borderRadius: radius.input,
  },
  pickerOptionSelected: { backgroundColor: colors.tint },
  pickerOptionTitle: { fontSize: 13, fontFamily: font.bold, color: colors.text },
  selectedSessionCard: {
    paddingVertical: 11,
    paddingHorizontal: 14,
    gap: 4,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.card,
    backgroundColor: colors.card,
  },
  selectedSessionTop: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 10,
  },
  selectedSessionInfo: { flex: 1, gap: 2 },
  selectedSessionTitle: { fontSize: 15, fontFamily: font.bold, color: colors.text },
  selectedSessionDetails: { ...text.caption },
  countContainer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'baseline',
    columnGap: 18,
    rowGap: 4,
    marginTop: 2,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  countItem: { flexDirection: 'row', alignItems: 'baseline', gap: 5 },
  countIzin: { color: colors.warning },
  countBelum: { color: colors.textSecondary },
  countTidak: { color: colors.danger },
  statusText: { fontSize: 12, fontFamily: font.bold, color: colors.textSecondary, textAlign: 'right' },
  statusHadir: { color: colors.success },
  statusIzin: { color: colors.warning },
  statusTidak: { color: colors.danger },
  countValue: { fontSize: 20, fontFamily: font.extraBold, color: colors.secondaryText },
  countLabel: { fontSize: 12.5, fontFamily: font.semibold, color: colors.textSecondary },
  attendanceRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  attendanceCard: {
    gap: 8,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 16,
    backgroundColor: colors.card,
  },
  studentBadge: {
    width: 34,
    height: 34,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.tint,
  },
  studentInitial: { fontSize: 13, fontFamily: font.extraBold, color: colors.secondaryText },
  studentInfo: { flex: 1, gap: 1 },
  studentName: { fontSize: 13.5, lineHeight: 18, fontFamily: font.bold, color: colors.text },
  studentNim: { ...text.caption },
  timeContainer: { alignItems: 'flex-end', gap: 2 },
  timeLabel: { ...text.caption },
  lateTag: { fontSize: 10.5, fontFamily: font.bold, color: colors.warning, textAlign: 'right' },
  alphaFeeTag: { fontSize: 10.5, fontFamily: font.bold, color: colors.danger, textAlign: 'right' },
  manualTag: { fontSize: 10.5, fontFamily: font.semibold, color: colors.textSecondary, textAlign: 'right' },
  timeValue: { fontSize: 11.5, fontFamily: font.bold, color: colors.text, textAlign: 'right' },
  emptyWrap: { flex: 1 },
  rekapList: { gap: 8 },
  rekapScroll: {
    maxHeight: TINGGI_AWAL_REKAP,
    flexGrow: 0,
  },
  rekapScrollContent: {
    gap: 8,
    paddingVertical: PADDING_VERTIKAL_SCROLL,
  },
});
