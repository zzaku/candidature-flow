import 'dotenv/config';
import { installInbox } from './inbox.js';
import { installVersions } from './versions.js';
import { installProviders } from './providers.js';
import { installAccess, permissions } from './access.js';
import { installChrome, focusChrome, inChrome } from './chrome.js';
import { installNotices } from './bpceNotices.js';
import { installSchedule } from './schedule.js';
import { installEmployers } from './employers.js';
import { installRegistry, collectBoard } from './collect.js';
import { fetchDetail } from './details.js';
import { snapshot } from './discovery.js';
import { posting } from '../shared/posting.js';
import { refused } from '../shared/contact.js';
import { criteria, searchEmployers, invitedEmail } from './spontaneous.js';
import { allowed, openWeb, focus } from './web.js';
import { lookup } from './contact.js';
import { discover, preferences } from './discovery.js';
import { installQueue, quota } from './queue.js';
import { filters } from './jobs.js';

import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import multer from 'multer';
import nodemailer from 'nodemailer';
import { db, validPdf } from './store.js';
import { claude, usage, parseProfileJson } from './ai.js';
import PDFDocument from 'pdfkit';
import { z } from 'zod';

const app = express();
const currentDirectory = dirname(fileURLToPath(import.meta.url));
const frontendBuild = resolve(currentDirectory, '../dist');
const port = Number(process.env.PORT ?? 8787);
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, callback) => {
    const isPdf = file.mimetype === 'application/pdf' || file.originalname.toLowerCase().endsWith('.pdf');
    callback(null, isPdf);
  },
});

app.use('/api', (req, res, next) => {
  const origin = req.headers.origin;
  const hosts = ['127.0.0.1', 'localhost'].flatMap((h) => [h + ':5173', h + ':' + port]);
  if (
    !hosts.includes(req.headers.host || '') ||
    (origin && !hosts.some((h) => origin === 'http://' + h)) ||
    (req.method !== 'GET' && !origin) ||
    req.headers['sec-fetch-site'] === 'cross-site'
  ) {
    res.sendStatus(403);
    return;
  }
  res.set('Cache-Control', 'no-store');
  next();
});
app.get('/api/cv', (_, res) => {
  const row = db.prepare('SELECT pdf FROM cv').get();
  if (!row) {
    res.status(204).end();
    return;
  }
  res.attachment('CV.pdf').send(Buffer.from(row.pdf as Uint8Array));
});
app.delete('/api/cv', (_, res) => {
  db.exec('DELETE FROM cv');
  res.sendStatus(204);
});
app.post('/api/cv', upload.single('cv'), async (req, res, next) => {
  try {
    if (!req.file || !(await validPdf(req.file.buffer))) {
      res.status(400).json({ error: 'PDF invalide, vide ou protégé.' });
      return;
    }
    db.prepare('INSERT OR REPLACE INTO cv VALUES(1,?)').run(req.file.buffer);
    res.sendStatus(204);
  } catch (e) {
    next(e);
  }
});

app.use(express.json({ limit: '32mb' }));

const candidateSchema = z.object({
  name: z.string().min(1).max(120),
  email: z.string().max(180).optional().default(''),
  phone: z.string().max(60).optional().default(''),
  city: z.string().max(120).optional().default(''),
  headline: z.string().max(240).optional().default(''),
  summary: z.string().max(2500).optional().default(''),
  skills: z.array(z.string().max(100)).max(40).optional().default([]),
  tools: z.array(z.string().max(100)).max(30).optional().default([]),
  experience: z.string().max(7000).optional().default(''),
});

app.post('/api/profile/recover', (_, res) => {
  const file = resolve(process.env.FLOW_DATA || 'local-data', 'profil-candidat.json');
  if (!existsSync(file)) {
    res.sendStatus(204);
    return;
  }
  try {
    const profile = candidateSchema.parse(JSON.parse(readFileSync(file, 'utf8')));
    res.json(profile);
  } catch {
    res.status(422).json({ error: 'Sauvegarde locale illisible.' });
  }
});

const applicationSchema = z.object({
  company: z.string().min(1).max(160),
  position: z.string().max(160).optional().default(''),
  kind: z.enum(['offer', 'spontaneous']),
  description: z.string().max(7000).optional().default(''),
  notes: z.string().max(3000).optional().default(''),
});

