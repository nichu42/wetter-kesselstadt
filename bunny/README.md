# Bunny Edge Scripting Setup für wetter-kesselstadt.de

Dieses Verzeichnis enthält das Edge Script für Bunny.net, das die Third-Party-Wetterabrufe DSGVO-konform kapselt und am CDN-Edge zwischenspeichert.

---

## 1. Script im Bunny Dashboard anlegen

1. Logge dich im **[Bunny Dashboard](https://dash.bunny.net)** ein.
2. Navigiere im linken Menü zu **Edge Scripting**.
3. Klicke auf **Add Script**.
4. Vergib einen Namen, z. B. `wetter-kesselstadt-edge-proxy`.
5. Wähle als Script-Typ **Middleware**.
6. Kopiere den gesamten Inhalt von `bunny/edge-script.js` in den Code-Editor.
7. Klicke auf **Save & Deploy**.

---

## 2. Pull Zone verknüpfen

1. Gehe im Dashboard zu **Pull Zones** und wähle die Zone für `wetter-kesselstadt.de` aus.
2. Gehe im Untermenü zu **Edge Scripting**.
3. Verknüpfe das soeben erstellte Script `wetter-kesselstadt-edge-proxy` mit dieser Pull Zone.

---

## 3. "Run script before cache" aktivieren

Damit das Edge Script Anfragen an `/api/*` abfangen und mit individueller Cache-Dauer verwalten kann:

1. In den Einstellungen der Pull Zone: Navigiere zu **General** -> **Origin**.
2. Aktiviere die Option **Run script before cache**.
3. Speichere die Einstellungen.

---

## 4. Funktionsprüfung

Sobald das Edge Script aktiv ist, kannst du die Endpunkte direkt im Browser oder Terminal testen:

```bash
curl -I https://wetter-kesselstadt.de/api/sensors
curl -I https://wetter-kesselstadt.de/api/forecast
```

Erwartetes Verhalten:
* `Content-Type: application/json`
* `Cache-Control: public, max-age=...`
* `X-Edge-Cache: MISS` beim ersten Aufruf, danach `X-Edge-Cache: HIT`.
