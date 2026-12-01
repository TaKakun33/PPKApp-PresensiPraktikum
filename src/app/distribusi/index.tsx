// Route: Menu distribusi (SRS-40 & SRS-41). Isi layar: screens/LabDistributionScreen.tsx (Programmer 2).
// Dijaga GuardDistribusi: hanya Aslab (story Sprint 4); asisten hanya di mode development untuk uji.
import LabDistributionScreen from '../../screens/LabDistributionScreen';
import GuardDistribusi from '../../components/distribusi/GuardDistribusi';

export default function Route() {
  return (
    <GuardDistribusi>
      <LabDistributionScreen />
    </GuardDistribusi>
  );
}
