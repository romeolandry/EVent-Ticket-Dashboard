# Plan: turn the Event Ticket Dashboard into a WordPress plugin

> **Audience:** an AI coding agent working in this repository.
> **Goal:** ship a WordPress plugin that provides the same attendee dashboard
> (events, attendees, check-in/out, work groups, badge printing on a Brother
> QL-800) **inside the WordPress site**, with WordPress users and roles for
> access, all configuration in the plugin's admin panel, and direct printing
> from the WordPress site.
>
> Read this whole file before writing code. Work phase by phase (section 13).
> Do not start a phase until the previous phase's acceptance criteria pass.
> Decisions marked **[CONFIRM]** must be confirmed by the human before you
> implement them. Ask once, at the start, all together (section 4).

---

## 1. Requirements

| # | Requirement | Where addressed |
|---|---|---|
| R1 | Authentication uses **WordPress users**. Only users with **specific roles** can open the dashboard. | §6 |
| R2 | **All configuration** moves to the plugin's **admin panel**: no `.env` file, no Docker, no email allow-list. | §9 |
| R3 | The **Brother QL-800** can be used **from the WordPress site** (direct printing, no print dialog). | §11 |
| R4 | Existing business behaviour is preserved (groups, exclusions, check-in, badge design, label size). | §12 |

Out of scope unless the human asks: multisite network activation, payment and
ticket sales, editing attendees, a non-QL printer.

---

## 2. What exists today (source project)

Read `AGENTS.md` first. It is the authoritative list of business rules
(in French). Summary:

| Part | Files | Role today |
|---|---|---|
| Vue 3 SPA (TypeScript, Pinia, vue-i18n fr/en/de, Vite) | `src/` | Dashboard UI |
| Node server | `server/index.mjs` | Serves the SPA, email login (`/api/auth`), access list, WordPress proxy (`/wp-api/*` with Basic auth), groups and settings API |
| SQLite storage | `server/groupsDb.mjs`, `server/groupsStore.mjs` | Tables `attendee_group`, `event_group_count`, `event_group_exclusion`, `app_settings` |
| Email allow-list | `server/accessList.mjs`, `/data/allowed-emails.json` | Who may log in; `SUPERUSER_EMAIL` manages it |
| WordPress data | `src/services/wpApi.ts` | TEC `/tribe/events/v1/events`, Event Tickets `/tribe/tickets/v1/attendees`, `PATCH …/attendees/{id}` with `check_in` |
| Badge rendering | `src/services/badgeCanvas.ts` | Canvas at the exact label size (default 62 × 60 mm, 300 dpi) |
| Print agent (runs on the reception PC) | `server/printAgent.mjs`, `server/ql800Print.mjs`, `server/ql800Raster.mjs` | `POST /print` (PNG), `GET /healthz`. Windows spooler RAW backend, `brother_ql` on Linux |
| Printer status and guide | `src/components/PrinterStatus.vue`, `src/views/Ql800DocsView.vue`, `src/services/markdown.ts`, `Doc/brother-ql800-windows.md` | Live status badge, in-app installation guide |
| Tests | `src/**/__tests__`, `server/__tests__` | Vitest, 265 tests |

Known pain point that the plugin removes: the Node proxy needs a WordPress
**application password** (`VITE_WP_AUTH_*`). Inside WordPress the plugin reads
the data directly with PHP, as the logged-in user, so **no application
password is needed at all**.

---

## 3. Target architecture

```
Browser (reception PC, logged into WordPress)
  │
  ├── wp-admin › "Teilnehmer-Dashboard" (admin page, capability etp_view_dashboard)
  │     └── Vue SPA (built assets shipped in the plugin)
  │           │  fetch + X-WP-Nonce (cookie auth)
  │           ▼
  │     WordPress REST API  /wp-json/etp/v1/*   (plugin, PHP)
  │           ├── The Events Calendar / Event Tickets PHP APIs (events, attendees, check-in)
  │           ├── custom tables  {prefix}etp_*   (groups, group counts, exclusions)
  │           └── options        etp_*           (badge, printer, access settings)
  │
  └── http://127.0.0.1:9100  print agent (same PC, Node, unchanged protocol)
        └── Windows spooler RAW ──USB──▶ Brother QL-800
```

The print agent **stays a local program**. A website cannot reach a USB
printer that uses the Brother Windows driver. WebUSB cannot claim a device
the OS driver owns, so the browser must talk to the agent.

