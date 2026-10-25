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
    ttl: 60
  },
  "/api/dwd/gemeinde": {
    url: "https://maps.dwd.de/geoserver/dwd/wfs?service=WFS&version=2.0.0&request=GetFeature&typeName=dwd:Warnungen_Gemeinden&outputFormat=application/json&CQL_FILTER=WARNCELLID%3D806435014",
    ttl: 90
  },
  "/api/dwd/kreis": {
    url: "https://maps.dwd.de/geoserver/dwd/wfs?service=WFS&version=2.0.0&request=GetFeature&typeName=dwd:Warnungen_Landkreise&outputFormat=application/json&CQL_FILTER=GC_WARNCELLID%3D'106435000'",
    ttl: 90
  },
  "/api/forecast": {
    url: "https://api.open-meteo.com/v1/dwd-icon?latitude=50.1314&longitude=8.8953&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,wind_speed_10m_max,wind_gusts_10m_max,sunrise,sunset&hourly=temperature_2m,precipitation_probability,precipitation,weather_code,is_day&forecast_days=7&timezone=Europe%2FBerlin",
    ttl: 1800
  }
};

BunnySDK.net.http.servePullZone({ url: "https://wetter-kesselstadt.b-cdn.net" })
  .onClientRequest(async (ctx) => {
    const url = new URL(ctx.request.url);
    const route = UPSTREAM[url.pathname];

    if (!route) {
      return ctx.request;
    }

    if (ctx.request.method !== "GET" && ctx.request.method !== "HEAD") {
      return new Response(JSON.stringify({ error: "Method Not Allowed" }), {
        status: 405,
        headers: { "Content-Type": "application/json" }
      });
    }

    try {
      const res = await fetch(route.url, {
        headers: {
          "Accept": "application/json",
          "User-Agent": "Wetter-Kesselstadt-Edge/1.0"
        }
      });

      if (!res.ok) {
        return new Response(JSON.stringify({ error: "Upstream HTTP Error", status: res.status }), {
          status: 502,
          headers: { "Content-Type": "application/json" }
        });
      }

      const data = await res.text();
      return new Response(data, {
        status: 200,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": `public, max-age=${route.ttl}, s-maxage=${route.ttl}`,
          "X-Edge-Cache": "PASS",
          "Access-Control-Allow-Origin": "*"
        }
      });
    } catch (err) {
      return new Response(JSON.stringify({ error: err.message, stack: err.stack }), {
        status: 502,
        headers: { "Content-Type": "application/json" }
      });
    }
  });