function createTransport() {
  const host = process.env.SMTP_HOST;
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  if (!host || !user || !pass) return null;

  return nodemailer.createTransport({
    host,
    port: Number(process.env.SMTP_PORT ?? 587),
    secure: process.env.SMTP_SECURE === 'true',
    requireTLS: true,
    connectionTimeout: 10000,
    socketTimeout: 30000,
    auth: { user, pass },
  });
}

async function renderLetterPdf(letter: string, candidateName: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const document = new PDFDocument({ size: 'A4', margins: { top: 62, bottom: 62, left: 66, right: 66 } });
    const chunks: Buffer[] = [];
    document.on('data', (chunk: Buffer) => chunks.push(chunk));
    document.on('end', () => resolve(Buffer.concat(chunks)));
    document.on('error', reject);
    document
      .font('Helvetica-Bold')
      .fontSize(16)
      .fillColor('#273b70')
      .text(candidateName || 'Candidature', { align: 'left' });
    document.moveDown(0.35);
    document.moveTo(66, document.y).lineTo(529, document.y).lineWidth(1.2).strokeColor('#5878ec').stroke();
    document.moveDown(1.2);
    document.font('Helvetica').fontSize(10.5).fillColor('#20283a').text(letter, {
      align: 'left',
      lineGap: 5,
      paragraphGap: 8,
    });
    document.end();
  });
}

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'CandidatureFlow API' });
});

app.get('/api/config', (_req, res) => {
  res.json({
    usage: usage(),
    chromeReady: [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/opt/google/chrome/chrome',
      '/usr/bin/google-chrome',
    ].some((path) => existsSync(path)),
    authorizedCount: permissions().length,
    smtpQuota: quota(),
    cooldown: Number(process.env.SPONTANEOUS_DAYS || 90),
    aiLimit: Number(process.env.AI_DAILY_LIMIT || 20),
    aiBudget: process.env.AI_BUDGET_EUR || null,
    aiReady: Boolean(process.env.ANTHROPIC_API_KEY),
    smtpReady: Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS),
  });
});

app.post('/api/letter.pdf', async (req, res, next) => {
  const input = z
    .object({ name: z.string().max(120), letter: z.string().trim().min(1).max(12000) })
    .safeParse(req.body);
  if (!input.success) {
    res.sendStatus(400);
    return;
  }
  try {
    res.attachment('Lettre.pdf').send(await renderLetterPdf(input.data.letter, input.data.name));
  } catch (e) {
    next(e);
  }
});

app.post('/api/form/:id', async (req, res) => {
  if (focusChrome(Number(req.params.id))) return void res.sendStatus(204);
  const row = db.prepare("select payload from tasks where id=? and mode='web'").get(req.params.id);
  if (row?.payload && (await focus(JSON.parse(String(row.payload)).url).catch(() => false)))
    return void res.sendStatus(204);
  res.status(409).json({ error: 'Fenêtre fermée. Vérifie le dépôt avant de relancer.' });
});
app.post('/api/contact', async (req, res) => {
  if (typeof req.body.link !== 'string' || req.body.link.length > 2000) {
    res.sendStatus(400);
    return;
  }
  try {
    const result = await lookup(req.body.link);
    res.json({
      ...result,
      text: undefined,
      auto: allowed(req.body.link) && allowed(result.apply || req.body.link),
    });
  } catch {
    res.sendStatus(502);
  }
});

app.post('/api/spontaneous', async (req, res, next) => {
  const input = criteria.safeParse(req.body);
  if (!input.success) {
    res.sendStatus(400);
    return;
  }
  try {
    res.json(await searchEmployers(input.data));
  } catch (e) {
    next(e);
  }
});

app.post('/api/discover', async (req, res, next) => {
  const options = preferences.safeParse(req.body);
  if (!options.success) {
    res.sendStatus(400);
    return;
  }
  try {
    res.json(await discover(options.data));
  } catch (e) {
    next(e);
  }
});

