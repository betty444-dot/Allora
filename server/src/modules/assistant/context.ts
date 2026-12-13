// Survivor context for the Help Assistant (SDS §7.8, §8.4).
// Only structured, non-withheld facts. Never: full name, safe contact, passcode, or any free text
// (narrative, notes, perpetrator details). Withheld fields are omitted entirely.
import { prisma } from '../../lib/prisma';

type Anon = Record<string, string>;
const shared = (anon: Anon, key: string) => anon[key] !== 'WITHHOLD';
const list = (v: readonly string[] | null | undefined) => (v && v.length ? v.join(', ') : null);

export async function survivorSummary(userId: string): Promise<string | null> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      preferredLanguage: true,
      profile: {
        select: { region: true, city: true, ageRange: true, accessibilityNeeds: true, supportNeeds: true, anonymity: true },
      },
    },
  });
  if (!user?.profile) return null;
  const p = user.profile;
  const pa = (p.anonymity ?? {}) as Anon;

  const lines: string[] = [`Preferred language: ${user.preferredLanguage}`, `Region: ${p.region}`];
  if (shared(pa, 'city') && p.city) lines.push(`City: ${p.city}`);
  if (shared(pa, 'ageRange') && p.ageRange) lines.push(`Age range: ${p.ageRange}`);
  if (shared(pa, 'accessibilityNeeds') && list(p.accessibilityNeeds)) lines.push(`Accessibility needs: ${list(p.accessibilityNeeds)}`);
  if (list(p.supportNeeds)) lines.push(`Services she may need: ${list(p.supportNeeds)}`);

  const issues = await prisma.caseIssue.findMany({
    where: { userId, status: 'ACTIVE' },
    orderBy: { createdAt: 'desc' },
    take: 5,
    select: {
      issueType: true,
      isOngoing: true,
      desiredOutcomes: true,
      incidentRegion: true,
      healthConcern: true,
      previousReport: true,
      anonymity: true,
    },
  });
  issues.forEach((i, n) => {
    const ia = (i.anonymity ?? {}) as Anon;
    const parts = [`type ${i.issueType}`, `ongoing: ${i.isOngoing ? 'yes' : 'no'}`];
    if (list(i.desiredOutcomes)) parts.push(`help wanted: ${list(i.desiredOutcomes)}`);
    if (shared(ia, 'incidentLocation') && i.incidentRegion) parts.push(`incident region: ${i.incidentRegion}`);
    if (shared(ia, 'healthConcern') && i.healthConcern !== null) parts.push(`health concern now: ${i.healthConcern ? 'yes' : 'no'}`);
    if (shared(ia, 'previousReport') && i.previousReport) parts.push(`previous report: ${i.previousReport}`);
    lines.push(`Case Issue ${n + 1}: ${parts.join('; ')}`);
  });
  if (issues.length === 0) lines.push('No active Case Issues yet.');
  return lines.join('\n');
}
