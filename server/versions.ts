import PDFDocument from 'pdfkit';
import type { Express } from 'express';
import { z } from 'zod';
import { db, workspace, hash, transaction } from './store.js';
import { relevantProfile } from '../shared/review.js';
import type { Application, CandidateProfile } from '../src/types.js';

export function renderResume(profile: CandidateProfile, job: Application) {
  const p = relevantProfile(profile, job);
  return new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 52, info: { Title: 'CV' } });
    const pages: Buffer[] = [];
    doc
      .on('data', (b) => pages.push(b))
      .on('end', () => resolve(Buffer.concat(pages)))
      .on('error', reject);
    doc.font('Helvetica-Bold').fontSize(25).fillColor('#1b2b48').text(p.name);
    doc
      .moveDown(0.3)
      .fontSize(14)
      .fillColor('#264bb3')
      .text('Candidature · ' + job.position);
    doc
      .moveDown(0.8)
      .font('Helvetica')
      .fontSize(10)
      .fillColor('#32435f')
      .text([p.email, p.phone, p.city].filter(Boolean).join('   /   '));
    for (const [heading, body] of [
      ['Présentation', p.summary],
      ['Compétences', p.skills.join('  ·  ')],
      ['Expérience', p.experience],
      ['Outils', p.tools.join('  ·  ')],
    ]) {
      if (!body?.trim()) continue;
      if (doc.y > 710) doc.addPage();
      doc.moveDown(1.3).fontSize(12).font('Helvetica-Bold').fillColor('#264bb3').text(heading.toUpperCase());
      doc.moveDown(0.4).fontSize(11).font('Helvetica').fillColor('#17263e').text(body, { lineGap: 3 });
    }
    doc.end();
  });
}
function store(label: string, pdf: Buffer) {
  db.prepare('insert or ignore into resumes values(?,?,?,?)').run(
    hash(pdf),
    label.slice(0, 200),
    pdf,
    Date.now(),
  );
}
export function installVersions(app: Express) {
  const list = () => db.prepare('select id,label,created from resumes order by created desc').all();
  app.get('/api/resumes', (_, res) => res.json(list()));
  app.post('/api/resumes', async (req, res, next) => {
    try {
      const { label, id, revision } = z
        .object({
          label: z.string().trim().min(1).max(200),
          id: z.string().uuid().optional(),
          revision: z.string(),
        })
        .parse(req.body);
      const w = workspace(),
        job = w?.applications.find((a: Application) => a.id === id);
      if (
        w?.revision !== revision ||
        (id &&
          (!job?.position || !w.profile.name || (!w.profile.experience.trim() && !w.profile.skills.length)))
      )
        return void res
          .status(409)
          .json({ error: 'Vérifie ton nom, tes compétences, le poste et la sauvegarde.' });
      const data = id ? await renderResume(w.profile, job) : db.prepare('select pdf from cv').get()?.pdf;
      if (!data) return void res.status(400).json({ error: 'Aucun CV actif.' });
      store(label, Buffer.from(data as Uint8Array));
      res.json(list());
    } catch (e) {
      next(e);
    }
  });
  app.get('/api/resumes/:id', (req, res) => {
    const data = db.prepare('select pdf from resumes where id=?').get(req.params.id)?.pdf;
    if (!data) return void res.sendStatus(404);
    res.type('application/pdf').send(Buffer.from(data as Uint8Array));
  });
  app.post('/api/resumes/:id/use', (req, res) => {
    const data = db.prepare('select pdf from resumes where id=?').get(req.params.id)?.pdf;
    if (
      !data ||
      req.body.reviewed !== true ||
      db.prepare("select 1 from campaigns where state in ('active','pause')").get()
    )
      return void res
        .status(409)
        .json({ error: 'Valide la version et termine les lots en cours avant de changer de CV.' });
    transaction(() => {
      const old = db.prepare('select pdf from cv').get()?.pdf;
      if (old) store('CV précédent', Buffer.from(old as Uint8Array));
      db.prepare('insert or replace into cv values(1,?)').run(data);
    });
    res.json(list());
  });
  app.delete('/api/resumes/:id', (req, res) => {
    db.prepare('delete from resumes where id=?').run(req.params.id);
    res.json(list());
  });
}
