// Route: Menu distribusi (SRS-40 & SRS-41). Isi layar: screens/LabDistributionScreen.tsx (Programmer 2).
// SEMENTARA dijaga role "asisten" karena role "aslab" (SRS-37) belum ada; PM menggantinya menjadi
// role="aslab". Penjaga sebenarnya tetap backend: semua perubahan data ditolak bila pemanggil bukan Aslab.
import LabDistributionScreen from '../../screens/LabDistributionScreen';
import RoleGuard from '../../navigation/RoleGuard';

export default function Route() {
  return (
    <RoleGuard role="asisten">
      <LabDistributionScreen />
    </RoleGuard>
  );
}
