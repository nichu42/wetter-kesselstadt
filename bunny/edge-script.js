/**
 * Wetter Kesselstadt - Bunny Edge Script (Middleware)
 * 
 * Provides DSGVO-compliant proxying and edge caching for third-party weather APIs:
 * - openSenseMap (Sensors)
 * - Deutscher Wetterdienst (DWD Warnings)
 * - Open-Meteo (DWD-ICON Model Forecast)
 * 
 * Security Features:
 * - Same-Origin protection (blocks cross-site hotlinking)
 * - HTTP GET enforcement
 * - In-memory Edge Caching (prevents upstream spam)
 * - No client IP / identifier forwarded to external services
 * 
 * Deploy via Bunny Dashboard:
 * 1. Edge Scripting -> Add Script
 * 2. Script Type: Middleware
 * 3. Attach to Pull Zone: wetter-kesselstadt.de
 * 4. Enable "Run script before cache" in Pull Zone settings
 */

import * as BunnySDK from "https://esm.sh/@bunny.net/edgescript-sdk@0.13.0";

const UPSTREAM = {
  "/api/sensors": {
    url: "https://api.opensensemap.org/boxes/62f77dc305b75c001bb659fc/sensors",
    ttl: 60 // 60 seconds
  },
  "/api/dwd/gemeinde": {
    url: "https://maps.dwd.de/geoserver/dwd/wfs?service=WFS&version=2.0.0&request=GetFeature&typeName=dwd:Warnungen_Gemeinden&outputFormat=application/json&CQL_FILTER=WARNCELLID%3D806435014",
    ttl: 90 // 90 seconds
  },
  "/api/dwd/kreis": {
    url: "https://maps.dwd.de/geoserver/dwd/wfs?service=WFS&version=2.0.0&request=GetFeature&typeName=dwd:Warnungen_Landkreise&outputFormat=application/json&CQL_FILTER=GC_WARNCELLID%3D'106435000'",
    ttl: 90 // 90 seconds
  },
  "/api/forecast": {
    url: "https://api.open-meteo.com/v1/dwd-icon?latitude=50.1314&longitude=8.8953&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,wind_speed_10m_max,wind_gusts_10m_max,sunrise,sunset&hourly=temperature_2m,precipitation_probability,precipitation,weather_code,is_day&forecast_days=7&timezone=Europe%2FBerlin",
    ttl: 1800 // 30 minutes
  }
};

BunnySDK.net.http.servePullZone({ url: "https://wetter-kesselstadt.b-cdn.net" })
  .onClientRequest(async (ctx) => {
    try {
      const url = new URL(ctx.request.url);
      const route = UPSTREAM[url.pathname];

      // Non-API paths pass through to Bunny Storage (static HTML, CSS, JS)
      if (!route) {
        return ctx.request;
      }

      // 1. Security: Only GET and HEAD requests are accepted
      if (ctx.request.method !== "GET" && ctx.request.method !== "HEAD") {
        return new Response(JSON.stringify({ error: "Method Not Allowed" }), {
          status: 405,
          headers: { "Content-Type": "application/json" }
        });
      }

      // 2. Anti-Abuse / Hotlink Protection:
      // Check Sec-Fetch-Site: If present, reject cross-site requests
      const secFetchSite = ctx.request.headers.get("sec-fetch-site");
      if (secFetchSite && secFetchSite !== "same-origin" && secFetchSite !== "none") {
        return new Response(JSON.stringify({ error: "Forbidden: Cross-site requests blocked" }), {
          status: 403,
          headers: { "Content-Type": "application/json" }
        });
      }

      // 3. Edge Cache lookup & TTL check
      let cachedResponse = null;
      let cache = null;
      let cacheKey = null;

      try {
        if (typeof caches !== "undefined" && caches.default) {
          cache = caches.default;
        } else if (typeof caches !== "undefined" && typeof caches.open === "function") {
          cache = await caches.open("weather-cache-v1");
        }
        if (cache) {
          cacheKey = new Request(url.toString(), { method: "GET" });
          cachedResponse = await cache.match(cacheKey);
        }
      } catch (cacheLookupErr) {
        console.error("Cache lookup error:", cacheLookupErr);
      }

      if (cachedResponse) {
        const cachedAt = parseInt(cachedResponse.headers.get("X-Edge-Cached-At") || "0", 10);
        const ageSec = Math.round((Date.now() - cachedAt) / 1000);

        // Cache HIT: within TTL
        if (ageSec < route.ttl) {
          const headers = new Headers(cachedResponse.headers);
          headers.set("X-Edge-Cache", "HIT");
          headers.set("X-Edge-Age-Seconds", ageSec.toString());
          return new Response(cachedResponse.body, {
            status: 200,
            headers
          });
        }
      }

      // 4. Fetch fresh data from upstream API
      try {
        const upstreamRes = await fetch(route.url, {
          headers: {
            "Accept": "application/json",
            "User-Agent": "Wetter-Kesselstadt-Edge/1.0"
          }
        });

        if (!upstreamRes.ok) {
          throw new Error(`Upstream returned HTTP ${upstreamRes.status}`);
        }

        const bodyData = await upstreamRes.arrayBuffer();
        const responseToCache = new Response(bodyData, {
          status: 200,
          headers: {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": `public, max-age=${route.ttl}, s-maxage=${route.ttl}`,
            "X-Edge-Cache": "MISS",
            "X-Edge-Cached-At": Date.now().toString()
          }
        });

        // Cache asynchronously if cache API and waitUntil available
        if (cache && cacheKey) {
          try {
            const putPromise = cache.put(cacheKey, responseToCache.clone());
            if (typeof Bunny !== "undefined" && Bunny.v1 && typeof Bunny.v1.waitUntil === "function") {
              Bunny.v1.waitUntil(putPromise);
            } else {
              await putPromise;
            }
          } catch (cachePutErr) {
            console.error("Cache put error:", cachePutErr);
          }
        }

        return responseToCache;
      } catch (e) {
        // 5. Stale-If-Error fallback: If upstream is down, serve cached data if available
        if (cachedResponse) {
          const headers = new Headers(cachedResponse.headers);
          headers.set("X-Edge-Cache", "STALE");
          headers.set("X-Edge-Warning", "Upstream offline, serving stale cached data");
          return new Response(cachedResponse.body, {
            status: 200,
            headers
          });
        }

        return new Response(JSON.stringify({ error: "Upstream service temporarily unavailable", details: e.message }), {
          status: 502,
          headers: { "Content-Type": "application/json" }
        });
      }
    } catch (topLevelErr) {
      // Catch any unexpected error and return diagnostic JSON instead of crashing with 500
      return new Response(JSON.stringify({
        error: "Edge Middleware Exception",
        message: topLevelErr.message,
        stack: topLevelErr.stack
      }), {
        status: 500,
        headers: { "Content-Type": "application/json" }
      });
    }
  });
