import type { Application, CandidateProfile } from '../types';
import { defaultProfile } from '../data';

const PROFILE_KEY = 'candidature-flow.profile.v1';
const APPLICATIONS_KEY = 'candidature-flow.applications.v1';

export function loadProfile(): CandidateProfile {
  try {
    const raw = localStorage.getItem(PROFILE_KEY);
    return raw ? { ...defaultProfile, ...(JSON.parse(raw) as Partial<CandidateProfile>) } : defaultProfile;
  } catch {
    return defaultProfile;
  }
}

export function saveProfile(profile: CandidateProfile): void {
  localStorage.setItem(PROFILE_KEY, JSON.stringify(profile));
}

export function loadApplications(): Application[] {
  try {
    const raw = localStorage.getItem(APPLICATIONS_KEY);
    return raw ? (JSON.parse(raw) as Application[]) : [];
  } catch {
    return [];
  }
}

export function saveApplications(applications: Application[]): void {
  localStorage.setItem(APPLICATIONS_KEY, JSON.stringify(applications));
}
