// Hook umum agar TextInput apa pun di dalam ScrollView / FlatList tidak tertutup keyboard HP.
//
// Cara pakai (tanpa perlu mendaftarkan tiap field satu per satu):
//   const scrollKeyboard = useAutoScrollKeInput();
//   <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
//     <ScrollView {...scrollKeyboard}> ...form... </ScrollView>
//   </KeyboardAvoidingView>
//
// KeyboardAvoidingView mengecilkan area layar saat keyboard muncul (di Android edge-to-edge
// sistem tidak me-resize jendela sendiri). Hook ini menggulir isi ke atas jika bagian bawah
// input yang sedang fokus masih berada di balik keyboard.
import { useCallback, useEffect, useRef } from 'react';
import {
  Keyboard,
  TextInput,
  type KeyboardEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';

// ─── konstanta ────────────────────────────────────────────────────────────────

// Jeda agar layout sudah mengecil (keyboard selesai muncul) sebelum mengukur dan menggulir.
const JEDA_SCROLL_MS = 150;
// Jarak kosong antara bagian bawah input dan tepi atas keyboard.
const JARAK_DI_ATAS_KEYBOARD = 24;

// ─── tipe ─────────────────────────────────────────────────────────────────────

// Hanya method yang kita butuhkan. ScrollView punya scrollTo, FlatList punya scrollToOffset.
type KomponenScroll = {
  scrollTo?: (opsi: { y: number; animated: boolean }) => void;
  scrollToOffset?: (opsi: { offset: number; animated: boolean }) => void;
};

// ─── hook ─────────────────────────────────────────────────────────────────────

export function useAutoScrollKeInput() {
  const komponenScroll = useRef<KomponenScroll | null>(null);
  // Posisi gulir saat ini, diperbarui lewat onScroll.
  const offsetSaatIni = useRef(0);
  // Koordinat Y tepi atas keyboard di layar; null berarti keyboard sedang tertutup.
  const tepiAtasKeyboard = useRef<number | null>(null);
  const timerScroll = useRef<ReturnType<typeof setTimeout> | null>(null);

  /** Ukur input yang sedang fokus, lalu gulir jika bagian bawahnya tertutup keyboard. */
  const gulirKeInputFokus = useCallback(() => {
    const batasKeyboard = tepiAtasKeyboard.current;
    if (batasKeyboard === null) return;

    const inputFokus = TextInput.State.currentlyFocusedInput();
    if (!inputFokus) return;

    inputFokus.measureInWindow((_x, y, _lebar, tinggi) => {
      const bawahInput = y + tinggi;
      const batasAman = batasKeyboard - JARAK_DI_ATAS_KEYBOARD;
      const kelebihan = bawahInput - batasAman;
      if (kelebihan <= 0) return; // input sudah terlihat di atas keyboard

      const tujuan = offsetSaatIni.current + kelebihan;
      const target = komponenScroll.current;
      if (target?.scrollTo) {
        target.scrollTo({ y: tujuan, animated: true });
      } else if (target?.scrollToOffset) {
        target.scrollToOffset({ offset: tujuan, animated: true });
      }
    });
  }, []);

  /** Jadwalkan pengguliran setelah jeda singkat (menunggu layout selesai berubah). */
  const jadwalkanGulir = useCallback(() => {
    if (timerScroll.current) clearTimeout(timerScroll.current);
    timerScroll.current = setTimeout(gulirKeInputFokus, JEDA_SCROLL_MS);
  }, [gulirKeInputFokus]);

  useEffect(() => {
    const saatKeyboardMuncul = (e: KeyboardEvent) => {
      tepiAtasKeyboard.current = e.endCoordinates.screenY;
      jadwalkanGulir();
    };
    const saatKeyboardHilang = () => {
      tepiAtasKeyboard.current = null;
      if (timerScroll.current) clearTimeout(timerScroll.current);
    };

    const langgananMuncul = Keyboard.addListener('keyboardDidShow', saatKeyboardMuncul);
    const langgananHilang = Keyboard.addListener('keyboardDidHide', saatKeyboardHilang);

    return () => {
      langgananMuncul.remove();
      langgananHilang.remove();
      if (timerScroll.current) clearTimeout(timerScroll.current);
    };
  }, [jadwalkanGulir]);

  /** Catat posisi gulir terakhir. */
  const saatScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    offsetSaatIni.current = e.nativeEvent.contentOffset.y;
  };

  /**
   * Saat keyboard sudah terbuka lalu pengguna pindah ke input lain, keyboardDidShow tidak
   * dipicu lagi. Sentuhan selesai di dalam area scroll kita gunakan sebagai pemicu tambahan.
   */
  const saatSentuhSelesai = () => {
    if (tepiAtasKeyboard.current !== null) jadwalkanGulir();
  };

  /** Sebar (spread) ke ScrollView atau FlatList. */
  return {
    ref: (node: unknown) => {
      komponenScroll.current = node as KomponenScroll | null;
    },
    onScroll: saatScroll,
    scrollEventThrottle: 16,
    onTouchEndCapture: saatSentuhSelesai,
    keyboardShouldPersistTaps: 'handled' as const,
  };
}
