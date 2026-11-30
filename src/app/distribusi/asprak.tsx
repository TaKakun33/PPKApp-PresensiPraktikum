// Route: Distribusi Asprak (SRS-41). Isi layar: screens/DistribusiAsprakScreen.tsx (Programmer 2).
// SEMENTARA dijaga role "asisten" karena role "aslab" (SRS-37) belum ada; PM menggantinya menjadi
// role="aslab". Penjaga sebenarnya tetap backend: semua perubahan data ditolak bila pemanggil bukan Aslab.
import DistribusiAsprakScreen from '../../screens/DistribusiAsprakScreen';
import RoleGuard from '../../navigation/RoleGuard';

export default function Route() {
  return (
    <RoleGuard role="asisten">
      <DistribusiAsprakScreen />
    </RoleGuard>
  );
}
