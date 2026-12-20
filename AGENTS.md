# Event Ticket Plus — Dashboard

Application Vue 3 + Composition API + TypeScript + Pinia (Vite) pour visualiser
les participants d'événements issus d'un site WordPress (The Events Calendar /
Event Tickets Plus).

## Commandes

- `npm run dev` : serveur de développement
- `npm run test:unit -- run` : tests Vitest
- `npm run lint` : oxlint + eslint (avec --fix)
- `npm run build` : type-check (vue-tsc) + build Vite
- `npm run format` : Prettier

## Configuration

- Copier `.env.example` en `.env` et renseigner `VITE_WP_API_URL`
  (URL du site WordPress, sans slash final).
- Authentification Basic optionnelle : `VITE_WP_AUTH_USER` et
  `VITE_WP_AUTH_PASSWORD` (mot de passe applicatif WordPress). Si définis,
  un en-tête `Authorization: Basic …` est ajouté à chaque requête API.
- API consommées : `/wp-json/tribe/events/v1/events` et
  `/wp-json/tribe/tickets/v1/attendees?event=<id>`.

## Internationalisation

- vue-i18n (composition, `legacy: false`). Locales : `fr` (défaut), `en`, `de`
  dans `src/i18n/` ; `fr.ts` est la référence (`satisfies typeof fr` dans les
  autres). Locale persistée dans `localStorage` (`etp-locale`). Les tests qui
  montent des composants utilisent `createTestI18n()` de `src/test/i18n.ts`.

## Comportements métier

- Thème clair uniquement (les styles utilisent les variables `--color-*` de
  `src/assets/base.css`, pas de media query sombre).
- Le dashboard n'affiche que les événements publics et actifs (`fetchEvents` :
  `status` = publish et `end_date`/`start_date` >= aujourd'hui). Le endpoint
  events ne renvoie par défaut que les événements à venir (`start_date` >=
  maintenant) : `fetchEvents` force donc `start_date=2000-01-01` et pagine
  toutes les pages pour inclure les événements **en cours** (commencés mais
  pas terminés), puis filtre côté client. Un participant n'est affiché que si
  son événement est public et actif.
