// FILE AKMAL (feat/auth-leave-ai) — SRS-12.
// Penjaga navigasi: belum login → /login; peran tidak cocok → dialihkan ke beranda perannya sendiri.
// `role` boleh dikosongkan untuk layar yang terbuka bagi kedua peran (mis. detail sesi): hanya cek login.
import { Redirect } from 'expo-router';
import type { ReactNode } from 'react';

import type { Role } from '../lib/constants';
import { useAuth } from '../context/AuthContext';
import ErrorState from '../components/ErrorState';
import AuthLoadingGate from './AuthLoadingGate';

export default function RoleGuard({ role, children }: { role?: Role; children: ReactNode }) {
  const { state } = useAuth();

  if (state.status === 'loading') return <AuthLoadingGate />;
  if (state.status === 'unauthenticated') return <Redirect href="/login" />;

  if (role && state.profile.role !== role) {
    if (state.profile.role === 'asisten') {
      return <Redirect href="/asisten/home" />;
    }
    if (state.profile.role === 'praktikan') {
      return <Redirect href="/praktikan/home" />;
    }
    // SRS-38/39 (Akmal): area Aslab dimulai dari Master Lab. Perlu persetujuan PM (file milik PM).
    if (state.profile.role === 'aslab') {
      return <Redirect href={'/aslab/labs' as never} />;
    }
    return <ErrorState message="Peran akun tidak dikenali atau tidak dapat mengakses halaman ini." />;
  }

  return <>{children}</>;
}
