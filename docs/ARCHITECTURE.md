# Architecture locale

React et Vite servent l’interface. Les clés localStorage v1 sont conservées pour ne pas perdre les profils, lettres et dossiers existants. Les exports JSON sont validés avec Zod avant remplacement. Une migration complète nécessitera une sauvegarde préalable et une reprise idempotente par identifiant.

Express écoute uniquement sur la boucle locale. Les mutations exigent une origine locale connue. Ce contrôle ne protège pas contre un processus malveillant du même compte. Ne pas exposer les ports sur Internet. Les données privées sont exclues de Vite et Git.

SQLite via node:sqlite évite un serveur de base distinct et les limites de taille du localStorage pour le PDF. server/store.ts initialise le schéma et valide les documents avec pdf-lib. server/ai.ts ajoute la colonne de coût si absente et conserve les réponses par empreinte de requête. Le cache peut contenir des données personnelles. Les prix et plafonds proviennent du serveur. Les estimations réservent 200 000 tokens entrants et 2 000 sortants avant appel lorsque le budget est actif.

server/jobs.ts limite les appels à trois hôtes fixes, sans redirection. Les filtres et la pagination sont locaux. Une date de fin ou un statut inactif exclut une annonce lorsque la source les fournit. Le titre, l’entreprise et la ville servent à la déduplication. Deux postes identiques peuvent être regroupés.

server/queue.ts enregistre les messages validés dans une transaction. Un seul processus et un seul worker sont prévus. La file compare le SHA-256 du CV courant avant chaque exécution. Les données du message sont retirées au traitement. Une coupure pendant le transfert donne un état incertain à vérifier manuellement. Seules les erreurs de connexion identifiées permettent deux reprises à une minute d’intervalle. Le journal des transitions est disponible sur /api/events. Pour PostgreSQL, extraire les requêtes de ces modules et prévoir une réservation transactionnelle des tâches entre workers avant toute réplication.

L’extension MV3 n’a pas de permission permanente sur les sites. Elle injecte le script sur action explicite et ne dispose ni des clés ni d’un canal privilégié vers le serveur. Les pièces sont choisies dans la fenêtre de l’extension. Aucune validation de formulaire automatique.

## Recherche combinée

Le navigateur lit localement les huit premières pages du PDF (12 000 caractères maximum) avec PDF.js. Le serveur local classe les annonces par correspondance avec les intitulés, les compétences et la ville du profil. Sans texte lisible, le profil reste utilisable. Une demande explicite permet de transmettre le parcours à Claude pour enrichir les intitulés. Aucun texte du profil ne part vers les portails employeurs.

server/discovery.ts utilise une liste de dix portails, un cache de cinq minutes et une agrégation tolérante aux erreurs partielles. Les six portails SmartRecruiters sont limités aux 100 premières offres en France par employeur. Les autres portails peuvent inclure des postes internationaux. Les filtres de contrat dépendent des données et des intitulés disponibles. Le classement reste indicatif.

La restauration initiale lit local-data/profil-candidat.json via une requête POST de même origine si cette sauvegarde existe. Elle complète les champs vides et réunit les compétences et outils sans doublon une fois par stockage navigateur. Sur une machine partagée, tout navigateur ayant accès à cette application locale peut récupérer la sauvegarde. La retirer du répertoire après migration si nécessaire. Le bouton de comparaison Claude affiche chaque proposition avant application. Seuls les champs sélectionnés changent.

Le sélecteur géographique utilise les communes de la région 11 issues de l’[API Découpage administratif](https://geo.api.gouv.fr/communes?codeRegion=11&fields=nom,codeDepartement) du 6 décembre 2026 (données publiques, Licence Ouverte). Le rapprochement est local. Les homonymes franciliens sans code postal sont conservés pour la région mais exclus du filtre départemental quand le département est ambigu.

## Canaux de candidature

Le navigateur consulte /api/contact pour les liens ATS reconnus. shared/posting.ts reconstruit les URL d’API à partir d’identifiants validés. Les appels n’acceptent pas de redirection. Le cache des contacts est local et temporaire. L’extraction heuristique ignore les adresses ambiguës et ne devine pas de destinataire. Un contact saisi ou retiré manuellement reste prioritaire.

Le parcours web assisté utilise Playwright et Chrome sur la machine du serveur, indépendamment de l’extension. /api/web nécessite une confirmation, une offre reconnue et un PDF local. Les redirections inattendues interrompent le remplissage. Une autorisation par URL et une action explicite sont requises pour toute soumission automatique. La table web_attempts interdit une deuxième tentative automatique sur la même référence. Le suivi manuel et les envois web sont distincts de la file SMTP.

### Lots web et recherche spontanée

Le navigateur orchestre le lot web séquentiellement. Le serveur réutilise Chrome avec un contexte distinct par dossier. Les contrôles d’origine et de référence ATS sont répétés à chaque étape. Les sélecteurs Playwright incluent les racines Shadow DOM ouvertes. Les champs sont réexaminés après le rendu. Le navigateur s’arrête sur les questions inconnues et ne valide pas les consentements. Les boutons de navigation ambigus et les soumissions sans URL approuvée restent manuels. Un arrêt interrompt les opérations suivantes. Un rechargement de l’application ne reprend pas la file web automatiquement.

La recherche spontanée combine un répertoire de pages employeur et les annonces publiques du catalogue qui invitent à une candidature spontanée. Les contacts sont dédupliqués par adresse et classés sur le profil. La préparation crée des dossiers spontanés avec la source dans les notes. Le passage à la file SMTP est distinct et requiert une confirmation.
