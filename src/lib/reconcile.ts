import type { Application } from '../types';
import { identity } from '../../shared/identity';
export function reconcile(local: Application[], other: Application[]) {
  const ids = new Set(local.map((a) => a.id));
  const links = new Set(local.filter((a) => a.offerUrl).map((a) => identity(a.offerUrl)));
  const extra = other.filter((a) => !ids.has(a.id) && (!a.offerUrl || !links.has(identity(a.offerUrl))));
  return [...local, ...extra];
}