---

## 4. Decisions

Recommended defaults are in **bold**. Confirm the **[CONFIRM]** items with
the human before Phase 1, in one message.

| # | Decision | Recommendation | Why |
|---|---|---|---|
| D1 | Where the dashboard lives | **wp-admin menu page** `admin.php?page=etp-dashboard` (optional later: a front-end shortcode) | wp-admin already enforces login, nonces and the session-expiry modal |
| D2 | Roles **[CONFIRM]** | **New role "Event-Team" (`etp_event_staff`)** with `read` + `etp_view_dashboard`. Administrators always have access. The admin panel lets you add other existing roles. | Matches "only users with a specific role" |
| D3 | How roles map to access | **Runtime mapping through the `user_has_cap` filter** from an option (list of role slugs), not by changing role capabilities in the database | Reversible, no leftovers on uninstall |
| D4 | Data access | **PHP APIs of The Events Calendar and Event Tickets**, behind a repository class. Fallback: internal `rest_do_request()`. | No HTTP, no application password, works for staff without `edit_posts` |
| D5 | Per-event settings **[CONFIRM]** | **Group count and exclusion list are edited in the admin panel** (Events tab). The dashboard keeps the *operations*: assign group, auto-assign, check-in, print. | Requirement R2: "all configuration in the admin panel" |
| D6 | Print agent URL **[CONFIRM]** | **Site-wide default in the admin panel**, plus an optional **per-browser override** in the dashboard (localStorage) | The agent runs on each reception PC; one PC may differ |
| D7 | Code organisation **[CONFIRM]** | **Plugin in `wp-plugin/` in this repository; shared Vue source through a platform adapter** (`src/platform/standalone` and `src/platform/wordpress`, chosen by a Vite alias). The Docker version keeps working. | One badge renderer and one business logic, no fork. If coupling is too high, a one-time copy is acceptable. Say so in your report. |
| D8 | Minimum versions | **WordPress ≥ 6.5** (`wp_enqueue_script_module`), **PHP ≥ 8.1**, The Events Calendar 6.x, Event Tickets 5.x (Plus optional) | Script modules for Vite's ES build |
| D9 | Event Tickets Plus in tests **[CONFIRM]** | Develop against **Event Tickets (free)**; the human provides the Plus zip if attendee meta fields must be tested | Plus is commercial and not downloadable |
| D10 | Real-time sync | **Keep today's behaviour** (state loaded when an event is selected, saved on change). Optional: poll every 30 s while the tab is visible (Phase 8). | Same as the current app |

---

## 5. Plugin layout

```
wp-plugin/etp-dashboard/
├── etp-dashboard.php            # plugin header, bootstrap, constants
├── uninstall.php                # opt-in data removal (§9.5)
├── readme.txt                   # WordPress.org-style readme
├── composer.json                # PSR-4 autoload "Etp\\" => "includes/"
├── includes/
│   ├── Plugin.php               # wiring (hooks), version, activation/deactivation
│   ├── Activator.php            # dbDelta tables, default options, role creation
│   ├── Access.php               # capabilities, user_has_cap mapping, helpers
│   ├── Admin/
│   │   ├── DashboardPage.php    # menu page that mounts the SPA
│   │   └── SettingsPage.php     # Settings API: tabs Access, Badge, Printer, Events
│   ├── Rest/
│   │   ├── Controller.php       # base: namespace etp/v1, permission helpers
│   │   ├── ConfigController.php
│   │   ├── EventsController.php
│   │   ├── AttendeesController.php
│   │   ├── GroupsController.php
│   │   └── PrinterController.php  # optional: test-print payload, agent info
│   ├── Data/
│   │   ├── EventsRepository.php     # TEC access (D4)
│   │   ├── AttendeesRepository.php  # Event Tickets access + normalisation (D4)
│   │   ├── GroupsRepository.php     # custom tables ($wpdb, prepared)
│   │   └── GroupState.php           # port of server/groupsStore.mjs sanitizeGroupState
│   └── Settings/
│       ├── BadgeConfig.php      # port of normalizeBadgeConfig (src/types/badge.ts)
│       └── PrinterConfig.php
├── assets/dist/                 # Vite build output (generated, git-ignored, packed in the zip)
├── agent/                       # print agent sources copied at build time (§11.4)
├── docs/brother-ql800-windows.md  # copied from Doc/ at build time
├── languages/                   # etp-dashboard-de_DE.po/.mo, fr_FR
└── tests/                       # PHPUnit (wp-env), see §14
```

