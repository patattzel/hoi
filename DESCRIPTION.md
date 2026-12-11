**HOI** ist eine ruhige, selbst gehostete E-Mail- und Kalender-App für Cloudron – inspiriert von HEY.com und Fizzy, gestaltet mit viel Ruhe, klarer Typografie und konsequentem Datenschutz.

### E-Mail ohne Lärm
- **Neue Absender** lassen sich direkt dem Posteingang, Lesestoff oder den Belegen zuordnen oder blockieren.
- **Postrunde** zeigt neue Mails einzeln. Überspringen, merken, später antworten oder als gelesen markieren. Die letzte Entscheidung lässt sich zurücknehmen.
- **Private Notizen** bleiben bei der Unterhaltung. Öffne den gelben Zettel, um daraus einen abhakbaren Schritt zu machen.
- **Pinnwand** zeigt, wem du antworten möchtest, wo du auf Rückmeldung wartest und was du dir gemerkt hast.
- **Spy-Pixel-Blocker & Image-Proxy**: Tracking-Pixel werden beim Eingang erkannt, gezählt und entfernt; externe Bilder über einen signierten Datenschutz-Proxy geladen.

### HOI Calendar
- **Horizontale Tages-Timeline** mit *Focus Gaps* und 1-Klick-Zeiterfassung.
- **Ruhige Wochenansicht** mit *Day Labels*, Countdowns, *Circled* & *Maybe*-Terminen, *Sometime This Week* und 7-Tage-Habits-Matrix.
- **Linearer Jahreskalender** (12 Monate als durchlaufender Wandplaner).
- **RFC 5545 `.ics`-Export & 1-Klick-Import** von Kalendereinladungen direkt aus E-Mails.

### Cloudron-Integration
- **Cloudron OIDC (SSO mit PKCE & `offline_access`)**: Nahtlose Anmeldung mit deinem Cloudron-Benutzerkonto inkl. 2FA.
- **Mit freigegebenem Token Exchange und App Bridge**: Alle dir in Cloudron zugeteilten persönlichen Postfächer, Gruppen-Postfächer und Aliase werden automatisch erkannt und per OIDC Token Exchange (`urn:cloudron:mail`) ohne Passwort für IMAP (`IDLE`), SMTP & ManageSieve (Abwesenheit, Sieve-Filter, Weiterleitung, Quota & Spam-Listen) verbunden.
