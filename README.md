# CandidatureFlow

Application locale de recherche, préparation et suivi des candidatures. Node.js 24, npm et Chrome pour les tests navigateur.

## Démarrage

Copier .env.example vers .env uniquement sur une nouvelle installation. Conserver les identifiants sur le serveur.

```sh
npm ci
npm run dev
```

Ouvrir http://127.0.0.1:5173. Express écoute sur 127.0.0.1:8787. Pour servir le build, utiliser npm run build puis npm start. Le stockage du navigateur dépend de l’origine, y compris le port. Conserver la même adresse ou utiliser la sauvegarde JSON avant de changer.

## Première simulation

Sur le Mac déjà configuré, conserve la même adresse dans le navigateur. Les profils et campagnes sont privés. Avant la première mise à jour, suis le [guide des sauvegardes et du retour arrière](docs/SESSIONS.md).

1. Dans **Mon profil**, vérifie le nom, l’adresse et le CV PDF. Les champs séparés du prénom et du nom de famille permettent de préciser les noms composés.
2. Dans **Recherche**, sélectionne les sources ou importe un fichier local. Pour une démonstration sans portail, importe un CSV fictif depuis **Gérer les portails et importer des offres**, puis sélectionne uniquement **Mes imports**.
3. Déplie **Enregistrer et planifier cette recherche**. Garde **Simulation**, enregistre puis ouvre **Sessions** et clique sur **Simuler maintenant**. Le serveur vérifie les pièces et rend les lettres sans créer de transport SMTP ni lancer un navigateur de candidature. Une recherche de portails publics consulte tout de même les sources sélectionnées.
4. Consulte les motifs par dossier. Clique sur **Révoquer** pour désactiver la récurrence. Pour un essai ponctuel sur des courriels déjà prêts, sélectionne-les dans **Mes candidatures** puis utilise **Simuler les e-mails**.

## Voir les formulaires en direct

Ouvre **Sessions → Voir la démo** pour suivre deux curseurs sur des exemples fictifs. La démo fonctionne sans CV et ne crée aucune candidature.

Pour un lot web, sélectionne plusieurs dossiers prêts dans **Mes candidatures**. Choisis de 1 à 3 **Sites en parallèle** puis **Enchaîner les sites**. Le réglage initial est 2. Vérifie les sites et les autorisations dans le récapitulatif avant de confirmer. Le préremplissage peut déjà transmettre tes données.

**Sessions** montre la cible et les actions de chaque curseur sur un schéma sans les valeurs saisies. **Voir dans Chrome** ramène le formulaire au premier plan. **Revoir les gestes** rejoue uniquement l’affichage. Le [guide des sessions](docs/SESSIONS.md) décrit les limites et la reprise.

### Utiliser ton Chrome habituel avec SmartRecruiters

Dans le profil Chrome de ton choix, ouvre `chrome://extensions`. Active le mode développeur puis charge le dossier `extension/` du projet avec **Charger l’extension non empaquetée**. Pour une installation existante, actualise l’extension et vérifie ses nouveaux accès. Recharge CandidatureFlow à l’adresse habituelle et vérifie **Configuration → Extension connectée**.

