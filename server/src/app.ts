import express, { Express, Request, Response } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { env } from './config/env.js';
import { globalLimiter } from './middleware/rateLimiter.js';
import { errorHandler } from './middleware/errorHandler.js';
import { sendSuccess } from './common/helpers/response.js';

import authRoutes from './modules/auth/auth.routes.js';
import userRoutes from './modules/users/user.routes.js';
import roleRoutes from './modules/roles/role.routes.js';
import departmentRoutes from './modules/departments/department.routes.js';
import locationRoutes from './modules/locations/location.routes.js';
import categoryRoutes from './modules/categories/category.routes.js';
import attachmentRoutes from './modules/attachments/attachment.routes.js';
import incidentRoutes from './modules/incidents/incident.routes.js';
import investigationRoutes from './modules/investigations/investigation.routes.js';
import rcaRoutes from './modules/rca/rca.routes.js';
import rcaMeetingRoutes from './modules/rca/rcaMeeting.routes.js';
import capaRoutes from './modules/capa/capa.routes.js';
import notificationRoutes from './modules/notifications/notification.routes.js';
import dashboardRoutes from './modules/dashboard/dashboard.routes.js';
import reportRoutes from './modules/reports/report.routes.js';
import insightRoutes from './modules/insights/insight.routes.js';
import whatsappTemplateRoutes from './modules/notifications/whatsappTemplate.routes.js';
import alertRecipientRoutes from './modules/notifications/alertRecipients.routes.js';
import auditLogRoutes from './modules/audit/auditLog.routes.js';
import whatsappDeliveryRoutes, { whatsappWebhookRouter } from './modules/notifications/whatsappDelivery.routes.js';
import { shortLinkApiRouter, shortLinkRedirectRouter } from './modules/links/shortLink.controller.js';

const app: Express = express();

// Security headers
// Behind Nginx, take the client IP from X-Forwarded-For (see TRUST_PROXY in config/env.ts)
app.set('trust proxy', env.TRUST_PROXY);

app.use(helmet());

// CORS configuration
app.use(
  cors({
    origin:
      env.NODE_ENV === 'production'
        ? [env.APP_URL]
        : [env.APP_URL, 'http://localhost:5173', 'http://localhost:5174', 'http://127.0.0.1:5173', 'http://127.0.0.1:5174'],
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With'],
  })
);

// Request Parsers
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));
app.use(cookieParser());

// Global Rate Limiter
app.use(globalLimiter);

// Uploaded files are not served publicly; they are downloaded through
// GET /api/v1/attachments/:id/download, which checks who may read them.

// Healthcheck Route
app.get('/health', (req: Request, res: Response) => {
  sendSuccess(
    res,
    {
      status: 'healthy',
      timestamp: new Date().toISOString(),
      environment: env.NODE_ENV,
      version: '1.0.0',
    },
    'Adhiparasakthi Incident System API operational'
  );
});

// Short links in WhatsApp messages (https://<app>/l/<code>): record the tap, redirect to the page
app.use('/l', shortLinkRedirectRouter);

// API v1 Routes
// Before the routers mounted on /api/v1 itself (they authenticate everything under it): the
// window-close beacon carries its token in the body, not a header
app.use('/api/v1/audit', auditLogRoutes);
app.use('/api/v1/whatsapp', whatsappWebhookRouter);
app.use('/api/v1/links', shortLinkApiRouter);
app.use('/api/v1/whatsapp-delivery', whatsappDeliveryRoutes);
app.use('/api/v1/auth', authRoutes);
app.use('/api/v1/users', userRoutes);
app.use('/api/v1/roles', roleRoutes);
app.use('/api/v1/departments', departmentRoutes);
app.use('/api/v1/locations', locationRoutes);
app.use('/api/v1/categories', categoryRoutes);
app.use('/api/v1/incident-categories', categoryRoutes);
app.use('/api/v1/attachments', attachmentRoutes);
app.use('/api/v1/incidents', incidentRoutes);
app.use('/api/v1', investigationRoutes);
app.use('/api/v1', rcaRoutes);
app.use('/api/v1', rcaMeetingRoutes);
app.use('/api/v1', capaRoutes);
app.use('/api/v1/notifications', notificationRoutes);
app.use('/api/v1/dashboard', dashboardRoutes);
app.use('/api/v1/reports', reportRoutes);
app.use('/api/v1/insights', insightRoutes);
app.use('/api/v1/whatsapp-templates', whatsappTemplateRoutes);
app.use('/api/v1/alert-recipients', alertRecipientRoutes);

// Global Error Handler Middleware
app.use(errorHandler);

export default app;
