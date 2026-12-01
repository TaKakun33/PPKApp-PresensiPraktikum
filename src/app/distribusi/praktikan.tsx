// Route: Import akun praktikan (SRS-40). Isi layar: screens/ImportPraktikanScreen.tsx (Programmer 2).
// Dijaga GuardDistribusi: hanya Aslab (story Sprint 4); asisten hanya di mode development untuk uji.
import ImportPraktikanScreen from '../../screens/ImportPraktikanScreen';
import GuardDistribusi from '../../components/distribusi/GuardDistribusi';

export default function Route() {
  return (
    <GuardDistribusi>
      <ImportPraktikanScreen />
    </GuardDistribusi>
  );
}
