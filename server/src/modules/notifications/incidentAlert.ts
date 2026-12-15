import type { IIncident } from '../incidents/incident.model.js';
import { SEVERITY_LABELS } from '../incidents/incident.model.js';
import { Department } from '../departments/department.model.js';
import { IncidentCategory } from '../categories/category.model.js';
import { User } from '../users/user.model.js';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { toWhatsappId } from './whatsapp.js';
import { sendWahaText, wahaConfigured } from './whatsappWaha.js';

// Private owner alert: a WhatsApp message to INCIDENT_ALERT_WHATSAPP each time a new incident is
// reported. Sent straight through the provider — it is deliberately NOT written to WhatsappMessage
// and NOT logged to the audit trail, so it never appears on the WhatsApp Delivery screen, the Audit
// Log, or anywhere else in the app. Nothing in the frontend reads the number or this message.
//
// The send is best-effort: every failure is swallowed so reporting an incident can never be blocked
// or slowed by it.

/** Builds the numbers to alert from INCIDENT_ALERT_WHATSAPP (comma-separated, India default). */
const alertRecipients = (): string[] =>
  (env.INCIDENT_ALERT_WHATSAPP || '')
    .split(',')
    .map((n) => toWhatsappId(n.trim()))
    .filter((n) => n.length >= 10);

const affectedLabel: Record<string, string> = {
  INPATIENT: 'Inpatient',
  OUTPATIENT: 'Outpatient',
  VISITOR_FAMILY: 'Visitor / family',
  EMPLOYEE: 'Employee',
  OTHER: 'Other',
};

/** Sends the owner alert for a newly reported incident. Never throws. */
export const sendIncidentOwnerAlert = async (incident: IIncident): Promise<void> => {
  try {
    const recipients = alertRecipients();
    if (recipients.length === 0) return;
    // WAHA can reach any number; the recorded WATI/session pipeline is intentionally not used here.
    if (!wahaConfigured()) {
      logger.warn('Incident owner alert skipped: WAHA is not configured (needs WAHA_API_KEY).');
      return;
    }

    const [dept, category, reporter] = await Promise.all([
      incident.occurredInDepartmentId
        ? Department.findById(incident.occurredInDepartmentId).select('name').lean()
        : null,
      incident.categoryId ? IncidentCategory.findById(incident.categoryId).select('name').lean() : null,
      incident.reportedBy ? User.findById(incident.reportedBy).select('name').lean() : null,
    ]);

    const when = new Date(incident.incidentDateTime || Date.now()).toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    });

    const lines = [
      '🚨 New incident reported',
      `${incident.incidentNumber} — "${incident.title}"`,
      `Severity: ${SEVERITY_LABELS[incident.severity] ?? `Level ${incident.severity}`}`,
      (dept as any)?.name ? `Department: ${(dept as any).name}` : null,
      (category as any)?.name ? `Category: ${(category as any).name}` : null,
      `Affected: ${affectedLabel[incident.affectedPersonType] ?? incident.affectedPersonType}`,
      (reporter as any)?.name ? `Reported by: ${(reporter as any).name}` : null,
      `When: ${when}`,
    ].filter(Boolean);
    const text = lines.join('\n');

    for (const to of recipients) {
      try {
        await sendWahaText(to, text);
        logger.info({ incidentNumber: incident.incidentNumber }, 'Incident owner alert sent');
      } catch (error) {
        logger.error({ err: error, incidentNumber: incident.incidentNumber }, 'Incident owner alert failed');
      }
    }
  } catch (error) {
    logger.error({ err: error }, 'Incident owner alert could not be prepared');
  }
};
