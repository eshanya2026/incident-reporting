import mongoose, { Schema, Document } from 'mongoose';

/**
 * Small singleton-style store for notification configuration that an admin edits from the app
 * (as opposed to env-based config). One document per `key`.
 *
 * Currently holds only NEW_INCIDENT_ALERT: the hand-picked users (chosen by username, no roles)
 * who get the recorded WATI alert whenever a new incident is reported.
 */
export interface INotificationSetting extends Document {
  key: string;
  userIds: mongoose.Types.ObjectId[];
}

export const NEW_INCIDENT_ALERT_KEY = 'NEW_INCIDENT_ALERT';

const NotificationSettingSchema = new Schema<INotificationSetting>(
  {
    key: { type: String, required: true, unique: true },
    userIds: [{ type: Schema.Types.ObjectId, ref: 'User' }],
  },
  { timestamps: true }
);

export const NotificationSetting = mongoose.model<INotificationSetting>('NotificationSetting', NotificationSettingSchema);
