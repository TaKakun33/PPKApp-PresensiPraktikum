// Entry point Cloud Functions PPKApp. Tiap endpoint di file sendiri.
// URL: https://asia-southeast2-<project-id>.cloudfunctions.net/<nama>
//   → EXPO_PUBLIC_BACKEND_URL = https://asia-southeast2-<project-id>.cloudfunctions.net
import { initializeApp } from 'firebase-admin/app';

initializeApp();

export { bulkImportPraktikan } from './bulkImportPraktikan';