The plugin slug, text domain and prefix are `etp-dashboard`, `etp-dashboard`
and `etp_`. Use them consistently.

---

## 6. Authentication and access control (R1)

### 6.1 Capabilities

| Capability | Granted to | Allows |
|---|---|---|
| `etp_view_dashboard` | role `etp_event_staff`, administrators, and roles selected in the admin panel | open the dashboard, read events and attendees, check-in/out, assign groups, auto-assign, print |
| `etp_manage_settings` | administrators (`manage_options`) | the admin panel (all tabs) |

### 6.2 Implementation

1. **On activation:** `add_role( 'etp_event_staff', __( 'Event-Team', 'etp-dashboard' ), [ 'read' => true ] )`. Do **not** store `etp_*` capabilities on roles.
2. **Mapping:** add a `user_has_cap` filter. If the user has any role listed in option `etp_access['roles']` (default `['administrator','etp_event_staff']`), grant `etp_view_dashboard`. Grant `etp_manage_settings` when the user has `manage_options`.
3. **Admin menu:** `add_menu_page( …, 'etp_view_dashboard', 'etp-dashboard', … )`. WordPress then blocks everyone else.
4. **REST:** every route has a `permission_callback` that checks `current_user_can( 'etp_view_dashboard' )` (or `etp_manage_settings` for writes to settings). Never use `__return_true`.
5. **Requests from the SPA:** cookie authentication plus header `X-WP-Nonce` (`wp_create_nonce( 'wp_rest' )`, passed in the boot config, §10.2).
6. **Long reception shifts:** on a `403` with code `rest_cookie_invalid_nonce`, fetch a fresh nonce from `admin-ajax.php?action=rest-nonce` (a WordPress core action), retry the request once, then show "Sitzung abgelaufen, bitte Seite neu laden". wp-admin's `wp-auth-check` modal handles an expired login.
7. **Remove** from the SPA in the WordPress build: `LoginView`, the email login, `AccessModal` ("Zugang"), the logout button (WordPress has its own), the auth store's token handling. Map `notifySessionExpired()` to the nonce/login handling above.

### 6.3 Acceptance

- An administrator and an Event-Team user can open the dashboard.
- A subscriber, an editor not selected in Access, and a logged-out visitor get the WordPress "not allowed" page, and `401`/`403` from every `etp/v1` route.
- Adding "Editor" in the Access tab gives editors access immediately. Removing it takes access away.

---

## 7. Data layer (replaces the Node proxy and SQLite)

### 7.1 Events: `EventsRepository::active_events()`

- Same rule as `fetchEvents` today: **status `publish`** and **not finished**
  (end date, or start date if there is no end date, ≥ today in the **site
  timezone**, `wp_timezone()`). Events in progress must be included.
- Preferred: the TEC ORM, `tribe_events()->where( 'status', 'publish' )->where( 'ends_after', 'now' )->all()`. Fallback: `tribe_get_events()`. **Verify the exact arguments against the installed TEC version** in Phase 0 and write them down.
- Return `[ { id, title (decoded, plain text), startDate, endDate } ]`, sorted by start date.

### 7.2 Attendees: `AttendeesRepository::for_event( $event_id )`

- Preferred: `Tribe__Tickets__Tickets::get_event_attendees( $event_id )`, or the repository `tribe_attendees()->where( 'event', $event_id )->all()`. **Verify in Phase 0** which one returns the attendee meta (Event Tickets Plus fields).
- Normalise to the SPA's `Attendee` type (`src/types/tickets.ts`), so the frontend does not change:
  `{ id, name, email, ticket, ticketId, checkedIn, fields }`.
  - `name`: the ticket holder's name (today `title` on the REST attendee). Fall back to the purchaser name only if there is no holder name.
  - `fields`: attendee meta (Plus) as `label → string`. Arrays are joined with `", "`, objects JSON-encoded (see `toFieldValue` in `wpApi.ts`).
- Keep only attendees whose owning event is `$event_id`. The REST endpoint used today ignores `event=`, so make sure the PHP path really filters, and test it.
- Only attendees of **active public** events are returned (§7.1). Otherwise `404 etp_event_not_active`.

### 7.3 Check-in/out

