import { connectAuthEmulator, getAuth } from "@react-native-firebase/auth";
import { connectFirestoreEmulator, getFirestore } from "@react-native-firebase/firestore";

export const auth = getAuth();
export const db = getFirestore();

// Mode uji LOKAL: arahkan Auth + Firestore ke Firebase Emulator di laptop (rules dari firestore.rules
// dijalankan lokal, TIDAK ada deploy ke server Firebase). Hanya aktif di build development dan jika
// EXPO_PUBLIC_USE_EMULATOR=true. Isi EXPO_PUBLIC_EMULATOR_HOST dengan IP LAN laptop (HP fisik) atau
// 10.0.2.2 (emulator Android). Lihat docs/TESTING_EMULATOR_EAS.md. Perlu persetujuan PM (file bersama).
const emulatorHost = process.env.EXPO_PUBLIC_EMULATOR_HOST;
if (__DEV__ && process.env.EXPO_PUBLIC_USE_EMULATOR === "true" && emulatorHost) {
  try {
    connectAuthEmulator(auth, `http://${emulatorHost}:9099`);
    connectFirestoreEmulator(db, emulatorHost, 8080);
    console.warn(`[firebase] MEMAKAI EMULATOR di ${emulatorHost} (data & rules lokal)`);
  } catch (e) {
    // Hot reload memanggil ulang modul ini; sambungan yang sudah ada tidak perlu diulang.
    console.warn("[firebase] sambungan emulator dilewati:", e);
  }
}
