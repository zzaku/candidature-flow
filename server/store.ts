import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { PDFDocument } from 'pdf-lib';

const dir = process.env.FLOW_DATA || 'local-data';
mkdirSync(dir, { recursive: true, mode: 0o700 });
export const db = new DatabaseSync(dir + '/flow.sqlite');
db.exec(`PRAGMA secure_delete=ON;
 CREATE TABLE IF NOT EXISTS cv(id INTEGER PRIMARY KEY CHECK(id=1), pdf BLOB NOT NULL);
 CREATE TABLE IF NOT EXISTS ai(hash TEXT PRIMARY KEY, model TEXT, result TEXT, tokens INTEGER, created INTEGER);
 PRAGMA user_version=1;`);

export async function validPdf(bytes: Buffer) {
  if (
    bytes.length > 10485760 ||
    !bytes.subarray(0, 5).equals(Buffer.from('%PDF-')) ||
    !bytes.subarray(-1024).includes('%%EOF')
  )
    return false;
  try {
    const doc = await PDFDocument.load(bytes, { throwOnInvalidObject: true });
    return doc.getPageCount() > 0;
  } catch {
    return false;
  }
}
