# CandidatureFlow

Application locale de recherche, préparation et suivi des candidatures. Node.js 24, npm et Chrome pour les tests navigateur.

## Démarrage

Copier .env.example vers .env uniquement sur une nouvelle installation. Conserver les identifiants sur le serveur.

```sh
npm ci
npm run dev
```

Ouvrir http://127.0.0.1:5173. Express écoute sur 127.0.0.1:8787. Pour servir le build, utiliser npm run build puis npm start. Le stockage du navigateur dépend de l’origine, y compris le port. Conserver la même adresse ou utiliser la sauvegarde JSON avant de changer.

## Parcours

1. Dans Configuration, restaurer un profil JSON ou une sauvegarde. Dans Mon profil, choisir ou déposer un CV PDF non chiffré de 10 Mio maximum. L’extraction transmet le document à Claude après confirmation. Vérifier le résultat avant remplacement.
2. Dans Recherche, cliquer sur Voir les offres sans rien saisir ou importer directement le CV PDF. La recherche combine trois sources sur dix portails employeurs prédéfinis. Le texte du CV et le profil servent au classement local. Affiner avec Claude transmet le parcours et le texte extrait pour suggérer des métiers. Les filtres de contrat, ville et métier sont facultatifs. Ouvrir le lien d’origine pour vérifier sa disponibilité et ajouter les annonces au suivi. Une adresse de contact autorisée doit être renseignée pour SMTP.
3. Pour les démarches spontanées, ajouter un dossier ou coller un CSV dans Mes candidatures avec les colonnes Entreprise, Poste, Email, Site, Type, Description et URL. Utiliser le type spontanée.
4. Générer et relire les lettres. Sans Claude disponible, un modèle local reprend le profil. La génération distante transmet le profil professionnel, les notes et la cible. Ne pas y mettre de secrets.
5. Sélectionner des dossiers prêts et cliquer sur Simuler les e-mails. La simulation produit la lettre PDF sans contacter SMTP. Pour une campagne réelle uniquement, choisir la date locale puis Envoyer par e-mail et confirmer les destinataires. Le serveur doit fonctionner au départ prévu. Une tâche échue reprend au démarrage. Arrêter les tâches en attente avant de modifier ou supprimer les dossiers associés. Un transfert commencé peut aboutir.
6. Dans chrome://extensions, activer le mode développeur puis charger le dossier extension décompressé. Importer le profil exporté, choisir les pièces uniquement sur un site de confiance et relancer le préremplissage à chaque étape. Vérifier les champs et soumettre manuellement.

## Configuration

Gmail utilise SMTP_HOST=smtp.gmail.com, le port 465 avec SMTP_SECURE=true ou 587 avec SMTP_SECURE=false et STARTTLS obligatoire. Utiliser un mot de passe d’application valide et un expéditeur autorisé. Le plafond par défaut est de 5 envois sur 24 h, réglable par SMTP_DAILY_LIMIT.

ANTHROPIC_API_KEY active Claude. ANTHROPIC_MODEL sélectionne le modèle principal et ANTHROPIC_FAST_MODEL celui des analyses. AI_DAILY_LIMIT vaut 20 appels complets hors cache par défaut. AI_RATES_JSON associe chaque identifiant de modèle à un objet avec input et output en euros par million de tokens. Renseigner ses tarifs contractuels avant d’activer AI_BUDGET_EUR. Sans prix, le coût est inconnu. Avec budget et coûts inconnus, les nouvelles générations sont bloquées. Cette estimation locale n’inclut ni les autres applications ni les réponses interrompues. Contrôler aussi le plafond du fournisseur.

## Données et restauration

Les exports, le cache IA, les documents et les coordonnées ne sont pas chiffrés par l’application. Utiliser un compte privé et un disque chiffré. Sauvegarder le navigateur via Configuration. Pour SQLite, arrêter les tâches puis le serveur et conserver une copie privée de local-data/flow.sqlite. Pour restaurer, serveur arrêté, conserver la base actuelle à part, remettre la copie et redémarrer. Ne jamais restaurer de file contenant des envois réels en attente sans vérifier les destinataires et l’historique SMTP.

## Recette

```sh
npm run typecheck
npm run build
npm test
npm audit
```

Les tests utilisent des données fictives, une base temporaire et Chrome sans interface. Ils ne testent ni le panneau Finder natif ni la délivrabilité réelle. Voir [architecture](docs/ARCHITECTURE.md) et [travaux restants](docs/ROADMAP.md).


## Envoyer une lettre prête

Dans Mes candidatures, chaque ligne indique les actions disponibles. Les adresses identifiables dans le texte ou dans les annonces publiques SmartRecruiters, Greenhouse et Lever sont proposées automatiquement. Vérifier le destinataire avant confirmation. Les dossiers sans adresse ne bloquent pas le groupe e-mail. Une candidature spontanée se prépare dans le détail d’un dossier avec adresse.

Sur une annonce compatible, Postuler sur le site propose d’ouvrir une fenêtre Chrome distincte et de transmettre les coordonnées, le CV et la lettre PDF. Le site peut recevoir les pièces dès le préremplissage. Les formulaires non reconnus, contrôles de sécurité et questions manquantes sont à traiter manuellement. Le lien direct et le téléchargement de lettre restent disponibles. Après confirmation du recruteur, utiliser Confirmer le dépôt sur le site.

La soumission automatique est désactivée par défaut. Réserver AUTHORIZED_APPLICATION_URLS aux URL exactes autorisées par le recruteur et le portail. Une activation explicite par dossier reste requise. Seuls les formulaires simples reconnus sans ambiguïté sont éligibles. Une tentative automatique sans accusé de réception doit être vérifiée manuellement.

### Traiter plusieurs dossiers

Dans Mes candidatures, sélectionner les lettres prêtes puis **Enchaîner les sites**. Le récapitulatif distingue le préremplissage et les soumissions expressément autorisées. Les étapes de navigation reconnues se suivent dans Chrome. Laisser l’application et le serveur ouverts. **Arrêter le lot web** interrompt les prochaines actions, sans rappeler une transmission déjà effectuée.

Les dossiers en attente de validation restent dans Chrome. Une demande de consentement, un champ inconnu, un CAPTCHA ou un refus du portail suspend le dossier. La sélection passe au suivant. Une lettre prête ou un formulaire rempli ne prouve pas la réception. Sans URL explicitement autorisée, le dernier clic reste manuel.

Dans Recherche, choisir **Candidatures spontanées**, puis la zone et **Trouver des employeurs avec e-mail**. Les résultats réunissent un annuaire initial de six destinataires et les invitations explicites trouvées sur les portails configurés. Les pages sources sont consultables sur chaque fiche. Une adresse publiée ne garantit pas la délivrabilité. Sélectionner les contacts puis **Préparer la sélection** pour créer les dossiers et générer leurs lettres avec le mode configuré. Relire, simuler puis confirmer le lot SMTP. Le plafond d’envoi reste applicable.
