// Route: Distribusi praktikan dari kelas induk (A–D) ke kelompok lab (A1/A2, ...).
// Isi layar: screens/DistribusiPraktikanScreen.tsx (Programmer 2). Dijaga GuardDistribusi: hanya Aslab.
import DistribusiPraktikanScreen from '../../screens/DistribusiPraktikanScreen';
import GuardDistribusi from '../../components/distribusi/GuardDistribusi';

export default function Route() {
  return (
    <GuardDistribusi>
      <DistribusiPraktikanScreen />
    </GuardDistribusi>
  );
}
