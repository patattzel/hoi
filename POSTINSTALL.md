### Erste Schritte mit HOI auf Cloudron

1. **Per Cloudron OIDC anmelden**: Öffne HOI und melde dich mit deinem Cloudron-Benutzerkonto an (`offline_access` wird dabei einmalig bestätigt).
2. **Vollständig passwortlos (genauso wie Cloudron Mail)**: HOI liest über die **Cloudron App Bridge** (`/user/mailboxes`) automatisch alle dir zugeteilten persönlichen Postfächer, Gruppen-Postfächer und Aliase aus und authentifiziert IMAP, SMTP & ManageSieve komplett ohne Passwort über **OIDC Token Exchange** (`urn:cloudron:mail`).
3. **Cloudron Mail Studio**: Unter *Einstellungen* verwaltest du pro Postfach Identitäten & `+Subadressen`, Abwesenheitsnotizen, Server-Sieve-Filter, Weiterleitungen, Speicher-Quota und Spam-Listen direkt aus HOI heraus.
