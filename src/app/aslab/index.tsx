// FILE AKMAL (feat/aslab-lab-management) — pengalih sementara: beranda Aslab = Master Lab
// sampai Dashboard Aslab (SRS-42, Damar) tersedia.
import { Redirect } from 'expo-router';

export default function AslabIndex() {
  return <Redirect href={'/aslab/labs' as never} />;
}
