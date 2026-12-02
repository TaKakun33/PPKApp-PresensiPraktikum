// Route sementara (SRS-42 Dashboard Aslab, Damar). Ganti dengan layar dashboard saat siap.
import AslabSementaraScreen from '../../screens/AslabSementaraScreen';

export default function AslabDashboardRoute() {
  return (
    <AslabSementaraScreen
      judul="Dashboard"
      icon="grid-outline"
      pesan="Dashboard Aslab (SRS-42) sedang dikerjakan. Sementara, kelola lab lewat tab Lab."
    />
  );
}
