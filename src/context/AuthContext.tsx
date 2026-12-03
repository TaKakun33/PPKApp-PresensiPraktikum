// FILE AKMAL (feat/auth-leave-ai) — SRS-11 & SRS-12. Sebelumnya stub PM.
// Firebase Auth + profil real-time dari Firestore (`users/{uid}`).
// Ekspor: AuthProvider (dibungkus di _layout.tsx), useAuth() (dipakai semua layar).
// Dokumen profil: { nama, email, role: "aslab"|"asisten"|"praktikan", nim?, kelasIds?, createdAt }.
//
// Perubahan dari stub PM:
//  - Ada register() (profil dibuat saat registrasi, bukan manual oleh admin).
//  - Profil dibaca lewat listener (bukan sekali), jadi perubahan kelasIds langsung terbawa.
//  - Pengguna yang baru mendaftar tidak lagi dikeluarkan karena profilnya belum sempat tertulis.
//  - Offline tidak langsung dianggap "profil hilang": data cache dipakai. Jika profil belum terbaca dalam
//    10 detik, pengguna TIDAK dikeluarkan: `profileError` diisi (layar menampilkan "Coba lagi" / "Keluar")
//    dan listener tetap hidup, jadi profil termuat otomatis begitu koneksi kembali.
//  - Logout menghentikan listener profil dan melepas layar lebih dulu, baru memanggil Firebase signOut,
//    sehingga tidak ada kilatan error permission-denied dari listener yang masih aktif.
import { onAuthStateChanged } from '@react-native-firebase/auth';
import React, { createContext, ReactNode, useContext, useEffect, useRef, useState } from 'react';

import { auth } from '../lib/firebase';
import type { Profile } from '../lib/types';
import {
  getAuthErrorMessage,
  isRegistering,
  registerUser,
  signInUser,
  signOutUser,
  subscribeProfile,
  type RegisterInput,
} from '../services/authService';

type AuthState =
  | { status: 'loading' }
  | { status: 'unauthenticated' }
  | { status: 'authenticated'; profile: Profile };

type AuthContextValue = {
  state: AuthState;
  // Shortcut helpers — aman dipanggil kapan pun (tidak perlu cek state dulu).
  profile: Profile | null;
  role: Profile['role'] | null;
  loading: boolean;
  authError: string | null;
  /** Terisi bila pengguna sudah login tetapi profilnya belum bisa dimuat (mis. offline). Bukan alasan untuk logout. */
  profileError: string | null;
  retryProfile: () => void;
  // Actions. Error dilempar ke pemanggil; layar yang menampilkan pesannya.
  signIn: (email: string, password: string) => Promise<void>;
  register: (input: RegisterInput) => Promise<void>;
  signOut: () => Promise<void>;
  clearAuthError: () => void;
};

const AuthContext = createContext<AuthContextValue | null>(null);

// Batas tunggu profil pertama kali (jika offline dan belum ada cache).
const PROFILE_TIMEOUT_MS = 10000;

