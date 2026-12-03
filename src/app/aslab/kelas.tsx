// Route tab Master Kelas Aslab. Isi layar ada di screens/MasterKelasScreen.tsx.
import GuardDistribusi from '../../components/distribusi/GuardDistribusi';
import MasterKelasScreen from '../../screens/MasterKelasScreen';

export default function AslabKelasRoute() {
  return (
    <GuardDistribusi>
      <MasterKelasScreen />
    </GuardDistribusi>
  );
}
