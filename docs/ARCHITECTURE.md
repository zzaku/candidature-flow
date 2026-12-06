# Architecture locale

React et Vite servent l’interface. Les clés localStorage v1 sont conservées pour ne pas perdre les profils, lettres et dossiers existants. Les exports JSON sont validés avec Zod avant remplacement. Une migration complète nécessitera une sauvegarde préalable et une reprise idempotente par identifiant.

Express écoute uniquement sur la boucle locale. Les mutations exigent une origine locale connue. Ce contrôle ne protège pas contre un processus malveillant du même compte. Ne pas exposer les ports sur Internet. Les données privées sont exclues de Vite et Git.

SQLite via node:sqlite évite un serveur de base distinct et les limites de taille du localStorage pour le PDF. server/store.ts initialise le schéma et valide les documents avec pdf-lib. server/ai.ts ajoute la colonne de coût si absente et conserve les réponses par empreinte de requête. Le cache peut contenir des données personnelles. Les prix et plafonds proviennent du serveur. Les estimations réservent 200 000 tokens entrants et 2 000 sortants avant appel lorsque le budget est actif.

server/jobs.ts limite les appels à trois hôtes fixes, sans redirection. Les filtres et la pagination sont locaux. Une date de fin ou un statut inactif exclut une annonce lorsque la source les fournit. Le titre, l’entreprise et la ville servent à la déduplication. Deux postes identiques peuvent être regroupés.

server/queue.ts enregistre les messages validés dans une transaction. Un seul processus et un seul worker sont prévus. La file compare le SHA-256 du CV courant avant chaque exécution. Les données du message sont retirées au traitement. Une coupure pendant le transfert donne un état incertain à vérifier manuellement. Seules les erreurs de connexion identifiées permettent deux reprises à une minute d’intervalle. Le journal des transitions est disponible sur /api/events. Pour PostgreSQL, extraire les requêtes de ces modules et prévoir une réservation transactionnelle des tâches entre workers avant toute réplication.

L’extension MV3 n’a pas de permission permanente sur les sites. Elle injecte le script sur action explicite et ne dispose ni des clés ni d’un canal privilégié vers le serveur. Les pièces sont choisies dans la fenêtre de l’extension. Aucune validation de formulaire automatique.