function isValidProfileData(
  data: Omit<Profile, 'id'>,
  authEmail: string | null,
): boolean {
  if (
    typeof data.nama !== 'string'
    || data.nama.trim().length < 3
    || data.nama.length > 100
    || typeof data.email !== 'string'
    || data.email.trim().length === 0
  ) {
    return false;
  }

  if (authEmail && data.email.trim().toLowerCase() !== authEmail.trim().toLowerCase()) {
    return false;
  }

  if (data.role === 'praktikan') {
    return (
      typeof data.nim === 'string'
      && /^[0-9]{5,20}$/.test(data.nim)
      && (
        data.kelasIds === undefined
        || (
          Array.isArray(data.kelasIds)
          && data.kelasIds.every((kelasId) => typeof kelasId === 'string')
        )
      )
    );
  }

  return data.role === 'aslab' || data.role === 'asisten';
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ status: 'loading' });
  const [authError, setAuthError] = useState<string | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [retryKey, setRetryKey] = useState(0);
  // Menghentikan listener profil dari luar effect (dipakai signOut).
  const stopProfileRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    let unsubscribeProfile: (() => void) | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const clearTimer = () => {
      if (timer) clearTimeout(timer);
      timer = null;
    };
    const stopProfile = () => {
      unsubscribeProfile?.();
      unsubscribeProfile = null;
      clearTimer();
    };
    // Profil tidak lengkap atau tidak valid. Tetap terautentikasi di Firebase, tetapi jangan beri
    // akses aplikasi. Listener tetap hidup agar profil yang diperbaiki admin segera terbaca.
    const markProfileUnavailable = (message: string) => {
      clearTimer();
      setAuthError(null);
      setProfileError(message);
      setState({ status: 'loading' });
    };
    const failProfile = (message: string) => {
      markProfileUnavailable(message);
    };

    stopProfileRef.current = stopProfile;

    const unsubscribeAuth = onAuthStateChanged(auth, (firebaseUser) => {
      stopProfile();
      setProfileError(null);

      if (!firebaseUser) {
        setState({ status: 'unauthenticated' });
        return;
      }

      setState({ status: 'loading' });

      // Saat registrasi, proses registrasi punya batas waktunya sendiri.
      if (!isRegistering()) {
        // Jangan logout: pengguna mungkin hanya sedang offline. Listener tetap hidup dan akan
        // mengisi profil sendiri begitu koneksi kembali.
        timer = setTimeout(
          () =>
            setProfileError(
              'Profil belum bisa dimuat. Periksa koneksi internet; profil akan dimuat otomatis saat koneksi kembali.',
            ),
          PROFILE_TIMEOUT_MS,
        );
      }

      unsubscribeProfile = subscribeProfile(
        firebaseUser.uid,
        (snap) => {
          if (!snap.exists) {
            if (isRegistering()) return; // profil sedang ditulis oleh register()
            if (snap.fromCache) return; // mungkin hanya belum sampai dari server; timer yang menjaga
            markProfileUnavailable(
              'Profil pengguna belum tersedia. Hubungi administrator untuk melengkapi provisioning profil akun ini.',
            );
            return;
          }

          const data = snap.data;
          if (!data || !isValidProfileData(data, firebaseUser.email)) {
            markProfileUnavailable('Profil atau peran akun tidak valid. Hubungi administrator untuk memperbaikinya.');
            return;
          }

          // Akun ditangguhkan Aslab: keluarkan segera (juga untuk sesi yang sedang terbuka).
          if (data.suspended === true) {
            stopProfile();
            setProfileError(null);
            setState({ status: 'unauthenticated' });
            setAuthError('Akun kamu ditangguhkan oleh Aslab. Hubungi Aslab untuk mengaktifkannya kembali.');
            signOutUser().catch(() => {});
            return;
          }

          clearTimer();
          setAuthError(null);
          setProfileError(null);
          setState({ status: 'authenticated', profile: { id: firebaseUser.uid, ...data } });
        },
        (err) => failProfile(getAuthErrorMessage(err, 'Gagal memuat profil pengguna.')),
      );
    });

    return () => {
      unsubscribeAuth();
      stopProfile();
      stopProfileRef.current = null;
    };
  }, [retryKey]);

  const retryProfile = () => {
    setProfileError(null);
    setRetryKey((k) => k + 1);
  };

  const signIn = async (email: string, password: string) => {
    setAuthError(null);
    await signInUser(email, password);
    // State diperbarui otomatis oleh onAuthStateChanged.
  };

  const register = async (input: RegisterInput) => {
    setAuthError(null);
    await registerUser(input);
    // State menjadi "authenticated" otomatis begitu dokumen profil terbaca.
  };

  const signOut = async () => {
    setAuthError(null);
    setProfileError(null);
    const previous = state;
    // 1) Hentikan listener profil milik context ini (tanpa ini ia menerima permission-denied setelah logout).
    stopProfileRef.current?.();
    // 2) Ubah state dulu: RoleGuard mengalihkan ke Login sehingga layar (beserta listener Firestore-nya) dilepas.
    setState({ status: 'unauthenticated' });
    await new Promise<void>((resolve) => setTimeout(resolve, 150));
    // 3) Baru keluar dari Firebase.
    try {
      await signOutUser();
    } catch (e) {
      // Gagal keluar: pulihkan sesi dan pasang ulang listener.
      setState(previous);
      setRetryKey((k) => k + 1);
      throw e;
    }
  };

  const value: AuthContextValue = {
    state,
    profile: state.status === 'authenticated' ? state.profile : null,
    role: state.status === 'authenticated' ? state.profile.role : null,
    loading: state.status === 'loading',
    authError,
    profileError,
    retryProfile,
    signIn,
    register,
    signOut,
    clearAuthError: () => setAuthError(null),
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth harus dipakai di dalam <AuthProvider>');
  return ctx;
}
