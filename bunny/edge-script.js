/**
 * Wetter Kesselstadt - Bunny Edge Script (Middleware)
 * 
 * Provides DSGVO-compliant proxying and edge caching for third-party weather APIs:
 * - openSenseMap (Sensors)
 * - Deutscher Wetterdienst (DWD Warnings)
 * - Open-Meteo (DWD-ICON Model Forecast)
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

// Global in-memory cache shared within edge worker isolate
const MEMORY_CACHE = new Map();

BunnySDK.net.http.servePullZone({ url: "https://wetter-kesselstadt.b-cdn.net" })
  .onClientRequest(async (ctx) => {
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

    // 2. Anti-Abuse: Same-origin check if header is present
    const secFetchSite = ctx.request.headers.get("sec-fetch-site");
    if (secFetchSite && secFetchSite !== "same-origin" && secFetchSite !== "none") {
      return new Response(JSON.stringify({ error: "Forbidden: Cross-site requests blocked" }), {
        status: 403,
        headers: { "Content-Type": "application/json" }
      });
    }

    // 3. Check in-memory edge cache
    const cached = MEMORY_CACHE.get(url.pathname);
    const now = Date.now();

    if (cached) {
      const ageSec = Math.round((now - cached.timestamp) / 1000);
      if (ageSec < route.ttl) {
        return new Response(cached.body, {
          status: 200,
          headers: {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": `public, max-age=${route.ttl - ageSec}, s-maxage=${route.ttl - ageSec}`,
            "X-Edge-Cache": "HIT",
            "X-Edge-Age-Seconds": ageSec.toString(),
            "Access-Control-Allow-Origin": "*"
          }
        });
      }
    }

    // 4. Fetch fresh data from upstream
    try {
      const res = await fetch(route.url, {
        headers: {
          "Accept": "application/json",
          "User-Agent": "Wetter-Kesselstadt-Edge/1.0"
        }
      });

      if (!res.ok) {
        throw new Error(`Upstream returned HTTP ${res.status}`);
      }

      const bodyText = await res.text();

      // Store in memory cache
      MEMORY_CACHE.set(url.pathname, {
        body: bodyText,
        timestamp: now
      });

      return new Response(bodyText, {
        status: 200,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": `public, max-age=${route.ttl}, s-maxage=${route.ttl}`,
          "X-Edge-Cache": "MISS",
          "Access-Control-Allow-Origin": "*"
        }
      });
    } catch (err) {
      // 5. Stale fallback if upstream fails
      if (cached) {
        const ageSec = Math.round((now - cached.timestamp) / 1000);
        return new Response(cached.body, {
          status: 200,
          headers: {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": "public, max-age=15",
            "X-Edge-Cache": "STALE",
            "X-Edge-Age-Seconds": ageSec.toString(),
            "X-Edge-Warning": "Upstream unavailable, serving stale cached data",
            "Access-Control-Allow-Origin": "*"
          }
        });
      }

      return new Response(JSON.stringify({
        error: "Upstream service temporarily unavailable",
        details: err.message
      }), {
        status: 502,
        headers: { "Content-Type": "application/json" }
      });
    }
  })
  .onClientResponse(async (ctx) => {
    const res = ctx.response;
    const headers = new Headers(res.headers);

    // Apply security hardening headers site-wide (both static assets and API)
    headers.set("Strict-Transport-Security", "max-age=63072000; includeSubDomains; preload");
    headers.set("X-Content-Type-Options", "nosniff");
    headers.set("X-Frame-Options", "DENY");
    headers.set("X-Permitted-Cross-Domain-Policies", "none");
    headers.set("Cross-Origin-Opener-Policy", "same-origin");
    headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
    headers.set("Permissions-Policy", "geolocation=(), camera=(), microphone=(), payment=()");
    headers.set(
      "Content-Security-Policy",
      "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data: https://wetter-kesselstadt.de; connect-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; upgrade-insecure-requests;"
    );

    return new Response(res.body, {
      status: res.status,
      statusText: res.statusText,
      headers
    });
  });