Dans **Mes candidatures → Enchaîner les sites**, vérifie les offres puis coche **Envoyer automatiquement après validation du lot** si tu souhaites autoriser le dernier clic. Garde l’onglet de l’application ouvert. Le récapitulatif indique les formulaires SmartRecruiters pour lesquels l’extension connectée prend le relais en cas de panne technique avant la saisie. Pour démarrer immédiatement dans le profil courant, coche **Utiliser mon Chrome habituel avec l’extension dès le départ**. Un refus du site arrête uniquement le dossier concerné. Aucun import de profil ou de PDF dans l’extension n’est nécessaire pour un lot. [Parcours et limites](docs/SESSIONS.md#ouvrir-les-formulaires-smartrecruiters).

## Recherche et préparation

Les [sources et conditions d’accès](docs/SOURCES.md) sont documentées séparément. Le registre contient dix employeurs activés au départ et 22 tableaux facultatifs. Les critères avancés combinent contrats, villes et exclusions. Le rayon utilise des coordonnées fournies. Le classement local accepte le texte du profil et les huit premières pages lisibles du CV. La sélection porte sur un instantané de 24 h. Vérifie les références similaires et retire les doublons avant de préparer les dossiers.

Dans **Recherche → Candidatures spontanées**, vérifie le service concerné et les pièces demandées sur le lien de l’employeur. Une adresse d’annonce seule ne justifie pas une spontanée. Les entreprises repérées par La Bonne Boîte ne sont pas des destinataires.

La génération groupée conserve les lettres existantes. Les nouvelles lettres sont enregistrées une par une sur le serveur. Dans le détail, vérifie la provenance et relis les faits, le poste, l’entreprise et les pièces avant toute autorisation. Une lettre prête n’autorise pas un envoi.

## Dossiers prêts et suivi

- **Mes candidatures → Enchaîner les sites** regroupe les lettres prêtes avec un lien, y compris les offres publiques marquées manuelles. Le contrôle distingue les liens assistés, les sites à autoriser et les dossiers à terminer manuellement. Sans sélection, **Vérifier toutes les offres sur site** examine jusqu’à 2 000 offres des résultats filtrés. Relis le récapitulatif avant de lancer un traitement.
- **Configuration → Sites autorisés** permet de retirer une autorisation locale. Une URL saisie dans la configuration du serveur reste gérée par celle-ci.
- **BPCE via RecruitmentPlatform** permet de choisir **Envoyer automatiquement après validation du lot** dans la vérification des sites. Ouvre les notices, précise ta civilité et réponds aux deux questions pour le lot. Confirme les dossiers et leurs destinations. Chrome remplit et envoie les formulaires compatibles, puis le suivi indique les dépôts confirmés et ceux à vérifier. [Conditions et limites du dépôt BPCE](docs/SESSIONS.md#dépôt-bpce).
- **Mon profil** permet d’enregistrer des réponses courantes, d’archiver le PDF actif ou de créer un CV ciblé depuis le texte du profil. Le PDF généré reprend les informations disponibles et réordonne les compétences selon l’offre. Vérifie le contenu et la mise en page avant de l’activer. L’ancien PDF est archivé lors du changement de version.
- **Vue d’ensemble → Réponses et relances** montre les statuts actuels par poste ou source. Importe un message EML ou lance une lecture ponctuelle de ta boîte configurée. Vérifie chaque suggestion avant de l’appliquer. La date J+7 est indicative. Seuls les envois SMTP acceptés peuvent donner lieu à une relance programmée, après validation du destinataire, du texte et de la date. La relance ne contient aucune pièce jointe. Un changement du statut synchronisé, du destinataire, du profil ou du CV bloque la transmission prévue. Une réponse non rapprochée reste inconnue de l’application.
- Au rechargement, une copie locale inchangée peut récupérer les nouvelles offres ajoutées en tête de liste sur le serveur. Le profil et tous les anciens dossiers doivent être identiques.
- **Sessions → Rapprocher les dossiers** compare la copie serveur et le navigateur. Les dossiers locaux sont prioritaires en cas d’identifiant ou de lien équivalent. La confirmation complète le profil et ajoute les dossiers absents. Les deux copies initiales sont archivées dans la base privée. Seule la restauration intégrale remplace les données par celles du serveur.

## Campagnes et planification

- **Préparation** crée les nouveaux dossiers à relire. Le classement est local. Claude ne reçoit le profil et les offres retenues pour les lettres que sur demande.
- **Préremplissage web** utilise par défaut Chrome via Playwright. Un site peut recevoir des données avant le clic final. **Ouvrir le site** reste un lien manuel. Une fois actualisée dans chrome://extensions et connectée, l’extension sert de secours avant toute saisie pour les formulaires SmartRecruiters vérifiés.
- **Envoi autorisé** exige la sélection et la validation des dossiers déjà relus. Chaque référence, sa lettre, les coordonnées et le CV sont figés. Une nouvelle offre reste à valider. Une règle de spontanées ne peut pas réduire le minimum de jours défini par SPONTANEOUS_DAYS. Valide les URL exactes proposées depuis Mes candidatures ou configure AUTHORIZED_APPLICATION_URLS.
- Le serveur doit rester actif et Chrome visible nécessite une session graphique ouverte. Une échéance passée déclenche au plus un passage par règle au réveil. Suspendre un lot interrompt les prochaines actions possibles. Une transmission engagée peut aboutir. Pour arrêter la récurrence, révoque la règle depuis Sessions. L’arrêt global désactive aussi les règles.
- L’option macOS est désactivée par défaut. Après compilation, `npm run login -- preview` affiche le fichier LaunchAgent. `npm run login -- install` l’installe pour la prochaine connexion. `npm run login -- remove` le retire. Le serveur utilise le chemin actuel de Node et du dépôt. Réinstalle l’agent après leur déplacement. Évite de lancer simultanément un second serveur.

## Configuration

Gmail utilise SMTP_HOST=smtp.gmail.com, le port 465 avec SMTP_SECURE=true ou 587 avec SMTP_SECURE=false et STARTTLS obligatoire. Utiliser un mot de passe d’application valide et un expéditeur autorisé. Le plafond par défaut est de 5 envois sur 24 h, réglable par SMTP_DAILY_LIMIT.

ANTHROPIC_API_KEY active Claude. ANTHROPIC_MODEL sélectionne le modèle principal et ANTHROPIC_FAST_MODEL celui des analyses. AI_DAILY_LIMIT vaut 20 appels complets hors cache par défaut. AI_RATES_JSON associe chaque identifiant de modèle à un objet avec input et output en euros par million de tokens. Renseigner ses tarifs contractuels avant d’activer AI_BUDGET_EUR. Sans prix, le coût est inconnu. Avec budget et coûts inconnus, les nouvelles générations sont bloquées. Cette estimation locale n’inclut ni les autres applications ni les réponses interrompues. Contrôler aussi le plafond du fournisseur.

## Données et restauration

Les exports, le cache IA, les documents et les coordonnées ne sont pas chiffrés par l’application. Utiliser un compte privé et un disque chiffré. Sauvegarder le navigateur via Configuration. Pour SQLite, arrêter les tâches puis le serveur et conserver une copie privée de local-data/flow.sqlite. Pour la restauration avec suspension des tâches, consulte [Sessions](docs/SESSIONS.md).

## Recette

```sh
npm run typecheck
npm run build
npm test
node_modules/.bin/playwright-core install chromium --no-shell
npm run test:extension
npm audit --audit-level=high
```

Le test de l’extension nécessite le navigateur de test téléchargé par Playwright et ouvre un profil temporaire. Les tests utilisent des données fictives, une base temporaire et Chrome sans interface. Ils ne testent ni le panneau Finder natif ni la délivrabilité réelle. Voir [architecture](docs/ARCHITECTURE.md) et [travaux restants](docs/ROADMAP.md).
