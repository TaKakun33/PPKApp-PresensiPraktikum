// Route: Papan penempatan Asprak per kelompok lab. Isi layar: screens/PapanAsprakScreen.tsx (Programmer 2).
// Dijaga GuardDistribusi: hanya Aslab.
import PapanAsprakScreen from '../../screens/PapanAsprakScreen';
import GuardDistribusi from '../../components/distribusi/GuardDistribusi';

export default function Route() {
  return (
    <GuardDistribusi>
      <PapanAsprakScreen />
    </GuardDistribusi>
  );
}
