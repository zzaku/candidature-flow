export const accents = ['#3656d9', '#08776d', '#a34321'];
import { answerNames } from './answers.js';
export const fields = {
  ...answerNames,
  title: 'Civilité',
  privacy: 'Choix de confidentialité',
  choice: 'Réponse obligatoire',
  required: 'Champ obligatoire',
  first: 'Prénom',
  last: 'Nom',
  name: 'Nom complet',
  email: 'E-mail',
  phone: 'Téléphone',
  city: 'Ville',
  letter: 'Lettre',
  cover: 'Lettre PDF',
  cv: 'CV',
};
export type Field = keyof typeof fields;
export const actions = {
  manual: 'À toi dans Chrome · passe à l’étape suivante',
  open: 'Ouverture du site',
  fallback: 'Relais vers l’extension Chrome',
  start: 'Postuler',
  fill: 'Saisie',
  select: 'Sélection',
  option: 'Choix de la ville',
  upload: 'Ajout du fichier',
  next: 'Étape suivante',
  submit: 'Envoi de la candidature',
};
export type Action = keyof typeof actions;
export function isClick(action: Action) {
  return ['start', 'next', 'submit', 'option'].includes(action);
}
// Rectangles in thousandths of the form area. No DOM data or field values.
export type Rect = [number, number, number, number];
export type Layout = { target?: Rect; controls: Rect[] };
export type Frame = {
  seq: number;
  at: number;
  step: number;
  action: Action;
  field?: Field;
  layout?: Layout;
  done: boolean;
};
export type Run = {
  id: number;
  slot: number;
  started: number;
  frames: Frame[];
  result?: { state: string; reason: string; at: number };
};
export type Board = { runs: Run[]; held: number[]; capacity?: number };
export const windowLimit = 4;
