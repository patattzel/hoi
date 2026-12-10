# HOI — Ruhige, selbst gehostete E-Mail für Cloudron

**HOI** ist eine moderne, selbst gehostete E-Mail-Web-App inspiriert von **HEY.com**, entwickelt speziell für den Betrieb als **Cloudron.io-App** (mit eigener PostgreSQL-Datenbank als Source of Truth statt reinem IMAP-Client).

---

## Features

- **The Screener** — Jeder neue Absender landet zuerst im Screener. Mit einem Klick entscheidest du: **Ja → Imbox**, **The Feed**, **Paper Trail** oder **Blockieren**.
- **Imbox** — Wichtige Mails von echten Menschen, sauber getrennt in **Neu für dich** und **Bereits gesehen**.
- **The Feed** — Newsletter & Updates direkt **aufgeklappt** in einem ruhigen, typografisch schönen Lesestrom.
- **Paper Trail** — Rechnungen, Bestellbestätigungen und Belege chronologisch geordnet mit direkten Anhang-Downloads.
- **Reply Later & Focus & Reply** — Schwebender Stapel unten rechts + ablenkungsfreier Split-Screen-Modus, um Antworten nacheinander abzuarbeiten.
- **Set Aside** — Zweiter schwebender Stapel für Mails, die du kurz griffbereit brauchst (Tickets, Codes, Hotel-Infos).
- **Bubble Up** — Wiedervorlage per Hintergrund-Worker: Threads tauchen zum gewünschten Zeitpunkt automatisch wieder oben in der Imbox auf.
- **Ignore Thread** — Laute Threads lautlos stummschalten.
- **Betreff umbenennen & Threads zusammenführen (Merge)** — Konversationen lokal aufräumen, ohne die Mail-Historie zu verlieren.
- **Private Notizen & Clip It** — Gelbe Notizzettel direkt am Thread sowie Textstellen-Sammlung (Clips) aus beliebigen E-Mails.
- **Globale Dateien-Ansicht** — Alle Anhänge aus allen E-Mails zentral durchsuchbar und filterbar (PDF, Bilder, Dokumente).
- **Spy-Pixel-Blocker & Datenschutz-Image-Proxy** — Entfernt unsichtbare 1×1-Tracker und bekannte Tracking-Domains beim Import und lädt legitime externe Bilder über einen HMAC-signierten Proxy ohne Referrer-/IP-Leaks.
- **HOI World** — Schreibe eine E-Mail an `world@<deine-domain>` (oder direkt im HOI-World-Studio) → wird automatisch als öffentlicher Blog (`/world`) und **RSS-2.0-Feed** (`/world/feed.xml`) veröffentlicht, inklusive Newsletter-Abonnenten.
- **Cloudron-native Integration** — Unterstützt `postgresql`, `redis`, `localstorage`, `recvmail`, `sendmail` und `oidc` (Cloudron SSO) out-of-the-box sowie zusätzliche eigene IMAP/SMTP-Konten.
- **PWA-ready & zweisprachig (DE / EN)** — Hell- & Dunkel-Modus, Tastaturkürzel (`C` Schreiben, `/` Suche, `1–4` Views, `Esc` Zurück).

---

## Schnellstart (Lokal ohne Docker — Zero Setup)

HOI nutzt automatisch eine eingebettete PostgreSQL-Instanz (`PGlite`) und befüllt ein realistisches Demo-Postfach, wenn keine externe `DATABASE_URL` gesetzt ist:

```bash
npm install
npm run dev
```

- Frontend (Vite): `http://localhost:5173`
- Backend API & HOI World: `http://localhost:3000` (`/world`, `/world/feed.xml`, `/api/health`)

---

## Lokal mit Docker Compose (PostgreSQL + Redis + Mailpit)

```bash
docker compose up --build
```

- **HOI**: `http://localhost:3000`
- **Mailpit** (inspiziert versendete Test-Mails): `http://localhost:8025`

---

## Deployment auf Cloudron

1. Cloudron CLI installieren & anmelden:
   ```bash
   npm install -g cloudron
   cloudron login my.deine-cloudron-domain.de
   ```
2. Image bauen & auf deiner Cloudron-Instanz installieren:
   ```bash
   cloudron build --set-repository ghcr.io/<dein-user>/hoi
   cloudron install --location mail.deine-domain.de
   ```
3. Cloudron provisioniert automatisch:
   - `postgresql` (`CLOUDRON_POSTGRESQL_URL`)
   - `redis` (`CLOUDRON_REDIS_URL`)
   - `recvmail` (`CLOUDRON_MAIL_IMAP_*`) — eingehende Mails werden automatisch vom IMAP-Worker eingelesen und durch den Screener geschickt
   - `sendmail` (`CLOUDRON_MAIL_SMTP_*`) — ausgehende Mails laufen über deinen Cloudron-Mailserver (inkl. SPF/DKIM/DMARC)
   - `oidc` (`CLOUDRON_OIDC_*`) — automatischer Cloudron-SSO-Login
   - `localstorage` (`/app/data`) — Anhänge & persistente Daten (automatisch in Cloudron-Backups enthalten)

---

## Tests & Build

```bash
npm test
npm run typecheck
npm run build
```
