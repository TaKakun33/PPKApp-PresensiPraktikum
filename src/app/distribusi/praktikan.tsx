// Route: Import akun praktikan (SRS-40). Isi layar: screens/ImportPraktikanScreen.tsx (Programmer 2).
// SEMENTARA dijaga role "asisten" karena role "aslab" (SRS-37) belum ada; PM menggantinya menjadi
// role="aslab". Service distribusi tetap menolak asisten di build rilis (hanya __DEV__ untuk uji),
// sesuai story Sprint 4: Asprak tidak berwenang mengelola distribusi.
import ImportPraktikanScreen from '../../screens/ImportPraktikanScreen';
import RoleGuard from '../../navigation/RoleGuard';

export default function Route() {
  return (
    <RoleGuard role="asisten">
      <ImportPraktikanScreen />
    </RoleGuard>
  );
}
