import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate.js';
import { requirePermission } from '../../middleware/authorize.js';
import { PERMISSIONS } from '../../common/enums/permissions.js';
import {
  exportDeliveryMessages,
  getDeliveryMessages,
  getDeliveryProvider,
  getMessageLinkEvents,
  getDeliverySummary,
  receiveWatiWebhook,
  resendMessage,
  updateDeliveryProvider,
} from './whatsappDelivery.controller.js';

/** WATI's delivery webhook: no sign-in, the secret in the URL is checked instead. */
export const whatsappWebhookRouter = Router();
whatsappWebhookRouter.post('/webhook/:secret', receiveWatiWebhook);

/** WhatsApp delivery dashboard: Super Admin only. */
const router = Router();
router.use(authenticate, requirePermission(PERMISSIONS.ADMIN_ACCESS_CONTROL));
router.get('/summary', getDeliverySummary);
router.get('/provider', getDeliveryProvider);
router.put('/provider', updateDeliveryProvider);
router.get('/messages', getDeliveryMessages);
router.get('/messages/export', exportDeliveryMessages);
router.post('/messages/:id/resend', resendMessage);
router.get('/messages/:id/link-events', getMessageLinkEvents);

export default router;
