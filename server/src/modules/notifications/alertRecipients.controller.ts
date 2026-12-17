import { Request, Response, NextFunction } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { AppError } from '../../common/errors/appError.js';
import { sendSuccess } from '../../common/helpers/response.js';
import { User } from '../users/user.model.js';
import { NotificationSetting, NEW_INCIDENT_ALERT_KEY } from './notificationSetting.model.js';

/** The fields the Alert-recipients picker needs to render a chip and its "no WhatsApp number" badge. */
const RECIPIENT_FIELDS = 'name username whatsappNumber status designation';

/** Loads the picked users for the new-incident alert, in a stable order, only those that still exist. */
const loadRecipients = async () => {
  const setting = await NotificationSetting.findOne({ key: NEW_INCIDENT_ALERT_KEY }).select('userIds').lean();
  const ids = setting?.userIds ?? [];
  if (!ids.length) return [];
  const users = await User.find({ _id: { $in: ids } })
    .select(RECIPIENT_FIELDS)
    .populate('departmentId', 'name')
    .lean();
  // Preserve the saved order.
  const byId = new Map(users.map((u) => [String(u._id), u]));
  return ids.map((id) => byId.get(String(id))).filter(Boolean);
};

/** GET /alert-recipients — the users who get the new-incident WhatsApp alert. */
export const getAlertRecipients = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    sendSuccess(res, await loadRecipients(), 'Alert recipients retrieved');
  } catch (error) {
    next(error);
  }
};

const saveSchema = z.object({
  userIds: z.array(z.string()).max(200),
});

/** PUT /alert-recipients — replace the whole list of users who get the new-incident WhatsApp alert. */
export const setAlertRecipients = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const { userIds } = saveSchema.parse(req.body);

    // De-duplicate, keep order, and reject anything that is not a valid id.
    const seen = new Set<string>();
    const ids: mongoose.Types.ObjectId[] = [];
    for (const raw of userIds) {
      if (!mongoose.Types.ObjectId.isValid(raw)) throw AppError.badRequest('One of the selected users is not valid.');
      if (seen.has(raw)) continue;
      seen.add(raw);
      ids.push(new mongoose.Types.ObjectId(raw));
    }

    if (ids.length) {
      const found = await User.countDocuments({ _id: { $in: ids } });
      if (found !== ids.length) throw AppError.badRequest('One or more selected users no longer exist.');
    }

    await NotificationSetting.updateOne(
      { key: NEW_INCIDENT_ALERT_KEY },
      { $set: { userIds: ids } },
      { upsert: true }
    );

    sendSuccess(res, await loadRecipients(), 'Alert recipients updated');
  } catch (error) {
    next(error);
  }
};
