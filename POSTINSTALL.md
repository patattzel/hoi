### Erste Schritte mit HOI auf Cloudron

1. **Per Cloudron OIDC anmelden**: Öffne HOI und melde dich mit deinem Cloudron-Benutzerkonto an (`offline_access` wird dabei einmalig bestätigt).
2. **Automatische Postfach-Erkennung (Cloudron 10+)**: HOI liest über die **Cloudron App Bridge** (`/user/mailboxes`) automatisch alle dir zugeteilten persönlichen Postfächer, Gruppen-Postfächer und Aliase aus und authentifiziert IMAP & SMTP passwortlos über OIDC Token Exchange (`urn:cloudron:mail`) — genauso wie Cloudron Mail.
3. **Fallback für ältere Cloudron-Versionen**: Sollte die App Bridge auf einer älteren Cloudron-Version nicht verfügbar sein, kannst du deine Postfächer in *Einstellungen → Cloudron-Postfächer* jederzeit auch direkt mit deinem Cloudron-Passwort / E-Mail-App-Passwort verbinden.