installInbox(app);
installAccess(app);
installNotices(app);
installChrome(app);
installVersions(app);
installProviders(app);
installSchedule(app);
installRegistry(app);
installEmployers(app);
let syncing = false;
setInterval(async () => {
  if (syncing) return;
  syncing = true;
  try {
    await fetchDetail();
  } finally {
    syncing = false;
  }
}, 2500).unref();
app.get('/api/snapshot/:id', (req, res) => {
  try {
    res.json(snapshot(req.params.id).jobs);
  } catch {
    res.status(410).json({ error: 'Recherche expirée' });
  }
});
app.get('/api/jobs', async (req, res) => {
  const f = filters.parse(req.query);
  const { rows, status } = await collectBoard(f, true);
  const filtered = rows.filter(
    (j) =>
      [j.position, j.description].join(' ').toLowerCase().includes(f.q.toLowerCase()) &&
      j.city.toLowerCase().includes(f.city.toLowerCase()) &&
      j.contract.toLowerCase().includes(f.contract.toLowerCase()),
  );
  res.json({ total: filtered.length, jobs: filtered.slice((f.page - 1) * 10, f.page * 10), status });
});
app.post('/api/advice', async (req, res) => {
  try {
    if (req.body.cv === true) {
      const row = db.prepare('SELECT pdf FROM cv').get();
      if (!row) {
        res.sendStatus(404);
        return;
      }
      const result = await claude(
        'Extrais uniquement les faits du CV. JSON strict sans balises, clés name,email,phone,city,headline,summary,experience (chaînes), skills et tools (tableaux de chaînes). Inconnu = chaîne vide ou tableau vide.',
        [
          {
            type: 'document',
            source: {
              type: 'base64',
              media_type: 'application/pdf',
              data: Buffer.from(row.pdf as Uint8Array).toString('base64'),
            },
          },
          { type: 'text', text: 'Extrais le profil.' },
        ],
      );
      res.json({ profile: candidateSchema.parse(parseProfileJson(result)) });
      return;
    }
    const candidate = candidateSchema.parse(req.body.candidate);
    const application = applicationSchema.parse(req.body.application);
    res.json({
      result: await claude(
        'En français, donne un score indicatif sur 100, ses preuves et les écarts, deux métiers proches, un court message de candidature et les extraits exacts du CV à mettre en avant. Signale les questions de formulaire à valider. N’invente aucun fait.',
        JSON.stringify({ ...candidate, email: undefined, phone: undefined, application }),
        true,
      ),
    });
  } catch {
    res.status(502).json({ error: 'Analyse indisponible. Vérifie le profil, la configuration et le quota.' });
  }
});

app.post('/api/generate-letter', async (req, res) => {
  const parsedCandidate = candidateSchema.safeParse(req.body?.candidate);
  const parsedApplication = applicationSchema.safeParse(req.body?.application);
  if (!parsedCandidate.success || !parsedApplication.success) {
    res.status(400).json({ error: 'Informations de candidature incomplètes ou invalides.' });
    return;
  }
  if (!process.env.ANTHROPIC_API_KEY) {
    res
      .status(503)
      .json({ error: 'La génération IA n’est pas configurée. Le modèle local reste disponible.' });
    return;
  }

  try {
    const candidate = parsedCandidate.data;
    const target = parsedApplication.data;
    const systemPrompt = [
      'Tu es un conseiller français spécialisé dans les candidatures professionnelles.',
      'Rédige une lettre de motivation en français, naturelle, précise, professionnelle et crédible.',
      'Écris à la première personne, comme si le candidat écrivait lui-même.',
      'N’invente jamais de diplôme, de logiciel, de mission, de niveau de langue, de résultat ou de compétence.',
      'Utilise exclusivement les informations fournies. Si une information manque, omets-la.',
      'Évite les formules génériques, les superlatifs, les listes de compétences artificielles et le ton manifestement généré par IA.',
      'Fais ressortir les expériences les plus pertinentes pour le poste et relie-les aux missions de l’entreprise.',
      'Pour une candidature spontanée, explique brièvement le type de poste recherché et l’intérêt de rejoindre l’entreprise.',
      'Pour une offre, réponds précisément aux besoins présents dans la description.',
      'Mentionne exactement le nom de l’entreprise et le poste indiqué. Longueur cible : 250 à 330 mots. Pas de titre, pas de commentaire, uniquement la lettre complète.',
    ].join(' ');
    const userPrompt = `PROFIL CANDIDAT\nNom : ${candidate.name}\nZone de mobilité : ${candidate.city}\nIntitulé : ${candidate.headline}\nProfil : ${candidate.summary}\nCompétences : ${candidate.skills.join(', ')}\nOutils : ${candidate.tools.join(', ')}\nExpériences :\n${candidate.experience}\n\nCIBLE\nEntreprise : ${target.company}\nPoste : ${target.position || 'Poste adapté au profil'}\nType : ${target.kind === 'spontaneous' ? 'Candidature spontanée' : 'Réponse à une offre'}\nDescription de l’offre / informations entreprise : ${target.description}\nInformations complémentaires fournies par le candidat : ${target.notes}\n\nRédige la lettre. Ne cite aucun élément de la description d’entreprise comme un fait si le texte ne le confirme pas.`;

    const letter = await claude(systemPrompt, userPrompt);
    res.json({ letter, source: 'ai' });
  } catch (error) {
    console.error(JSON.stringify({ event: req.path, status: 502 }));
    res.status(502).json({ error: 'La génération IA a échoué. Réessayez ou utilisez le modèle local.' });
  }
});

