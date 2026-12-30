export type ApplicationKind = 'offer' | 'spontaneous';
export type ApplicationStatus =
  'draft' | 'ready' | 'sent' | 'to_complete' | 'replied' | 'interview' | 'rejected';

export interface CandidateProfile {
  name: string;
  email: string;
  phone: string;
  city: string;
  headline: string;
  summary: string;
  skills: string[];
  tools: string[];
  experience: string;
  givenName?: string;
  familyName?: string;
  answers?: import('../shared/answers.js').Answers;
}

export interface Application {
  id: string;
  company: string;
  position: string;
  kind: ApplicationKind;
  email: string;
  website: string;
  offerUrl: string;
  description: string;
  contactName: string;
  notes: string;
  status: ApplicationStatus;
  letter: string;
  emailSubject: string;
  emailOptOut?: boolean;
  manual?: boolean;
  reference?: string;
  source?: string;
  city?: string;
  deadline?: string;
  letterSource?: string;
  detectedEmail?: string;
  createdAt: string;
  sentAt?: string;
}

export interface AppConfig {
  aiReady: boolean;
  usage?: { calls: number; tokens: number; cost: number | null };
  smtpReady: boolean;
  chromeReady?: boolean;
  authorizedCount?: number;
  cooldown?: number;
  aiLimit?: number;
  aiBudget?: string | null;
}
