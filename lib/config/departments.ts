/** Exact aliases: short names must never match arbitrary substrings. */
const aliases: Record<string, string> = {
  PHARMACEUTICS: 'PHARMACEUTICS',
  'PHARMACEUTICAL TECHNOLOGY': 'PHARMACEUTICAL TECHNOLOGY',
  'REGULATORY AFFAIRS': 'REGULATORY AFFAIRS',
  PHARMACOLOGY: 'PHARMACOLOGY',
  'PHARMACEUTICAL CHEMISTRY': 'PHARMACEUTICAL CHEMISTRY',
  CHEMISTRY: 'PHARMACEUTICAL CHEMISTRY',
  'QUALITY ASSURANCE': 'QUALITY ASSURANCE', QA: 'QUALITY ASSURANCE',
  'PHARMACEUTICAL ANALYSIS': 'QUALITY ASSURANCE', PA: 'QUALITY ASSURANCE', ANALYSIS: 'QUALITY ASSURANCE',
  PHARMACOGNOSY: 'PHARMACOGNOSY', 'PHARMACY PRACTICE': 'PHARMACY PRACTICE',
  'PHYTOPHARMACY&MEDICINE': 'PHYTOPHARMACY&MEDICINE',
  'PHYTOPHARMACY & PHYTOMEDICINE': 'PHYTOPHARMACY&MEDICINE',
  'PHYTOPHARMACY AND PHYTOMEDICINE': 'PHYTOPHARMACY&MEDICINE',
};
export function resolveDepartment(name?: string | null): string | null {
  return aliases[(name || '').trim().replace(/\s+/g, ' ').toUpperCase()] || null;
}
export function isPilotDepartment(name?: string | null): boolean {
  return ['PHARMACOGNOSY', 'PHARMACY PRACTICE'].includes(resolveDepartment(name) || '');
}
export function pilotDepartmentsEnabled(): boolean {
  return process.env.NEXT_PUBLIC_APP_ENV === 'staging' && process.env.NEXT_PUBLIC_ENABLE_PILOT_DEPARTMENTS === 'true';
}

export const REMOVED_DEPARTMENT_NAMES = new Set([
  'industrial pharmacy',
  'industrial pharmaceutics',
  'techno - technology',
  'techno pharmacy',
  'techno',
]);

export function isRemovedDepartmentName(name?: string | null): boolean {
  return REMOVED_DEPARTMENT_NAMES.has((name || '').trim().replace(/\s+/g, ' ').toLowerCase());
}