installQueue(app, async (m, cv, simulate, guard, web, live) => {
  const { to, subject, body, letter, company, candidateName } = m;
  const fail = (code: string): never => {
    throw Object.assign(Error(), { code });
  };
  const letterPdf = await renderLetterPdf(letter, candidateName).catch(() => fail('PDF'));
  if (simulate) return;
  if (web && !allowed(m.url)) return { state: 'intervention', reason: 'destination' };
  if (!web && m.kind === 'spontaneous' && m.detected) {
    const source = (m.proof as { source?: string })?.source;
    if (source && posting(source)) {
      const current = await lookup(source, true);
      if (current.closed || invitedEmail(current.text || '') !== m.to) fail('CONTACT');
    }
  }
  const info = m.url ? await lookup(m.url, true) : undefined;
  if (info?.closed) fail('CLOSED');
  if (web) {
    if (m.chrome && !m.chrome.fallback)
      return live
        ? inChrome(m, info?.uuid, cv, letterPdf, guard, live)
        : { state: 'erreur avant transmission', reason: 'chrome_lost' };
    let exposed = false;
    const result = await openWeb(
      {
        resume: m.resume,
        choices: m.choices,
        bpce: m.bpce,
        uuid: info?.uuid,
        url: m.url,
        profile: m.profile,
        letter,
        cv,
        cover: letterPdf,
        fallback: m.chrome?.fallback,
        guard: (phase) => {
          guard(phase);
          if (['fill', 'upload', 'next', 'submit', 'manual'].includes(phase)) exposed = true;
        },
        live,
      },
      m.auto,
    );
    // Only an isolated browser connection failure before any exposure is eligible.
    // Access refusals, ambiguous destinations, challenges and uncertain sends are terminal.
    if (
      m.chrome?.fallback &&
      live &&
      !exposed &&
      result.unavailable &&
      result.reason === 'smart_connection'
    ) {
      guard('fallback');
      live.action('fallback')();
      return inChrome(m, info?.uuid, cv, letterPdf, guard, live);
    }
    return {
      state: result.unavailable
        ? 'erreur avant transmission'
        : result.confirmed
          ? 'confirmé web'
          : result.uncertain
            ? 'incertain'
            : result.filled
              ? 'prérempli'
              : 'intervention',
      reason: result.confirmed ? '' : result.reason || 'review',
    };
  }
  if (
    info &&
    (refused(info.text || '') || (info.email && info.email !== to) || (m.detected && info.email !== to))
  )
    fail('CONTACT');
  const safeCompany = company.replace(/[^a-zA-Z0-9-_]/g, '_').slice(0, 50) || 'Entreprise';

  const transport = createTransport();
  if (!transport) return fail('CONFIG');
  guard('smtp');
  const receipt = await transport.sendMail({
    from: process.env.MAIL_FROM ?? process.env.SMTP_USER,
    to,
    subject,
    text: body,
    attachments: m.followup
      ? []
      : [
          {
            filename: `CV_${candidateName.replace(/[^a-zA-Z0-9-_]/g, '_')}.pdf`,
            content: cv,
            contentType: 'application/pdf',
          },
          {
            filename: `Lettre_motivation_${safeCompany}.pdf`,
            content: letterPdf,
            contentType: 'application/pdf',
          },
        ],
  });
  if (!receipt.accepted?.some((address) => String(address).toLowerCase() === to.toLowerCase()))
    fail('NO_RECEIPT');
});

if (existsSync(resolve(frontendBuild, 'index.html'))) {
  app.use(express.static(frontendBuild));
  app.get('*', (_req, res) => res.sendFile(resolve(frontendBuild, 'index.html')));
}

app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  const message =
    error instanceof multer.MulterError
      ? 'Fichier refusé (10 Mio maximum).'
      : 'Requête invalide ou erreur de stockage.';
  res.status(400).json({ error: message });
});

app.listen(port, '127.0.0.1', () => {
  console.log(`CandidatureFlow API disponible sur http://127.0.0.1:${port}`);
});
