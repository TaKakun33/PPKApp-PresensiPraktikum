import { cert, getApp, getApps, initializeApp, type App, type ServiceAccount } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';

export class HttpError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** Kuota Firestore habis (gRPC kode 8 / RESOURCE_EXHAUSTED). Dipakai route supaya pesannya jelas, bukan 500 umum. */
export function kuotaFirestoreHabis(err: unknown): boolean {
  const kode = (err as { code?: unknown } | null)?.code;
  return kode === 8 || kode === 'resource-exhausted' || /RESOURCE_EXHAUSTED/i.test(String((err as Error)?.message ?? ''));
}

export const PESAN_KUOTA_HABIS = 'Kuota baca database hari ini habis. Coba lagi setelah kuota direset.';

function parseServiceAccount(): ServiceAccount {
  const rawJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  if (rawJson) {
    try {
      const decoded = rawJson.startsWith('{')
        ? rawJson
        : Buffer.from(rawJson, 'base64').toString('utf8');
      const parsed = JSON.parse(decoded) as Record<string, string>;
      return {
        projectId: parsed.project_id ?? parsed.projectId,
        clientEmail: parsed.client_email ?? parsed.clientEmail,
        privateKey: (parsed.private_key ?? parsed.privateKey ?? '').replace(/\\n/g, '\n'),
      };
    } catch {
      throw new HttpError(
        500,
        'server/invalid-firebase-credentials',
        'Konfigurasi FIREBASE_SERVICE_ACCOUNT_JSON di server tidak valid.',
      );
    }
  }

  const projectId = process.env.FIREBASE_PROJECT_ID?.trim();
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL?.trim();
  const privateKey = process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n').trim();

  if (projectId && clientEmail && privateKey) {
    return { projectId, clientEmail, privateKey };
  }

  throw new HttpError(
    500,
    'server/missing-firebase-credentials',
    'Kredensial Firebase Admin belum dikonfigurasi di server (isi FIREBASE_SERVICE_ACCOUNT_JSON).',
  );
}

function getFirebaseAdminApp(): App {
  if (getApps().length > 0) return getApp();
  return initializeApp({ credential: cert(parseServiceAccount()) });
}

export function getAdminDb() {
  return getFirestore(getFirebaseAdminApp());
}

export function getAdminAuth() {
  return getAuth(getFirebaseAdminApp());
}

/** Verifikasi Firebase ID token dari header Authorization: Bearer <token>. */
export async function verifyRequestUser(req: Request): Promise<DecodedIdToken> {
  const header = req.headers.get('authorization') ?? req.headers.get('Authorization') ?? '';
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  if (!match?.[1]) {
    throw new HttpError(401, 'auth/missing-token', 'Token autentikasi tidak ditemukan. Silakan login ulang.');
  }

  try {
    return await getAdminAuth().verifyIdToken(match[1].trim());
  } catch {
    throw new HttpError(401, 'auth/invalid-token', 'Sesi login tidak valid atau telah kedaluwarsa.');
  }
}
