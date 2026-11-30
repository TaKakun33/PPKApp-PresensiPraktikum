// Route distribusi praktikan (SRS-40, Programmer 2). Isi layar: screens/LabDistributionScreen.tsx.
// SEMENTARA dijaga role "asisten" karena role "aslab" (SRS-37) belum ada. PM mengganti menjadi
// role="aslab" saat SRS-37 masuk. Penjaga sebenarnya tetap backend: backend menolak pemanggil
// yang bukan Aslab, jadi route ini tidak membuat akun apa pun tanpa izin backend.
import LabDistributionScreen from '../screens/LabDistributionScreen';
import RoleGuard from '../navigation/RoleGuard';

export default function DistribusiRoute() {
  return (
    <RoleGuard role="asisten">
      <LabDistributionScreen />
    </RoleGuard>
  );
}
