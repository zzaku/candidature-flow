import type { Express } from 'express';
import { z } from 'zod';
import PostalMime from 'postal-mime';
import multer from 'multer';
import { workspace } from './store.js';
import type { Application } from '../src/types.js';
import { folded } from '../shared/review.js';
import { validEmail } from '../shared/contact.js';

type Envelope = { sender: string; subject: string; time: number };
export function suggestions(messages: Envelope[], applications: Application[]) {
  const matched = new Set<string>();
  return messages
    .filter(
      (x) => validEmail(x.sender) && x.subject && Number.isFinite(x.time) && x.time <= Date.now() + 60000,
    )
    .sort((a, b) => b.time - a.time)
    .flatMap((mail) => {
      const subject = folded(mail.subject);
      if (
        /accusedereception|confirmationdecandidature|candidaturerecue|automaticreply|outofoffice|applicationreceived|thankyouforapplying/.test(
          subject,
        )
      )
        return [];
      const related = applications.filter(
        (a) =>
          a.status === 'sent' &&
          a.sentAt &&
          Date.parse(a.sentAt) <= mail.time &&
          (mail.sender.toLowerCase() === a.email.trim().toLowerCase() ||
            (folded(a.company).length >= 4 &&
              subject.includes(folded(a.company)) &&
              folded(a.position).length >= 5 &&
              subject.includes(folded(a.position)))),
      );
      const exact = related.filter(
        (a) => folded(a.position).length >= 5 && subject.includes(folded(a.position)),
      );
      const candidates = exact.length ? exact : related;
      if (candidates.length !== 1 || matched.has(candidates[0].id)) return [];
      const id = candidates[0].id;
      matched.add(id);
      const status = /refus|nonretenu|negati(ve|f)|sanssuite|rejection|unsuccessful/.test(subject)
        ? 'rejected'
        : /entretien|interview|rendezvous|invitationaun/.test(subject)
          ? 'interview'
          : 'replied';
      return [{ id, status, subject: mail.subject.slice(0, 200), time: mail.time }];
    });
}
export async function readMailbox(provider: 'gmail' | 'outlook', request = fetch) {
  const token = provider === 'gmail' ? process.env.GMAIL_READ_TOKEN : process.env.OUTLOOK_READ_TOKEN;
  if (!token) throw Error();
  const signal = AbortSignal.timeout(20000);
  const get = async (url: string) => {
    const response = await request(url, {
      headers: { Authorization: 'Bearer ' + token },
      redirect: 'error',
      signal,
    });
    if (!response.ok) throw Error();
    return response.json();
  };
  if (provider === 'outlook') {
    const rows = await get(
      'https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages?$top=30&$select=subject,from,receivedDateTime&$orderby=receivedDateTime%20desc',
    );
    return rows.value.map((m: any) => ({
      sender: m.from?.emailAddress?.address || '',
      subject: m.subject || '',
      time: Date.parse(m.receivedDateTime),
    })) as Envelope[];
  }
  const endpoint = 'https://gmail.googleapis.com/gmail/v1/users/me/messages';
  const list = await get(endpoint + '?maxResults=30&labelIds=INBOX');
  const result: Envelope[] = [];
  let index = 0;
  const ids = (list.messages || []).slice(0, 30);
  await Promise.all(
    Array.from({ length: 3 }, async () => {
      while (index < ids.length) {
        const id = ids[index++].id;
        if (!/^[a-z0-9_-]+$/i.test(id)) continue;
        const data = await get(
          endpoint + '/' + id + '?format=metadata&metadataHeaders=From&metadataHeaders=Subject',
        );
        const header = (name: string) =>
          String(data.payload?.headers?.find((h: any) => h.name.toLowerCase() === name)?.value || '');
        const from = header('from');
        result.push({
          sender: from.match(/<([^<>]+)>/)?.[1] || from,
          subject: header('subject'),
          time: Number(data.internalDate),
        });
      }
    }),
  );
  return result;
}
export function installInbox(app: Express) {
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 2 * 1024 * 1024, files: 1 } });
  app.get('/api/mailbox', (_, res) =>
    res.json({ gmail: !!process.env.GMAIL_READ_TOKEN, outlook: !!process.env.OUTLOOK_READ_TOKEN }),
  );
  app.post('/api/mailbox', upload.single('message'), async (req, res) => {
    try {
      const { provider, revision } = z
        .object({
          provider: z.enum(['gmail', 'outlook', 'file']),
          confirmed: z.literal('yes'),
          revision: z.string(),
        })
        .parse(req.body);
      const saved = workspace();
      if (!saved || saved.revision !== revision)
        return void res.status(409).json({ error: 'Sauvegarde modifiée.' });
      let messages: Envelope[];
      if (provider === 'file') {
        const parsed = await new PostalMime({ maxNestingDepth: 10 }).parse(req.file!.buffer);
        messages = [
          {
            sender: parsed.from?.address || '',
            subject: parsed.subject || '',
            time: Date.parse(parsed.date || ''),
          },
        ];
      } else messages = await readMailbox(provider);
      res.json(suggestions(messages, saved.applications));
    } catch {
      res
        .status(422)
        .json({ error: 'Lecture impossible. Vérifie le fichier ou l’accès en lecture de la messagerie.' });
    }
  });
}
