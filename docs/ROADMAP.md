# Feuille de route et critères de recette

1. P0 • Confidentialité et livraison. Préserver main, isoler les données privées, installer depuis le verrou, compiler les deux projets et tester en CI. Auditer chaque diff public.
2. P0 • Documents. Un PDF valide survit au redémarrage. Annulation, corruption et dépassement de 10 Mio conservent le document précédent. Tester Finder manuellement et Chrome avec un profil vierge.
3. P0 • Connexions. Tester SMTP avec verify et Claude avec la liste des modèles. Aucun envoi pendant les tests. Rejeter les requêtes intersites.
4. P1 • Recherche. Comparer deux sources sur des fixtures, filtrer lieu et contrat, exclure les annonces closes, paginer puis importer sans doublon. Ajouter France Travail par OAuth, flux entreprises et intérim, SmartRecruiters, Workday et alertes via accès autorisés. Pour Indeed, LinkedIn, HelloWork et WTTJ, obtenir une licence ou importer les alertes fournies par le candidat.
5. P1 • Claude. Vérifier extraction sur CV synthétique, justification des scores, messages et lettres. Refuser toute expérience sans preuve. Contrôler cache, plafond de dépenses et prix par modèle.
6. P1 • Campagnes. Simuler deux fois sans SMTP, vérifier reprise SQLite, quotas, arrêt et journal. Ne jamais réessayer automatiquement un envoi incertain. Valider les destinataires et les pièces avant activation.
7. P2 • Extension. Tester chaque étape sur formulaires fictifs, pièces jointes, CAPTCHA, consentements et confirmation. Autoriser une soumission uniquement après vérification des règles du site et activation explicite.
8. P2 • Exploitation. Restaurer les sauvegardes sur une installation vierge, contrôler les statistiques, les relances et le rendu mobile. Valider le parcours complet sur macOS.

## État de la première livraison

- Recette locale réussie pour le typage, le build, l’import PDF automatisé dans Chrome, la restauration du CV, les rejets intersites, la simulation, l’arrêt, la déduplication, les formulaires fictifs et la lecture JSON. Vérifier encore le sélecteur macOS interactif.
- Connexions SMTP et Anthropic vérifiées sans envoi de candidature. Lettre fictive et réutilisation du cache vérifiées. Extraction PDF et analyse distantes vérifiées sur données fictives. Tester encore la qualité des adaptations et la gestion des réponses partielles. Le choix du modèle repose sur la configuration, sans collecte automatique des tarifs.
- Greenhouse, Lever et SmartRecruiters interrogés. Étendre les sources, la pagination distante et la synchronisation des expirations. L’import du CSV couvre les listes préparées manuellement.
- Campagnes sur sélection validée, sans prospection automatique de nouvelles cibles. Ajouter des règles sauvegardées, un aperçu des exclusions et des tests SMTP sur serveur factice. Les montants affichés sont estimatifs.
- Extension sur action utilisateur, pièces jointes et reconnaissance de champs. Restent les adaptateurs ATS spécialisés, un appairage local, la remontée des confirmations et les soumissions limitées aux sites autorisés.
- Sauvegarde du navigateur disponible. Automatiser la restauration SQLite hors ligne avec neutralisation des anciennes tâches. Le calendrier propose J+7 sans relance automatique.

## Recette du 7 décembre 2026

- Lots de formulaires et candidatures spontanées intégrés. Tester régulièrement les parcours publics autorisés sur des environnements de démonstration fournis par les employeurs. Le refus HTTP 403 observé sur SmartRecruiters interdit de conclure au bon fonctionnement de ce formulaire réel.
- Étendre et revalider le répertoire de contacts publiés. Surveiller les changements de consignes. L’absence d’adresse publique ne doit jamais conduire à en deviner une.
