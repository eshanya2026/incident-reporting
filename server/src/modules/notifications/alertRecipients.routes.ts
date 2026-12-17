import { Router } from 'express';
import { getAlertRecipients, setAlertRecipients } from './alertRecipients.controller.js';
import { authenticate } from '../../middleware/authenticate.js';
import { requirePermission } from '../../middleware/authorize.js';
import { PERMISSIONS } from '../../common/enums/permissions.js';

const router = Router();

// Same admin gate as the WhatsApp Messages editor — this is WhatsApp notification configuration.
router.use(authenticate, requirePermission(PERMISSIONS.ADMIN_WHATSAPP_TEMPLATES));

router.get('/', getAlertRecipients);
router.put('/', setAlertRecipients);

export default router;
