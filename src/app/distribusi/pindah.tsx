// Route: Pindah anggota antar kelas (SRS-41). Isi layar: screens/PindahAnggotaScreen.tsx (Programmer 2).
// Dijaga GuardDistribusi: hanya Aslab (story Sprint 4); asisten hanya di mode development untuk uji.
import PindahAnggotaScreen from '../../screens/PindahAnggotaScreen';
import GuardDistribusi from '../../components/distribusi/GuardDistribusi';

export default function Route() {
  return (
    <GuardDistribusi>
      <PindahAnggotaScreen />
    </GuardDistribusi>
  );
}
