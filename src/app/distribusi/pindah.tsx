// Route: Pindah anggota antar kelas (SRS-41). Isi layar: screens/PindahAnggotaScreen.tsx (Programmer 2).
// SEMENTARA dijaga role "asisten" karena role "aslab" (SRS-37) belum ada; PM menggantinya menjadi
// role="aslab". Penjaga sebenarnya tetap backend: semua perubahan data ditolak bila pemanggil bukan Aslab.
import PindahAnggotaScreen from '../../screens/PindahAnggotaScreen';
import RoleGuard from '../../navigation/RoleGuard';

export default function Route() {
  return (
    <RoleGuard role="asisten">
      <PindahAnggotaScreen />
    </RoleGuard>
  );
}
