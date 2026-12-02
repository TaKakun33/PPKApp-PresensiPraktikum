// Route: Distribusi Asprak (SRS-41). Isi layar: screens/DistribusiAsprakScreen.tsx (Programmer 2).
// Dijaga GuardDistribusi: hanya Aslab (story Sprint 4); asisten hanya di mode development untuk uji.
import DistribusiAsprakScreen from '../../screens/DistribusiAsprakScreen';
import GuardDistribusi from '../../components/distribusi/GuardDistribusi';

export default function Route() {
  return (
    <GuardDistribusi>
      <DistribusiAsprakScreen />
    </GuardDistribusi>
  );
}
