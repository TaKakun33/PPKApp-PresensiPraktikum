// Penjaga route /distribusi/* (SRS-40 & SRS-41, Programmer 2).
// Story Sprint 4: distribusi praktikan & Asprak adalah wewenang Aslab; Asprak (role asisten) tidak berwenang.
// - Build rilis: hanya role "aslab" (role dari SRS-37).
// - Mode development (__DEV__): asisten juga diizinkan masuk untuk pengujian, karena firestore.rules
//   belum memberi Aslab izin membaca/menulis kelas. Service tetap memeriksa ulang (labDistributionService).
// Pengecekan login & pengalihan tetap memakai RoleGuard milik tim.
import type { ReactNode } from 'react';

import { useAuth } from '../../context/AuthContext';
import RoleGuard from '../../navigation/RoleGuard';

export default function GuardDistribusi({ children }: { children: ReactNode }) {
  const { state } = useAuth();
  const ujiAsisten = __DEV__ && state.status === 'authenticated' && state.profile.role === 'asisten';
  return <RoleGuard role={ujiAsisten ? 'asisten' : 'aslab'}>{children}</RoleGuard>;
}
