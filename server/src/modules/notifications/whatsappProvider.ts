import mongoose from 'mongoose';

// Which WhatsApp service sends a message, set on the WhatsApp Delivery screen:
//   wati      — WATI only (the previous behaviour).
//   wati_waha — WATI first; if WATI fails, the same text is sent again through WAHA.
//   waha      — WAHA only (WATI is not called).
// Kept in app_state so it survives restarts and can be switched without a deploy.

export const PROVIDER_MODES = ['wati', 'wati_waha', 'waha'] as const;
export type WhatsappProviderMode = (typeof PROVIDER_MODES)[number];

export interface WhatsappProvider {
  mode: WhatsappProviderMode;
  /** When it was last switched — messages older than this never go through WAHA. */
  changedAt: Date | null;
}

const DEFAULT: WhatsappProvider = { mode: 'wati', changedAt: null };
const DOC_ID = 'whatsapp_provider';

const state = () => mongoose.connection.collection<{ _id: string; [k: string]: any }>('app_state');

export const getWhatsappProvider = async (): Promise<WhatsappProvider> => {
  const doc = await state().findOne({ _id: DOC_ID });
  const mode = PROVIDER_MODES.includes(doc?.mode) ? (doc!.mode as WhatsappProviderMode) : DEFAULT.mode;
  return { mode, changedAt: doc?.changedAt ? new Date(doc.changedAt) : null };
};

export const setWhatsappProvider = async (mode: WhatsappProviderMode): Promise<WhatsappProvider> => {
  const changedAt = new Date();
  await state().updateOne({ _id: DOC_ID }, { $set: { mode, changedAt } }, { upsert: true });
  return { mode, changedAt };
};
