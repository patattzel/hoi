# Zugewiesene Postfächer in HOI verbinden

Eine erfolgreiche Anmeldung gibt HOI noch keinen Mailzugriff. In Cloudron 10.2.2 aktiviert der OIDC-Addon-Client den Token-Tausch nur für App-IDs mit dem Präfix `io.cloudron.`. HOI behält seine eigene ID. Wenn Cloudron `unauthorized_client` und `requested grant type is not allowed for this client` meldet, hilft ein erneuter Login mit demselben Client nicht.

## Einmalige Einrichtung durch einen Cloudron-Admin

1. Die HOI-Version mit dieser Funktion installieren. Die folgenden Angaben beziehen sich auf Cloudron 10.2.2. Die Mindestversion für die Installation von HOI allein garantiert keine Unterstützung für Token Exchange.
2. Einen eigenen vertraulichen Client über die Cloudron-Admin-API registrieren. Das Dashboard-Formular setzt in 10.2.2 die Option für öffentliche Redirect-Adressen auf `false`. Nur ein Cloudron-Admin sollte diese Berechtigung nach Prüfung der App vergeben. Token Exchange erlaubt der App, im Namen angemeldeter Personen auf weitere Ressourcen zuzugreifen. Falls diese Berechtigung in deiner Installation nicht zugelassen ist, stattdessen manuelle IMAP/SMTP-Konten verwenden.

   Den folgenden Request mit einem autorisierten Admin-API-Client per HTTPS an das eigene Cloudron-Dashboard schicken. In der Login Redirect URI die tatsächliche öffentliche HOI-Adresse einsetzen. Das Admin-Token bleibt beim Admin und gehört nicht in die HOI-Konfiguration.

   ```http
   POST /api/v1/oidc/clients
   Content-Type: application/json
   Authorization: Bearer <Admin-Token>

   {
     "name": "HOI Mail",
     "loginRedirectUri": "https://mail.example.org/api/auth/oidc/callback",
     "tokenSignatureAlgorithm": "RS256",
     "allowTokenExchange": true
   }
   ```

   Bei HTTP 201 die zurückgegebenen Felder `id` und `secret` als `clientId` und `clientSecret` übernehmen. Bei späteren Änderungen im Dashboard die Berechtigung erneut prüfen.

3. Im Dateimanager **der HOI-App** die Datei `/app/data/oidc-client.json` anlegen. Die drei Beispielwerte ersetzen. Die Datei muss für den Prozessbenutzer `cloudron` lesbar sein. Zugriffsrechte auf diesen Benutzer beschränken (0600). Das Secret gehört weder in Git noch in Chats oder Screenshots.

```json
{
  "clientId": "cid-example",
  "clientSecret": "replace-me",
  "allowedUsers": ["anna", "max"]
}
```

4. Unter `allowedUsers` alle zugelassenen Cloudron-Benutzernamen exakt eintragen (OIDC-`sub`, keine Mailadressen). Ein eigener Client übernimmt die Zugriffsregeln des App-Addons nicht automatisch. HOI prüft die Liste beim Login und beim Zugriff über vorhandene Sitzungen. Bei Entzug einer Berechtigung auch die ursprünglichen Cloudron-Zuweisungen und Tokens widerrufen. Die Liste allein stoppt keine Hintergrundprozesse.
5. HOI neu starten, abmelden und erneut über Cloudron anmelden. Die Zustimmung zum Offline-Zugriff bestätigen. Tokens des bisherigen Clients funktionieren beim neuen Client nicht. Jede Person meldet sich separat an.
6. In **Einstellungen → Cloudron-Postfächer** die zugewiesenen persönlichen und Gruppenpostfächer mit dem Dashboard vergleichen. Aliase erscheinen als Absenderidentitäten des jeweiligen Postfachs. Unter einem zweiten Benutzer auch die Trennung der Postfächer prüfen.

## Ablauf und Rückkehr zum Standard

HOI verwendet den eigenen Client vom Login bis zur Token-Erneuerung. Über das Dashboard-Token fragt HOI `GET /user/mailboxes` der App Bridge ab. Ein zweites Token für `urn:cloudron:mail` dient IMAP, SMTP und ManageSieve. Die Bridge liefert nur aktive Postfächer des angemeldeten Benutzers. Bei fehlerhafter Antwort bleiben die Konten erhalten. Eine gültige leere Liste bedeutet, dass keine Zuweisungen mehr bestehen.

Für die Rückkehr zum Addon die Konfigurationsdatei aus dem Datenverzeichnis entfernen, HOI neu starten und erneut anmelden. Den separaten Client im Dashboard widerrufen. Ohne freigegebenen Token-Tausch entfällt die automatische Anbindung.

Technische Grundlage ist der [Cloudron-Quellstand 10.2.2](https://releases.cloudron.io/box-ce314db25c-ce314db25c-10.2.2.tar.gz), insbesondere `src/services.js` (setupOidc), `src/routes/oidcclients.js`, `src/oidc/token.js`, `src/oidc/claims.js` sowie `src/app-bridge.js` und `dashboard/src/views/OpenIdView.vue`.