- Le endpoint attendees **ignore totalement le paramètre `event=`** (même
  réponse quelle que soit la valeur sur wach-auf.com) : `fetchAttendees`
  récupère toutes les pages et filtre côté client sur `post_id` (= id de
  l'événement propriétaire). Le endpoint tickets ignore aussi `event=`.
- Check-in/out : `PATCH /wp-json/tribe/tickets/v1/attendees/{id}` avec le
  paramètre **`check_in`** (et non `checked_in`, qui est en lecture seule).
- Groupes de travail : pas de champ WP — assignations persistées **côté
  serveur dans SQLite** (`GET/PUT /api/groups?event=<id>`, base
  `/data/groups.db` via `node:sqlite` embarqué dans Node (≥ 22.13) — table
  `attendee_group(event_id, attendee_id, group_number)` : une ligne par
  participant, réécrite à chaque changement ; accès :
  `server/groupsDb.mjs`, validation : `server/groupsStore.mjs`) et
  **partagées entre tous les clients connectés** (manuels comme
  automatiques). Migration automatique depuis l'ancien format
  `groups-<eventId>.json` au premier chargement. localStorage
  (`etp-groups:<eventId>`) n'est plus qu'un cache hors-ligne.
  `autoAssignGroups` conserve les groupes existants et ne répartit que les
  participants sans groupe (comble le groupe le moins rempli).
- Liste d'exclusion par événement (table `event_group_exclusion`) : dès
  qu'un participant exclu est présent, **le groupe 1 est réservé** — les
  exclus y sont assignés par défaut (à l'ajout de l'email et lors de la
  répartition), et `autoAssignGroups` répartit les autres sur les groupes
  2..N (un non-exclus en groupe 1 est déplacé). Retirer un email de la
  liste libère son siège en groupe 1. Le groupe 1 n'est **pas attribuable
  manuellement** (`setGroup` refuse et le sélecteur n'offre plus le
  groupe 1 ; un exclu voit une pastille fixe « 1 » à la place) — les
  assignations manuelles 2..N sont respectées. Gérée dans la fenêtre « Impression »
  (champ autocomplete alimenté par les emails des participants), toast à
  chaque ajout/retrait. Les participants exclus sont marqués d'une icône ⊘
  à côté de leur nom dans le tableau (`AttendeeTable`, prop
  `excludedEmails`).
- Notifications : store Pinia `src/stores/notifications.ts` + composant
  `ToastList.vue` monté dans `App.vue` (auto-dismiss 4 s, aria-live).
- Design du badge (modèle « Wach Auf Gelsenkirchen 2026 ») : cadre arrondi,
  bandeau tramé (points) avec titre gras italique sur 1–2 lignes
  (`customTitle`, « \n » = 2e ligne, sinon coupure auto), nom centré en
  grand, « Gruppe: N » en petit, puis options (billet, email, champs) ;
  noir et blanc, Arial. Même rendu dans `badgeCanvas.ts` (QL-800) et la
  fenêtre d'impression classique (`printBadge`). Défauts : titre + nom +
  groupe (logo, email, billet désactivés).
- Impression du badge possible uniquement si le participant est
  checké ET a un groupe. Config badge (et autres paramètres applicatifs)
  persistée **côté serveur** (`GET/PUT /api/settings?key=<clé>`, table
  `app_settings` de `/data/groups.db`) et partagée entre tous les
  utilisateurs connectés ; localStorage (`etp-badge-config`) n'est qu'un
  cache hors-ligne. Service front : `src/services/settingsApi.ts`,
  normalisation : `normalizeBadgeConfig` dans `src/types/badge.ts`.
- Impression directe Brother QL-800 (sans dialogue) : le front rend le badge
  en canvas au **format configuré** (`labelWidthMm`/`labelLengthMm` de
  `BadgeConfig`, défaut **62 × 60 mm** ; rouleaux 62/54/50/38/29/12 mm,
  longueur 25–200 mm ; l'image fait largeur imprimable × (longueur − 2 × 35
  points d'avance) ; bouton « étiquette de test » ; le rouleau est envoyé à
  l'agent dans le champ `label` du POST /print) (696 px @ 300 dpi en 62 mm — `src/services/badgeCanvas.ts`, contenu
  commun avec l'impression HTML via `badgeContent()` de `DashboardView`) et
  POSTe le PNG à un **agent local** tournant sur le PC relié à l'imprimante
  en USB (`server/printAgent.mjs`, Node sans dépendances, `npm run
  print-agent`). Backend `windows` (défaut sous Windows) : l'agent convertit
  lui-même le PNG en commandes raster Brother (`server/ql800Raster.mjs`) et
  l'envoie en RAW au spouleur (imprimante « Brother QL-800 » du pilote
  officiel) via **un worker PowerShell persistant** (démarrer PowerShell +
  Add-Type coûte ~5 s sur ce PC : ne pas relancer par impression). Backend
  `brother_ql` (défaut ailleurs) : CLI Python `brother_ql`. Logique pure
  testable : `server/ql800Print.mjs`, `server/ql800Raster.mjs`.
  L'URL de l'agent est **propre au poste** : localStorage `etp-ql800-agent`
  uniquement (`src/types/ql800.ts`), jamais partagée côté serveur. En cas
  d'échec, repli automatique sur la fenêtre d'impression classique. Pastille
  d'état dans l'en-tête du dashboard (`PrinterStatus.vue`) : `/healthz` de
  l'agent renvoie un `code` (ready, not_found, disconnected — périphérique
  USBPRINT du port absent —, offline, no_media, cover_open, jammed,
  backend_missing, error), contrôlé au montage, toutes les 30 s (onglet
  visible) et via « Vérifier » (toast). Config
  agent via env : `QL800_BACKEND/HOST/PORT/MODEL/PRINTER/LABEL`. Guide
  d'installation Windows (pilote Brother) : `Doc/brother-ql800-windows.md`,
  **affiché aussi dans l'app** (route protégée `/docs/ql800`,
  `Ql800DocsView.vue`, import Vite `?raw`, rendu par le Markdown sûr
  maison `src/services/markdown.ts` — tout échappé sauf `<kbd>`). La
  pastille d'état propose le lien « Guide d'installation » (nouvel onglet)
  dès que l'imprimante n'est pas disponible ; lien aussi dans la modale
  « Impression ». Tests montant des composants avec liens : `createTestRouter()`
  de `src/test/router.ts`.

## Déploiement (Docker)

- `docker compose up` (lit le `.env` local, jamais inclus dans l'image) ou
  `docker build -t event-ticket-plus-dashboard .` + `docker run -p 8080:8080
  -e VITE_WP_API_URL=… -e SUPERUSER_EMAIL=… …`
- Le runtime est un serveur Node (`server/index.mjs`) : SPA statique +
  `/api/auth` (login par email) + `/api/access-list` (superuser) +
  `/config.js` dynamique.
- Authentification : liste des emails autorisés dans
  `/data/allowed-emails.json` (volume, inaccessible via HTTP) ; le superuser
  vient de `SUPERUSER_EMAIL`. Logique pure testable : `server/accessList.mjs`.
  Sessions : tokens en mémoire (12 h) — redémarrage du conteneur = re-login.
- **Proxy WP** : le front n'a aucun identifiant WordPress — il appelle
  `/wp-api/*` avec le token de session ; le serveur ajoute le Basic auth
  (`WP_AUTH_*` / `VITE_WP_*` en env) et relaie `GET`/`PATCH`.
- En dev, `/api` et `/wp-api` sont proxifiés vers `localhost:8890` (lancer :
  `DATA_DIR=/tmp/etp-data SUPERUSER_EMAIL=… WP_API_URL=… WP_AUTH_USER=…
  WP_AUTH_PASSWORD=… PORT=8890 node server/index.mjs`).

## Spécificités de l'environnement

- IPv6 cassée vers registry.npmjs.org : préfixer les commandes npm avec
  `NODE_OPTIONS=--dns-result-order=ipv4first`.
- Node 26 LTS (nvm-windows : `nvm use 26.15.1`, image Docker `node:26-alpine`).
  Avec npm 11, `npm ci` / `npm install` fonctionnent sans
  `--legacy-peer-deps` (le bug « edgesOut » était celui de npm 10.9).
- Node ≥ 25 expose un `localStorage` global qui masque celui de jsdom :
  `vitest.config.ts` passe `--no-experimental-webstorage` aux workers.
