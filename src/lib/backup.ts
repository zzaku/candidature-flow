import { z } from 'zod';
const text = z.string().max(50000);
export const profile = z.object({
  name: text,
  email: text,
  phone: text,
  city: text,
  headline: text,
  summary: text,
  skills: z.array(text),
  tools: z.array(text),
  experience: text,
  givenName: text.optional(),
  familyName: text.optional(),
  answers: z
    .object({
      postal: text.optional(),
      address: text.optional(),
      linkedin: text.optional(),
      portfolio: text.optional(),
      github: text.optional(),
      availability: text.optional(),
    })
    .optional(),
});
export const application = z.object({
  id: z.string().uuid(),
  company: text,
  position: text,
  kind: z.enum(['offer', 'spontaneous']),
  email: text,
  website: text,
  offerUrl: text,
  description: text,
  contactName: text,
  notes: text,
  status: z.enum(['draft', 'ready', 'sent', 'replied', 'interview', 'rejected', 'to_complete']),
  letter: text,
  emailSubject: text,
  manual: z.boolean().optional(),
  reference: text.optional(),
  source: text.optional(),
  city: text.optional(),
  deadline: text.optional(),
  letterSource: text.optional(),
  emailOptOut: z.boolean().optional(),
  detectedEmail: text.optional(),
  createdAt: text,
  sentAt: text.optional(),
});
export function readBackup(data: string) {
  const value = JSON.parse(data);
  if (value.version === 1) return z.object({ profile, applications: z.array(application) }).parse(value);
  return { profile: profile.parse(value), applications: undefined };
}
