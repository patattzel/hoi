**HOI** ist eine ruhige, selbst gehostete E-Mail- und Kalender-App für Cloudron – inspiriert von HEY.com und Fizzy, gestaltet mit viel Ruhe, klarer Typografie und konsequentem Datenschutz.

### E-Mail ohne Lärm
- **The Screener**: Jeder neue Absender landet zuerst im Screener – du entscheidest mit einem Klick: *Imbox*, *The Feed*, *Paper Trail* oder *Blockieren*.
- **Imbox, The Feed & Paper Trail**: Wichtige Menschen in der Imbox, Newsletter im entspannten Magazin-Feed, Belege & Quittungen sauber im Paper Trail.
- **Workflow-Werkzeuge**: *Reply Later* + ablenkungsfreies *Focus & Reply*, *Set Aside*, zeitgesteuertes *Bubble Up*, *Golden Tickets*, Thread-Checklisten (*Steps*), *Private Notes*, *Clip It*, *Merge Threads*, globale *Files*-Ansicht & *HOI World* (Blog + RSS + Newsletter).
- **Spy-Pixel-Blocker & Image-Proxy**: Tracking-Pixel werden beim Eingang erkannt, gezählt und entfernt; externe Bilder über einen signierten Datenschutz-Proxy geladen.

### HOI Calendar
- **Horizontale Tages-Timeline** mit *Focus Gaps* und 1-Klick-Zeiterfassung.
- **Ruhige Wochenansicht** mit *Day Labels*, Countdowns, *Circled* & *Maybe*-Terminen, *Sometime This Week* und 7-Tage-Habits-Matrix.
- **Linearer Jahreskalender** (12 Monate als durchlaufender Wandplaner).
- **RFC 5545 `.ics`-Export & 1-Klick-Import** von Kalendereinladungen direkt aus E-Mails.

### Cloudron-Integration
- **Cloudron OIDC (SSO mit PKCE & `offline_access`)**: Nahtlose Anmeldung mit deinem Cloudron-Benutzerkonto inkl. 2FA.
- **100 % passwortlos (`email` + `scim` + App Bridge)**: Alle dir in Cloudron zugeteilten persönlichen Postfächer, Gruppen-Postfächer und Aliase werden automatisch erkannt und per OIDC Token Exchange (`urn:cloudron:mail`) ohne Passwort für IMAP (`IDLE`), SMTP & ManageSieve (Abwesenheit, Sieve-Filter, Weiterleitung, Quota & Spam-Listen) verbunden.