- `AttendeesRepository::set_checked_in( $attendee_id, bool $checked )`: find the provider (`Tribe__Tickets__Tickets::get_ticket_provider_instance()` using the attendee's provider), then `->checkin( $attendee_id )` or `->uncheckin( $attendee_id )`. Check that the attendee belongs to an active event first.
- Fallback (if the PHP API differs): internal `rest_do_request( new WP_REST_Request( 'PATCH', "/tribe/tickets/v1/attendees/$id" ) )` with parameter **`check_in`** (not `checked_in`, which is read-only). Note that this runs with the current user's Event Tickets permissions.

### 7.4 Custom tables (created with `dbDelta` on activation, version stored in `etp_db_version`)

```sql
{prefix}etp_event_group_count (event_id BIGINT UNSIGNED PRIMARY KEY, count INT UNSIGNED NOT NULL)
{prefix}etp_attendee_group    (event_id BIGINT UNSIGNED, attendee_id BIGINT UNSIGNED, group_number INT UNSIGNED NOT NULL, PRIMARY KEY (event_id, attendee_id))
{prefix}etp_event_group_exclusion (event_id BIGINT UNSIGNED, email VARCHAR(190), PRIMARY KEY (event_id, email))
```

- `GroupsRepository::load( $event_id )` returns `{ count, map, excludeEmails }`. `save( $event_id, $state )` replaces the event's rows in **one transaction**, as `saveGroupState` does today.
- `GroupState::sanitize()` is a line-by-line PHP port of `sanitizeGroupState` and `sanitizeEmailList`: default count 4, group numbers `1..count`, normalised (lower-case, trimmed), valid, de-duplicated emails. Port its Vitest cases to PHPUnit.
- Every query uses `$wpdb->prepare()`.

### 7.5 Options

| Option | Content | Normaliser |
|---|---|---|
| `etp_access` | `{ roles: string[] }` | role slugs that exist |
| `etp_badge_config` | the `BadgeConfig` object | PHP port of `normalizeBadgeConfig`: title (2 lines, `\n`), show flags, colour mode, field keys, `labelWidthMm` ∈ {62,54,50,38,29,12}, default 62; `labelLengthMm` 25–200, default 60 |
| `etp_printer` | `{ agentUrl, allowBrowserOverride, directPrint, fallbackClassicPrint, logoAttachmentId }` | URL must be `http(s)`; default `http://127.0.0.1:9100` |
| `etp_db_version` | int | — |

---

## 8. REST API (`/wp-json/etp/v1`)

It replaces the Node endpoints. Keep the response shapes the SPA already
uses, so the frontend changes stay small.

| Method and route | Capability | Request | Response | Replaces |
|---|---|---|---|---|
| `GET /config` | view | — | `{ badge, printer, locale, user: { name, canManage }, urls: { settings, docs, rest }, version }` | `/api/settings?key=badge-config`, `/config.js` |
| `GET /events` | view | — | `WpEvent[]` (active public only) | `/wp-api/tribe/events/v1/events` + client filter |
| `GET /events/{id}/attendees` | view | — | `Attendee[]` | `/wp-api/tribe/tickets/v1/attendees` + client filter |
| `POST /attendees/{id}/check-in` | view | `{ checked: bool }` | `{ id, checkedIn }` | `PATCH /wp-api/…/attendees/{id}` |
| `GET /events/{id}/groups` | view | — | `{ count, map, excludeEmails }` | `GET /api/groups?event=` |
| `PUT /events/{id}/groups` | view | `{ map }` (assignments only, D5) | sanitised state | `PUT /api/groups?event=` |
| `PUT /events/{id}/group-settings` | manage | `{ count, excludeEmails }` | sanitised state | (was in the dashboard modal) |
| `GET/PUT /settings/{badge\|printer\|access}` | manage | the option object | normalised object | `/api/settings`, `/api/access-list` |

Rules:

- Register every route with `args` schemas (types, `validate_callback`, `sanitize_callback`) and a `permission_callback`.
- Errors are `WP_Error` with stable codes: `etp_event_not_active`, `etp_attendee_not_found`, `etp_invalid_state`, `etp_tickets_unavailable` (TEC/ET missing).
- If The Events Calendar or Event Tickets is inactive, show an admin notice and have the routes return `503 etp_tickets_unavailable`.
- Group-1 reservation (§12) stays a frontend rule as today. The server only validates ranges.

---

## 9. Admin panel (R2)

Menu: **Teilnehmer-Dashboard** (`etp_view_dashboard`), with the submenus **Dashboard**,
**Einstellungen** (`etp_manage_settings`) and **QL-800 Anleitung** (`etp_view_dashboard`, opens the in-app guide).
Build it with the Settings API (`register_setting` with `sanitize_callback`, `add_settings_section`/`field`) and tabs.

### 9.1 Tab "Zugriff" (Access)

- Checkboxes for every role from `wp_roles()`. Administrator is always on and cannot be unticked. Event-Team is ticked by default.
- A short explanation and a link to *Users › Add New* to create Event-Team users.

### 9.2 Tab "Badge"

All fields of today's Impression modal (`src/components/PrinterConfigModal.vue`):
- the title (textarea, 2 lines; empty means the event title)
- the show flags: event title, email, ticket, group, logo
- black-and-white or colour
- the custom fields to print (list built from the attendee meta keys of active events)
- the badge logo (media library picker, default: site icon)

Add a **live preview**: render with the same `badgeCanvas.ts` in a small admin script, using a fictitious attendee "Max Mustermann, Gruppe: 1".

### 9.3 Tab "Drucker" (Printer)

- roll width (62/54/50/38/29/12 mm, default 62) and badge length (25–200 mm, default 60), moved here from the badge config
- default agent URL, "allow per-browser override" (D6), direct print on/off, fall back to the classic print window on/off
- a status box that pings the agent **from the administrator's browser** (same code as `PrinterStatus.vue`), plus a **"Testetikett drucken"** button
- download link for the print agent package (§11.4), the environment values the agent needs (`QL800_ALLOWED_ORIGINS=<site origin>`, …), and a link to the guide

### 9.4 Tab "Veranstaltungen" (Events, D5)

A table of active events. For each event: the group count (number ≥ 1) and the
exclusion list (emails, with autocomplete from that event's attendees). Saved
through `PUT /events/{id}/group-settings`. Show the same toast and validation
messages as today.

### 9.5 Uninstall

`uninstall.php` removes the options, tables and role **only if** the option
"Daten beim Löschen entfernen" (Printer tab, off by default) is ticked.
Deactivation removes nothing.

### 9.6 Where today's configuration goes

| Today | Location | In the plugin |
|---|---|---|
| `VITE_WP_API_URL` | `.env` | not needed (same site) |
| `VITE_WP_AUTH_USER` / `VITE_WP_AUTH_PASSWORD` (application password) | `.env` | **not needed** (PHP APIs, current user) |
| `SUPERUSER_EMAIL` | env | users with `manage_options` |
| `/data/allowed-emails.json` | Docker volume | **Zugriff** tab (roles) |
| `PORT`, `HOST`, `DATA_DIR`, `DIST_DIR` | env | not needed |
| `badge-config` (SQLite `app_settings`) | server | **Badge** tab, option `etp_badge_config` |
| label width and length | `badge-config` | **Drucker** tab |
| group count and exclusions per event | SQLite | **Veranstaltungen** tab |
| group assignments | SQLite | custom table, edited in the dashboard |
| QL-800 agent URL | browser `localStorage` | **Drucker** tab default + optional browser override |
| UI language | `localStorage` `etp-locale` | the WordPress user locale (`get_user_locale()`), with the in-app switcher kept |
| `QL800_*` agent variables | reception PC | unchanged, documented on the **Drucker** tab, plus the new `QL800_ALLOWED_ORIGINS` (§11.2) |

---

## 10. Frontend adaptation

### 10.1 Platform adapter (D7)

Create `src/platform/` with one interface, e.g. `Platform { http, auth, config, router history }`:
- `standalone/`: today's code (Node server, email login).
- `wordpress/`: `http` uses `window.etpConfig.restUrl` + `X-WP-Nonce` with the nonce refresh from §6.2. There is no login, the config comes from `GET /config`, and the router uses **hash history** (`createWebHashHistory`), because the page URL is `admin.php?page=etp-dashboard`.

Select the platform with a Vite alias in a second config, `vite.wordpress.config.ts`.
Services (`wpApi.ts`, `groupsApi.ts`, `settingsApi.ts`) call the platform's `http`,
not `fetch` with hard-coded paths. Keep the existing Vitest suite green for both platforms.

### 10.2 Boot and assets

- `vite.wordpress.config.ts`: `base: './'`, `build.manifest: true`, `outDir: wp-plugin/etp-dashboard/assets/dist`. Lazy chunks such as the guide page must still load, since they resolve relative to the module URL.
- `DashboardPage.php` reads `assets/dist/.vite/manifest.json`, enqueues the entry with `wp_enqueue_script_module()` and the CSS with `wp_enqueue_style()`, and prints the boot data **before** the module:
  `window.etpConfig = { restUrl, nonce, ajaxUrl, locale, pluginUrl, user, canManage }` (escape with `wp_json_encode`).
- Mount point: `<div id="etp-app" class="etp-app"></div>` inside `.wrap`.

### 10.3 Styles inside wp-admin

`src/assets/base.css` resets every element (`*`, margins, font weight). Scope
all global styles under `.etp-app`, using `postcss-prefix-selector` in the
WordPress build only, so wp-admin menus, notices and other plugins are not
affected. Check visually: the admin menu, admin bar and notices look normal
on the dashboard page.

### 10.4 Behaviour changes in the WordPress build

- The Impression modal becomes **operations only**: auto-assign. For users with `canManage` it shows a "Einstellungen öffnen" link to the admin panel. The badge, label and group-settings fields move to the admin panel (§9).
- The badge logo comes from `config.badge.logoUrl` (same origin, so the canvas stays exportable).
- `PrinterStatus` (header) and its "Installationsanleitung" link stay. The link opens `#/docs/ql800` in a new tab.
- The language defaults to the WordPress user locale (`de_*` → `de`, `fr_*` → `fr`, otherwise `en`).

### 10.5 Acceptance

- `npm run build` (standalone) and `npm run build:wp` (plugin) both succeed. The Vitest suite passes for both platforms.
- In wp-env, the dashboard shows events and attendees, check-in works, groups persist after reload and are the same for a second user.

---

## 11. Printing from the WordPress site (R3)

### 11.1 Flow

1. A reception PC opens `https://<site>/wp-admin/admin.php?page=etp-dashboard`.
2. The SPA renders the badge PNG (`badgeCanvas.ts`) and POSTs it to the agent at the configured URL (default `http://127.0.0.1:9100/print`, body `{ image, label }`).
3. The agent prints through the Windows spooler. The protocol is unchanged.

### 11.2 Browser rules (the agent must be on the same PC)

- **HTTPS site → `http://127.0.0.1`** is allowed: browsers treat localhost as trustworthy, so it is not mixed content. An agent on **another machine** (`http://192.168.…`) **is blocked** as mixed content. Document this: the agent runs on the PC with the browser.
- **Chrome/Edge local network access:** the first request from a public site to localhost may show a permission prompt ("access other apps and services on this device"). It must be **allowed once**. Add this to the guide and to the Printer tab. The agent already answers the preflight with `Access-Control-Allow-Private-Network: true`.
- **Lock down the agent** (change in `server/printAgent.mjs`, kept backward compatible):
  - new env var `QL800_ALLOWED_ORIGINS` (comma-separated, e.g. `https://wach-auf.com`). When set, echo `Access-Control-Allow-Origin` only for those origins and reject `/print` from others with `403`. When unset, keep `*` and log a warning at startup.
  - Optional: `QL800_TOKEN`, checked against the `X-ETP-Agent-Token` header, configured in the Printer tab. Only if the human wants it.
  - Add tests in `server/__tests__/ql800Print.spec.mjs` (pure helper `isOriginAllowed`).

### 11.3 Fallback

If the agent fails, keep today's behaviour: the toast shows the reason, and the
classic print window opens at the configured `@page` size (if enabled in the
Printer tab).

### 11.4 Shipping the agent

- The plugin build copies `server/printAgent.mjs`, `server/ql800Print.mjs`, `server/ql800Raster.mjs`, a `package.json` (`"type": "module"`, script `start`), `start-print-agent.cmd` and a README into `wp-plugin/etp-dashboard/agent/`. It also creates `assets/etp-print-agent.zip`.
- The Printer tab links to the zip and shows the exact environment values to set, with the site origin pre-filled.
- Optional later: a single-file Windows executable (Node SEA) to drop the Node.js requirement.

### 11.5 Installation guide

Copy `Doc/brother-ql800-windows.md` into the plugin (`docs/`) at build time and
keep it the single source. Add a "WordPress" section: open the dashboard from
wp-admin, allow the local-network prompt, set `QL800_ALLOWED_ORIGINS`. The
in-app route `#/docs/ql800` renders it with `src/services/markdown.ts`.

### 11.6 Acceptance

- From the WordPress dashboard (wp-env on `http://localhost:8888`, and a real HTTPS site if available), "Testetikett drucken" prints a 62 × 60 mm label on the QL-800.
- With `QL800_ALLOWED_ORIGINS` set, the agent rejects another origin with `403` and the dashboard shows the reason.

---

## 12. Business rules to preserve

Port or keep these exactly. Add a test for each one.

- [ ] Only **public and active** events (status `publish`, end/start ≥ today), including events in progress.
- [ ] Attendees only for the selected event, and only when that event is active.
- [ ] Check-in/out per attendee. The table, counters and filters update immediately.
- [ ] **Badge printing requires check-in AND a group.**
- [ ] Groups are shared between all users, stored server-side, and keep working offline from the localStorage cache (`etp-groups:<eventId>`).
- [ ] `autoAssignGroups` keeps existing groups and only places attendees without one, in the least-filled group.
- [ ] **Exclusion list:** as soon as one excluded attendee is present, **group 1 is reserved** for excluded people. Excluded people go to group 1 by default, auto-assign uses groups 2..N, and a non-excluded attendee in group 1 is moved. Group 1 **cannot be assigned manually** (the selector hides it; excluded people get a fixed "1" badge). Removing an email frees its seat. Excluded attendees get a ⊘ icon in the table.
- [ ] Badge design: rounded frame, dotted header with a bold italic 1–2 line title, large centred name, small "Gruppe: N", optional ticket/email/fields, black and white, Arial. Label size defaults to 62 × 60 mm, and the image height is the length minus 2 × 35 dots of feed.
- [ ] The printer status badge (ready, not installed, not connected, offline, out of labels, cover open, jam, agent unreachable) is checked every 30 s, with a toast when the printer is lost and a guide link when it is unavailable.
- [ ] Toasts (Pinia notifications store, 4 s, aria-live), and the CSV export.
- [ ] i18n fr/en/de, with `fr.ts` as the reference (`satisfies typeof fr`).

---

## 13. Implementation phases

Each phase ends with its tests passing and a short report: what was done,
what was verified, and what is open. Commit at the end of each phase only if
the human asked for commits.

### Phase 0: Discovery and dev environment

1. Add `@wordpress/env` (`.wp-env.json` in `wp-plugin/`, mapping the plugin plus The Events Calendar and Event Tickets from wordpress.org; Event Tickets Plus from a local zip if provided, D9).
2. Seed data: two active events (one in progress), one past event, one draft event, about 30 attendees with check-ins and meta fields. Provide `wp-plugin/bin/seed.php`, run with `wp-env run cli wp eval-file`.
3. Verify and **write down in `wp-plugin/docs/discovery.md`**: the exact TEC query for active events, the attendee function and its array keys (holder name/email, ticket, check-in flag, meta), and the check-in/uncheck-in calls.

**Done when:** `discovery.md` lists working PHP snippets for events, attendees and check-in against the seeded data.

### Phase 1: Plugin skeleton

The header, Composer PSR-4 autoload, `Plugin::boot()`, activation (tables through `dbDelta`, default options, `etp_event_staff` role), deactivation, `uninstall.php`, and a dependency check notice (TEC and ET active, versions).

**Done when:** the plugin activates and deactivates cleanly with `WP_DEBUG` on, without notices, and the tables and options exist.

### Phase 2: Access control

`Access.php` (§6), the menu pages, and REST permission helpers.

**Done when:** the PHPUnit tests for §6.3 pass (administrator, Event-Team, editor with and without the Access setting, subscriber, logged out).

### Phase 3: Data layer and REST API

The repositories (§7), `GroupState` and `BadgeConfig` ports with their tests, and the controllers (§8) with schemas.

**Done when:** PHPUnit covers every route, including validation errors, the inactive-event `404`, the `503` when ET is missing, and the transaction in `GroupsRepository::save`. The ported `sanitizeGroupState` cases pass.

### Phase 4: Admin panel

The tabs from §9 with sanitisation, the media picker, the Events tab, the badge preview, and the agent status and test print.

**Done when:** every setting round-trips (save, reload, same value). Invalid input is normalised exactly like the JS normalisers. Only `etp_manage_settings` users see the page.

### Phase 5: Frontend port

The platform adapter, the WordPress Vite build, the boot data, hash routing, the nonce refresh, scoped CSS, the reduced Impression modal, and locale mapping (§10).

**Done when:** both builds succeed. Vitest is green. In wp-env, the full flow works (select event, check in, assign group, auto-assign, export CSV). wp-admin styles are unaffected.

### Phase 6: Printing from WordPress

The agent origin allow-list (+ optional token) with tests, the agent package and zip, the Printer tab instructions, and the WordPress section of the guide (§11).

**Done when:** a real 62 × 60 mm test label prints from the WordPress dashboard. Another origin is rejected. The printer status and guide link work in wp-admin.

### Phase 7: i18n, packaging, CI

- PHP strings with the `etp-dashboard` text domain, and `.pot`/`.po` files for `de_DE` and `fr_FR`.
- A `readme.txt`.
- An `npm run plugin:zip` script (build:wp + copy agent and docs + Composer `--no-dev` + zip without dev files).
- A CI job that runs Vitest, PHPUnit (wp-env), PHPCS (`WordPress-Extra`), and builds the zip.

**Done when:** the zip installs on a clean WordPress through *Plugins › Add New › Upload*, and passes PHPCS without errors.

### Phase 8 (optional, ask first)

- Import from the Docker version: a WP-CLI command `wp etp import <groups.db|export.json>`, plus a small Node export script for `/data/groups.db`.
- A front-end shortcode `[etp_dashboard]` for staff who should not see wp-admin.
- Polling sync every 30 s while the tab is visible.
- The agent as a single Windows executable.

---

## 14. Testing

| Layer | Tool | Notes |
|---|---|---|
| PHP unit and integration | PHPUnit + WordPress test suite in **wp-env** (`wp-env run tests-cli …`) | factories for users and roles; seeded TEC/ET data; `WP_REST_Request` for routes |
| JS | **Vitest** (existing) | Run for both platforms; `createTestI18n()`, `createTestRouter()` |
| Print agent | Vitest (`server/__tests__`) | add origin allow-list tests; no printer needed |
| End-to-end (optional) | Playwright against wp-env | log in as Event-Team, check in, print to a mocked agent |
| Manual | real QL-800 | test label 62 × 60 mm from wp-admin; unplug the USB cable and watch the status change to "Nicht verbunden" |

Environment notes from `AGENTS.md`: prefix npm with
`NODE_OPTIONS=--dns-result-order=ipv4first` on this machine, and use Node 26
(`nvm use 26.15.1`).

---

## 15. Security checklist

- [ ] Every REST route has a real `permission_callback`, `args` validation and sanitisation.
- [ ] Nonce on every state-changing request. Settings forms use the Settings API nonces.
- [ ] `$wpdb->prepare()` for every query. Table names come from `$wpdb->prefix`.
- [ ] Output is escaped (`esc_html`, `esc_attr`, `esc_url`, `wp_json_encode` for the boot data).
- [ ] No secrets in the plugin or the JS boot data. The agent token, if used, is only shown to `etp_manage_settings` users.
- [ ] Attendee emails and names are personal data. Never log them, and add the plugin to the WordPress privacy exporter/eraser only if the human asks.
- [ ] The print agent only listens on `127.0.0.1` and uses the origin allow-list (§11.2).
- [ ] The in-app guide keeps using the escaping Markdown renderer (no raw `v-html` of untrusted content).

---

## 16. Definition of done

- R1–R4 are met, and every box in §12 and §15 is ticked with a test or a written manual check.
- The plugin zip installs on a clean WordPress 6.5+ / PHP 8.1+ site with The Events Calendar and Event Tickets, and works for an Event-Team user without any `.env`, Docker or application password.
- A badge prints on the QL-800 from the WordPress site.
- `README.md`, `AGENTS.md` and the guide are updated. `AGENTS.md` gets a "WordPress plugin" section with the commands (`npm run build:wp`, `npm run plugin:zip`, wp-env, PHPUnit).
- The standalone Docker version still builds and its tests pass (D7).

---

## 17. Rules for the agent

- Follow `AGENTS.md` (commands, light theme only, i18n reference `fr.ts`, environment notes).
- Do not change business behaviour while porting. If something in this plan contradicts `AGENTS.md`, stop and ask.
- Keep PHP to the WordPress Coding Standards and JS/TS to the repo's ESLint/oxlint/Prettier settings.
- Never commit secrets, `.env`, or the built `assets/dist` (ship it in the zip only).
- Report honestly at the end of each phase: what was done, what was tested, and what was skipped or could not be verified (for example, no Event Tickets Plus, no real printer).
