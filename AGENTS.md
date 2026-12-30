# CandidatureFlow

Lire README.md, docs/ARCHITECTURE.md et docs/ROADMAP.md. Utiliser Node 24 et npm ci. Lancer npm run typecheck, npm run build puis npm test avec Chrome installé. Vérifier npm audit et git diff --cached avant publication.

main conserve les versions livrées. Partir de develop sur feature/* ou fix/*, utiliser des commits conventionnels et une PR vers develop. Aucune réécriture de l’historique partagé.

Dépôt public. Ne jamais versionner de profil réel, pièce, export, cache, log privé ni secret. Employer des données fictives et FLOW_DATA temporaire. Ne jamais appeler SMTP en envoi réel pour une recette. La simulation doit sortir avant la création du transport. Ne pas activer de campagne réelle à la place du candidat.

Préserver les contrôles d’origine et le lien entre le CV validé et la campagne. Ne pas contourner de protection de site ni inférer un consentement. Documenter les limites observées et maintenir les tests de non-régression.
