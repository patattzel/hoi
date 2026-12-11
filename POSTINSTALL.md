### Erste Schritte mit HOI auf Cloudron

1. **Per Cloudron OIDC anmelden**: Öffne HOI und melde dich direkt mit deinem Cloudron-Benutzerkonto an.
2. **Zugeteilte Postfächer verbinden**: Öffne in HOI *Einstellungen → Cloudron-Postfächer verbinden*. Wähle dein primäres Postfach sowie optional weitere dir in Cloudron zugeteilte persönliche oder Gruppen-Postfächer aus und gib einmalig dein Cloudron-Passwort bzw. ein Cloudron E-Mail-App-Passwort (bei aktivierter 2FA) ein.
3. **Optional – Automatische Postfach-Erkennung für alle Domains & Gruppen**: Wenn du möchtest, dass HOI allen Benutzern ihre zugeteilten Cloudron-Postfächer automatisch als Auswahl-Liste anzeigt, hinterlege in den Cloudron-App-Umgebungsvariablen ein **Read-Only Cloudron API-Token** als `CLOUDRON_API_TOKEN`.

Die Zugangsdaten werden verschlüsselt (`AES-256-GCM`) in der App-Datenbank gespeichert; die Zugriffsberechtigung für jedes Postfach wird direkt vom Cloudron-Mailserver geprüft.
