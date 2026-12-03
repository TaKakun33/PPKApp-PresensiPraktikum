// Penjaga route /distribusi/* (SRS-40 & SRS-41, Programmer 2).
// Story Sprint 4: distribusi praktikan & Asprak adalah wewenang Aslab; Asprak (role asisten) tidak berwenang.
// Hanya role "aslab". Backend /api/distribusi/* juga menolak selain Aslab, jadi ini hanya penjaga tampilan.
// Pengecekan login & pengalihan tetap memakai RoleGuard milik tim.
import type { ReactNode } from 'react';

import RoleGuard from '../../navigation/RoleGuard';

export default function GuardDistribusi({ children }: { children: ReactNode }) {
  return <RoleGuard role="aslab">{children}</RoleGuard>;
}
