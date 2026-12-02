import { FieldValue } from 'firebase-admin/firestore';

import { getAdminDb, HttpError } from './firebaseAdmin';
import {
  mapInvoiceStatusFromPayment,
  mapMidtransStatus,
  type MidtransStatusResponse,
  type PaymentTransactionStatus,
} from './midtrans';
import { formatRupiahServer, sendServerNotification } from './notifications';

type NotifyKind = 'success' | 'failed' | 'pending_action' | null;

export type SyncOutcome = {
  found: boolean;
  orderId: string;
  invoiceId: string | null;
  status: PaymentTransactionStatus | null;
  changed: boolean;
};

/**
 * Terapkan hasil verifikasi Midtrans Status API ke koleksi `payments/{orderId}` dan
 * `lateFees/{invoiceId}` secara atomik & idempoten.
 *
 * Catatan penting kontrak integrasi:
 * - Dokumen `attendances` TIDAK PERNAH disentuh (status kehadiran praktikan tidak berubah).
 * - Saat `status === 'success'`, `lateFees.status` diubah menjadi `'paid'` agar Dashboard Aslab
 *   & Rekap Asprak milik Damar otomatis menghitung tagihan sebagai Lunas.
 */
export async function applyVerifiedMidtransStatus(
  orderId: string,
  midtrans: MidtransStatusResponse,
): Promise<SyncOutcome> {
  const db = getAdminDb();
  const payRef = db.collection('payments').doc(orderId);

  const txResult = await db.runTransaction(async (tx) => {
    const paySnap = await tx.get(payRef);
    if (!paySnap.exists) {
      return {
        found: false as const,
        invoiceId: null,
        userId: '',
        praktikum: '',
        amount: 0,
        nextStatus: null,
        changed: false,
        notifyKind: null as NotifyKind,
      };
    }

    const payData = paySnap.data() as {
      invoiceId: string;
      userId: string;
      praktikum?: string;
      amount: number;
      status: PaymentTransactionStatus;
      midtransStatus?: string | null;
      paymentType?: string | null;
      pendingNotified?: boolean;
    };

    const expectedAmount = Math.round(Number(payData.amount));
    const reportedAmount = Math.round(Number(midtrans.gross_amount));
    if (!Number.isFinite(reportedAmount) || reportedAmount !== expectedAmount) {
      throw new HttpError(
        400,
        'payment/amount-mismatch',
        `Nominal transaksi Midtrans (${reportedAmount}) tidak cocok dengan database (${expectedAmount}).`,
      );
    }

    const nextStatus = mapMidtransStatus(midtrans.transaction_status, midtrans.fraud_status);
    const invRef = db.collection('lateFees').doc(payData.invoiceId);
    const invSnap = await tx.get(invRef);
    const invData = invSnap.exists
      ? (invSnap.data() as { status?: string; paymentOrderId?: string | null })
      : null;

    // Transaksi yang sudah success bersifat final (callback duplikat diabaikan).
    if (payData.status === 'success') {
      return {
        found: true as const,
        invoiceId: payData.invoiceId,
        userId: payData.userId,
        praktikum: payData.praktikum ?? 'Praktikum',
        amount: expectedAmount,
        nextStatus: 'success' as PaymentTransactionStatus,
        changed: false,
        notifyKind: null as NotifyKind,
      };
    }

    const statusChanged = payData.status !== nextStatus;
    const rawTrxChanged = (payData.midtransStatus ?? '') !== (midtrans.transaction_status ?? '');
    const paymentType = midtrans.payment_type ?? payData.paymentType ?? null;
    const newlyNeedsAction =
      nextStatus === 'pending' && Boolean(midtrans.payment_type) && !payData.pendingNotified;

    if (!statusChanged && !rawTrxChanged && !newlyNeedsAction) {
      return {
        found: true as const,
        invoiceId: payData.invoiceId,
        userId: payData.userId,
        praktikum: payData.praktikum ?? 'Praktikum',
        amount: expectedAmount,
        nextStatus,
        changed: false,
        notifyKind: null as NotifyKind,
      };
    }

    const now = FieldValue.serverTimestamp();
    const paymentUpdate: Record<string, unknown> = {
      status: nextStatus,
      midtransStatus: midtrans.transaction_status ?? null,
      paymentType,
      transactionTime: midtrans.transaction_time ?? null,
      updatedAt: now,
    };
    if (nextStatus === 'success') {
      paymentUpdate.paidAt = now;
    }
    if (newlyNeedsAction) {
      paymentUpdate.pendingNotified = true;
    }
    tx.update(payRef, paymentUpdate);

    if (invSnap.exists && invData) {
      const invoiceAlreadySettled = invData.status === 'paid' || invData.status === 'waived';
      if (!invoiceAlreadySettled) {
        if (nextStatus === 'success') {
          tx.update(invRef, {
            status: mapInvoiceStatusFromPayment('success'),
            paymentOrderId: orderId,
            paidAt: now,
            updatedAt: now,
          });
        } else if (!invData.paymentOrderId || invData.paymentOrderId === orderId) {
          tx.update(invRef, {
            status: mapInvoiceStatusFromPayment(nextStatus),
            paymentOrderId: nextStatus === 'failed' ? null : orderId,
            updatedAt: now,
          });
        }
      }
    }

    let notifyKind: NotifyKind = null;
    if (statusChanged && nextStatus === 'success') notifyKind = 'success';
    else if (statusChanged && nextStatus === 'failed') notifyKind = 'failed';
    else if (newlyNeedsAction) notifyKind = 'pending_action';

    return {
      found: true as const,
      invoiceId: payData.invoiceId,
      userId: payData.userId,
      praktikum: payData.praktikum ?? 'Praktikum',
      amount: expectedAmount,
      nextStatus,
      changed: true,
      notifyKind,
    };
  });

  if (!txResult.found) {
    return {
      found: false,
      orderId,
      invoiceId: null,
      status: null,
      changed: false,
    };
  }

  if (txResult.notifyKind && txResult.userId && txResult.invoiceId) {
    const nominalTeks = formatRupiahServer(txResult.amount);
    if (txResult.notifyKind === 'success') {
      await sendServerNotification({
        userId: txResult.userId,
        judul: 'Pembayaran Denda Berhasil ✅',
        isi: `Pembayaran denda ${txResult.praktikum} sebesar ${nominalTeks} telah diverifikasi dan lunas.`,
        data: { layar: 'riwayat-pembayaran', id: txResult.invoiceId, orderId },
      });
    } else if (txResult.notifyKind === 'failed') {
      await sendServerNotification({
        userId: txResult.userId,
        judul: 'Pembayaran Denda Gagal ❌',
        isi: `Transaksi denda ${txResult.praktikum} (${nominalTeks}) gagal atau kedaluwarsa. Silakan lakukan pembayaran ulang.`,
        data: { layar: 'tagihan', id: txResult.invoiceId, orderId },
      });
    } else if (txResult.notifyKind === 'pending_action') {
      await sendServerNotification({
        userId: txResult.userId,
        judul: 'Selesaikan Pembayaran Denda ⏳',
        isi: `Instruksi pembayaran denda ${txResult.praktikum} (${nominalTeks}) menunggu penyelesaian sebelum batas waktu.`,
        data: { layar: 'tagihan', id: txResult.invoiceId, orderId },
      });
    }
  }

  return {
    found: true,
    orderId,
    invoiceId: txResult.invoiceId,
    status: txResult.nextStatus,
    changed: txResult.changed,
  };
}
