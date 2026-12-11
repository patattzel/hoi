# HOI — Ruhige, selbst gehostete E-Mail & Kalender für Cloudron

**HOI** ist eine moderne, selbst gehostete E-Mail- und Kalender-Web-App inspiriert von **HEY.com** und **Fizzy**, entwickelt als **Cloudron Community App** (mit eigener PostgreSQL-Datenbank als Source of Truth statt reinem IMAP-Client).

---

## Installation als Cloudron Community App (1-Klick)

Dieses Repository baut per **GitHub Actions** automatisch Multi-Arch-Docker-Images (`linux/amd64`, `linux/arm64`) nach **GitHub Container Registry (`ghcr.io/patattzel/hoi`)** und pflegt die offizielle **`CloudronVersions.json`**.

1. **Einmalig prüfen (Repository-Besitzer)**: Stelle unter **GitHub → Packages → `hoi` → Package settings → Change visibility** sicher, dass das GHCR-Paket auf **Public** steht, damit Cloudron das Docker-Image ohne Login ziehen kann.
2. **In Cloudron installieren (Cloudron 9.2+)**:
   - Öffne in deinem Cloudron-Dashboard **App Store → Add custom app → Community app** (oder nutze die Cloudron CLI).
   - Füge diese **Versions-URL** ein:
     ```text
     https://raw.githubusercontent.com/patattzel/hoi/main/CloudronVersions.json
     ```
   - Alternativ per Cloudron CLI:
     ```bash
     cloudron install --versions-url https://raw.githubusercontent.com/patattzel/hoi/main/CloudronVersions.json --location mail.deine-domain.ch
     ```
3. **Automatische Updates**: Bei jedem Release (Tag `v*` oder manueller Workflow-Start in GitHub Actions) aktualisiert die Pipeline das GHCR-Image und `CloudronVersions.json`, sodass Cloudron das Update direkt anbietet.

---

## Cloudron OIDC & Passwortlose Multi-Postfächer

HOI nutzt die offiziellen Cloudron-Addons **`oidc`** (SSO mit PKCE `S256` & `offline_access`), **`scim`** und **`email`** (inkl. App Bridge):

- **Single Sign-On über Cloudron OIDC**: Jeder Cloudron-Benutzer meldet sich mit einem Klick über dein Cloudron-Konto (inkl. 2FA) an.
- **100 % passwortlos wie Cloudron Mail**: Nach dem OIDC-Login ruft HOI über die **Cloudron App Bridge** (`GET /user/mailboxes`) automatisch alle zugeteilten persönlichen Postfächer, Gruppen-Postfächer und Aliase ab und authentifiziert IMAP (`IDLE` + Sync + Archivsuche), SMTP (`\Sent`-Kopie) und ManageSieve (`RFC 5804`) komplett ohne E-Mail-Passwort über **OIDC Token Exchange (`urn:cloudron:mail`)**.
- **Cloudron Mail Studio & Multi-Mailbox**: Postfach-Switcher in der Top-Leiste, pro Postfach konfigurierbare Identitäten & `+Subadressen`, Abwesenheitsnotizen, Server-Filterregeln, Weiterleitungen, Quota-Anzeige und Spam-Allowlist/Blocklist.

---

## Features

### E-Mail (HEY- & Fizzy-inspiriert)
- **The Screener** — Jeder neue Absender landet zuerst im Screener: **Imbox**, **The Feed**, **Paper Trail** oder **Blockieren**.
- **Imbox, The Feed & Paper Trail** — Wichtige Menschen in der Imbox, Newsletter aufgeklappt im Magazin-Feed, Belege sauber im Paper Trail.
- **Workflows** — *Reply Later* + ablenkungsfreies *Focus & Reply*, *Set Aside*, zeitgesteuertes *Bubble Up*, *Golden Tickets*, Inline-Checklisten (*Steps*), *Private Notes*, *Clip It*, *Merge Threads* & *Ignore Thread*.
- **Spy-Pixel-Blocker & Datenschutz-Image-Proxy** — Entfernt unsichtbare 1×1-Tracker beim Import und lädt legitime Bilder über einen HMAC-signierten Proxy.
- **Globale Dateien-Ansicht & HOI World** — Alle Anhänge zentral durchsuchbar; Mails an `world@<deine-domain>` werden automatisch als Blog (`/world`) & RSS-2.0-Feed (`/world/feed.xml`) veröffentlicht.

### HOI Calendar
- **Horizontale Tages-Timeline** mit *Focus Gaps* und 1-Klick-Zeiterfassung.
- **Ruhige Wochenansicht** mit *Day Labels*, Countdowns, *Circled* & *Maybe*-Terminen, *Sometime This Week* und 7-Tage-Habits-Matrix.
- **Linearer Jahreskalender** (12 Monate als durchlaufender Wandplaner).
- **`.ics`-Export & 1-Klick-Import** von Kalendereinladungen aus E-Mails + direkte Mail ↔ Kalender-Verknüpfung.

---

## Schnellstart (Lokal ohne Docker — Zero Setup)

HOI nutzt lokal automatisch eine eingebettete PostgreSQL-Instanz (`PGlite`) und ein Demo-Postfach:

```bash
npm install
npm run dev
```

---

## Tests, Build & Cloudron-Katalog prüfen

```bash
npm run typecheck
npm test
npm run build
node scripts/update-cloudron-versions.mjs --check
```
