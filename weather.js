/**
 * Wetter Kesselstadt - Modern Static Weather Integration
 * OpenSenseMap API & DWD WFS warnings client
 * Standards-compliant, privacy-first, zero-dependency ES6+
 */

(function () {
  'use strict';

  // --- Configuration ---
  const CONFIG = {
    boxId: '62f77dc305b75c001bb659fc',
    apiUrl: '/api/sensors',
    apiUrlFallback: '/api/sensors',
    dwdGemeindeUrl: '/api/dwd/gemeinde',
    dwdKreisUrl: '/api/dwd/kreis',
    dwdWarnkarteUrl: 'https://www.dwd.de/DE/wetter/warnungen_gemeinden/warnWetter_node.html?ort=Hanau',
    dwdIconModelUrl: 'https://www.dwd.de/DE/forschung/wettervorhersage/num_modellierung/01_num_vorhersagemodelle/regionalmodell_icon_d2.html',
    forecastUrl: '/api/forecast',
    forecastMinIntervalSec: 1800, // Cache for 30 minutes (ICON runs every 3 hours)
    refreshIntervalSec: 90,
    retryIntervalSec: 10,
    dwdMinIntervalSec: 90,
    fetchTimeoutMs: 6000,
    manualCooldownSec: 10
  };

  // State
  let state = {
    weatherStatus: 'initial',
    dwdStatus: 'initial',
    forecastStatus: 'initial',
    lastFetchTime: null,
    lastDwdFetchTime: null,
    lastForecastFetchTime: null,
    weatherData: null,
    dwdWarnings: [],
    dwdTimestamp: null,
    forecastData: null,
    countdownSec: CONFIG.refreshIntervalSec,
    timerId: null,
    countdownTimerId: null,
    cooldownTimerId: null,
    lastManualRefreshTime: 0,
    isFetching: false
  };

  // --- Helper Functions ---
  function fetchWithTimeout(url, timeoutMs = CONFIG.fetchTimeoutMs) {
    const controller = new AbortController();
    const id = setTimeout(() => controller.abort(), timeoutMs);
    return fetch(url, {
      signal: controller.signal,
      cache: 'no-cache',
      headers: {
        'Accept': 'application/json'
      }
    }).finally(() => clearTimeout(id));
  }

  function formatGermanNumber(val, decimals = 1) {
    if (val === null || val === undefined || isNaN(val)) return '--';
    return Number(val).toLocaleString('de-DE', {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals
    });
  }

  function formatTimeHHMMSS(date) {
    if (!date) return '--:--:--';
    const d = (date instanceof Date) ? date : new Date(date);
    if (isNaN(d.getTime())) return '--:--:--';
    return d.toLocaleTimeString('de-DE', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      timeZone: 'Europe/Berlin'
    });
  }

  function formatDwdTime(isoStr) {
    if (!isoStr) return '';
    try {
      const d = new Date(isoStr);
      if (isNaN(d.getTime())) return '';
      return d.toLocaleDateString('de-DE', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        timeZone: 'Europe/Berlin'
      }) + ' ' + d.toLocaleTimeString('de-DE', {
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'Europe/Berlin'
      }) + ' Uhr';
    } catch (e) {
      return '';
    }
  }

  function isValidNum(n) {
    return typeof n === 'number' && !isNaN(n) && isFinite(n);
  }

  // Upstream forecast values are untrusted: coerce to a finite number or null
  // before interpolating them into innerHTML (never interpolate raw strings).
  function toFiniteNumber(val) {
    if (typeof val === 'number') return Number.isFinite(val) ? val : null;
    if (typeof val === 'string' && val.trim() !== '') {
      const n = Number(val);
      return Number.isFinite(n) ? n : null;
    }
    return null;
  }

  function toPercent(val) {
    const n = toFiniteNumber(val);
    if (n === null) return 0;
    return Math.round(Math.min(100, Math.max(0, n)));
  }

  function toRoundedOrNull(val) {
    const n = toFiniteNumber(val);
    return n === null ? null : Math.round(n);
  }

  // Accepts only a leading HH:MM time part; anything else yields ''.
  function toTimeHHMM(str) {
    if (typeof str !== 'string') return '';
    const m = str.match(/^(\d{2}):(\d{2})/);
    return m ? `${m[1]}:${m[2]}` : '';
  }

  // --- US EPA AQI InstantCast & Sensor Synthesis (matches BoxViewer implementation) ---
  function interpolateAqi(c, cLow, cHigh, iLow, iHigh) {
    return ((iHigh - iLow) / (cHigh - cLow)) * (c - cLow) + iLow;
  }

  function calculateUsEpaInstantCast(rawVal, isPm25) {
    if (!isValidNum(rawVal) || rawVal < 0) {
      return null;
    }

    if (isPm25) {
      // US EPA PM2.5 (2024 revised standard, rounded to 1 decimal place)
      const c = Math.round(rawVal * 10) / 10;
      if (c <= 9.0) {
        return { value: interpolateAqi(c, 0.0, 9.0, 0.0, 50.0), label: 'Gut', cls: 'status-good' };
      }
      if (c <= 35.4) {
        return { value: interpolateAqi(c, 9.1, 35.4, 51.0, 100.0), label: 'Mäßig', cls: 'status-moderate' };
      }
      if (c <= 55.4) {
        return { value: interpolateAqi(c, 35.5, 55.4, 101.0, 150.0), label: 'Sensible Gruppen', cls: 'status-sensitive' };
      }
      if (c <= 125.4) {
        return { value: interpolateAqi(c, 55.5, 125.4, 151.0, 200.0), label: 'Ungesund', cls: 'status-unhealthy' };
      }
      if (c <= 225.4) {
        return { value: interpolateAqi(c, 125.5, 225.4, 201.0, 300.0), label: 'Sehr ungesund', cls: 'status-very-unhealthy' };
      }
      const val = Math.min(500, interpolateAqi(Math.min(c, 500.0), 225.5, 325.4, 301.0, 500.0));
      return { value: val, label: 'Gefährlich', cls: 'status-hazardous' };
    } else {
      // US EPA PM10 (integer truncated)
      const c = Math.floor(rawVal);
      if (c <= 54) {
        return { value: interpolateAqi(c, 0, 54, 0, 50), label: 'Gut', cls: 'status-good' };
      }
      if (c <= 154) {
        return { value: interpolateAqi(c, 55, 154, 51, 100), label: 'Mäßig', cls: 'status-moderate' };
      }
      if (c <= 254) {
        return { value: interpolateAqi(c, 155, 254, 101, 150), label: 'Sensible Gruppen', cls: 'status-sensitive' };
      }
      if (c <= 354) {
        return { value: interpolateAqi(c, 255, 354, 151, 200), label: 'Ungesund', cls: 'status-unhealthy' };
      }
      if (c <= 424) {
        return { value: interpolateAqi(c, 355, 424, 201, 300), label: 'Sehr ungesund', cls: 'status-very-unhealthy' };
      }
      const val = Math.min(500, interpolateAqi(Math.min(c, 604), 425, 504, 301, 500));
      return { value: val, label: 'Gefährlich', cls: 'status-hazardous' };
    }
  }

  function calculateConsolidatedAqi(pm25Val, pm10Val) {
    const has25 = isValidNum(pm25Val) && pm25Val >= 0;
    const has10 = isValidNum(pm10Val) && pm10Val >= 0;

    if (!has25 && !has10) {
      return { value: null, label: 'Keine Daten', cls: 'status-neutral', dominant: null };
    }

    const aqi25 = has25 ? calculateUsEpaInstantCast(pm25Val, true) : null;
    const aqi10 = has10 ? calculateUsEpaInstantCast(pm10Val, false) : null;

    if (aqi25 && aqi10) {
      // Worst-case consolidation: pick the higher index score
      if (aqi25.value >= aqi10.value) {
        return {
          value: Math.round(aqi25.value),
          label: aqi25.label,
          cls: aqi25.cls,
          dominant: 'PM2.5'
        };
      } else {
        return {
          value: Math.round(aqi10.value),
          label: aqi10.label,
          cls: aqi10.cls,
          dominant: 'PM10'
        };
      }
    }

    if (aqi25) {
      return {
        value: Math.round(aqi25.value),
        label: aqi25.label,
        cls: aqi25.cls,
        dominant: 'PM2.5'
      };
    }

    return {
      value: Math.round(aqi10.value),
      label: aqi10.label,
      cls: aqi10.cls,
      dominant: 'PM10'
    };
  }

  // --- Sensor Value Color Resolver (matches BoxViewer SensorValueColorResolver.kt) ---
  function isLightMode() {
    const theme = document.documentElement.getAttribute('data-theme');
    if (theme === 'light') return true;
    if (theme === 'dark') return false;
    return !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches);
  }

  function resolveSensorValueColor(type, value) {
    if (!isValidNum(value)) return null;
    const light = isLightMode();

    switch (type) {
      case 'temp':
        if (value <= 0.0) return '#1e88e5';
        if (value <= 15.0) return light ? '#0284c7' : '#64b5f6';
        if (value <= 25.0) return light ? '#16a34a' : '#4caf50';
        if (value <= 32.0) return light ? '#d97706' : '#ffa726';
        return light ? '#dc2626' : '#e53935';

      case 'humidity':
        if (value < 30.0) return light ? '#d97706' : '#ffb74d';
        if (value <= 60.0) return light ? '#16a34a' : '#4caf50';
        return light ? '#0284c7' : '#0288d1';

      case 'pressure':
        if (value < 1000.0) return light ? '#64748b' : '#90a4ae';
        if (value <= 1020.0) return light ? '#16a34a' : '#4caf50';
        return light ? '#b45309' : '#fbc02d';

      case 'pm10': {
        const c = Math.floor(value);
        if (c <= 54) return light ? '#059669' : '#10b981';
        if (c <= 154) return light ? '#d97706' : '#f59e0b';
        if (c <= 254) return light ? '#c2410c' : '#f97316';
        if (c <= 354) return light ? '#dc2626' : '#ef4444';
        if (c <= 424) return light ? '#7e22ce' : '#a855f7';
        return light ? '#9f1239' : '#e11d48';
      }

      case 'pm25': {
        const c = Math.round(value * 10) / 10;
        if (c <= 9.0) return light ? '#059669' : '#10b981';
        if (c <= 35.4) return light ? '#d97706' : '#f59e0b';
        if (c <= 55.4) return light ? '#c2410c' : '#f97316';
        if (c <= 125.4) return light ? '#dc2626' : '#ef4444';
        if (c <= 225.4) return light ? '#7e22ce' : '#a855f7';
        return light ? '#9f1239' : '#e11d48';
      }

      case 'aqi': {
        if (value <= 50) return light ? '#059669' : '#10b981';
        if (value <= 100) return light ? '#d97706' : '#f59e0b';
        if (value <= 150) return light ? '#c2410c' : '#f97316';
        if (value <= 200) return light ? '#dc2626' : '#ef4444';
        if (value <= 300) return light ? '#7e22ce' : '#a855f7';
        return light ? '#9f1239' : '#e11d48';
      }

      default:
        return null;
    }
  }

  // --- OpenSenseMap Parsing ---
  function parseSenseBoxSensors(sensorsArray) {
    if (!Array.isArray(sensorsArray) || sensorsArray.length === 0) return null;

    const result = {
      temperature: null,
      pressure: null,
      humidity: null,
      pm10: null,
      pm25: null,
      latestDate: null
    };

    let maxCreatedAt = 0;

    for (const sensor of sensorsArray) {
      const title = (sensor.title || '').trim();
      const unit = (sensor.unit || '').trim();
      const last = sensor.lastMeasurement;
      if (!last || last.value === undefined || last.value === null) continue;

      const numVal = parseFloat(last.value);
      if (isNaN(numVal)) continue;

      const created = last.createdAt ? new Date(last.createdAt) : null;
      if (created && created.getTime() > maxCreatedAt) {
        maxCreatedAt = created.getTime();
      }

      // Identify sensor
      if (title === 'Lufttemperatur' || unit === '°C' || title.toLowerCase().includes('temperatur')) {
        result.temperature = { value: numVal, unit: '°C', decimals: 1, title: 'Lufttemperatur', createdAt: last.createdAt };
      } else if (title === 'atm. Luftdruck' || unit === 'hPa' || title.toLowerCase().includes('druck')) {
        result.pressure = { value: numVal, unit: 'hPa', decimals: 0, title: 'atm. Luftdruck', createdAt: last.createdAt };
      } else if (title === 'Luftfeuchte' || unit === '%' || title.toLowerCase().includes('feuchte')) {
        result.humidity = { value: numVal, unit: '%', decimals: 0, title: 'Luftfeuchte', createdAt: last.createdAt };
      } else if (title === 'PM10' || title.toUpperCase().includes('PM10')) {
        result.pm10 = { value: numVal, unit: 'µg/m³', decimals: 1, title: 'PM10', createdAt: last.createdAt };
      } else if (title === 'PM2.5' || title.toUpperCase().includes('PM2.5') || title.toUpperCase().includes('PM2,5')) {
        result.pm25 = { value: numVal, unit: 'µg/m³', decimals: 1, title: 'PM2.5', createdAt: last.createdAt };
      }
    }

    if (maxCreatedAt > 0) {
      result.latestDate = new Date(maxCreatedAt);
    }

    // At least one valid value
    if (result.temperature || result.pressure || result.humidity || result.pm10 || result.pm25) {
      return result;
    }
    return null;
  }

  // --- Fetch Weather ---
  async function fetchWeatherData() {
    let rawSensors = null;
    let isRetry = false;
    let isStale = false;

    // 1. Try Live API
    try {
      const resp = await fetchWithTimeout(CONFIG.apiUrl);
      if (resp.ok) {
        const edgeCache = resp.headers.get('x-edge-cache') || '';
        if (edgeCache.toUpperCase() === 'STALE') {
          isStale = true;
        }
        const json = await resp.json();
        rawSensors = json.sensors || json;
      }
    } catch (err) {
      // Retry once after 400ms
      try {
        await new Promise(r => setTimeout(r, 400));
        const respRetry = await fetchWithTimeout(CONFIG.apiUrl);
        if (respRetry.ok) {
          const edgeCache = respRetry.headers.get('x-edge-cache') || '';
          if (edgeCache.toUpperCase() === 'STALE') {
            isStale = true;
          }
          const json = await respRetry.json();
          rawSensors = json.sensors || json;
          isRetry = true;
        }
      } catch (e) {
        rawSensors = null;
      }
    }

    if (rawSensors) {
      const parsed = parseSenseBoxSensors(rawSensors);
      if (parsed) {
        return {
          parsed,
          fetchedAt: Date.now(),
          status: isStale ? 'backup (stale-edge)' : (isRetry ? 'live (after retry)' : 'live')
        };
      }
    }

    // 2. Active in-memory session fallback (if a previous fetch in this tab succeeded)
    if (state.weatherData && state.weatherData.parsed) {
      return {
        parsed: state.weatherData.parsed,
        fetchedAt: state.weatherData.fetchedAt,
        status: 'backup (lastgood)'
      };
    }

    // 3. Offline / no data available
    return {
      parsed: null,
      fetchedAt: null,
      status: 'offline'
    };
  }

  // --- Fetch DWD Warnings ---
  async function fetchDwdWarnings(force = false) {
    const now = Date.now();

    // Rate-limiting: DWD warnings change slowly. During short error retries,
    // do not hammer the DWD Geoserver if we already have valid data from within the last 90 seconds.
    if (!force && state.lastDwdFetchTime && (now - state.lastDwdFetchTime < CONFIG.dwdMinIntervalSec * 1000)) {
      const activeWarnings = (state.dwdWarnings || []).filter(w => !w.end || new Date(w.end).getTime() > now);
      return {
        warnings: activeWarnings,
        apiTimestamp: state.dwdTimestamp,
        fetchedAt: state.lastDwdFetchTime,
        status: activeWarnings.length === 0 && state.dwdStatus.startsWith('live') ? 'live (no warnings)' : state.dwdStatus
      };
    }

    let features = [];
    let apiSuccess = false;
    let apiTimestamp = '';
    let isStaleDwd = false;

    try {
      const [gemeindeRes, kreisRes] = await Promise.allSettled([
        fetchWithTimeout(CONFIG.dwdGemeindeUrl).then(async r => {
          if (!r.ok) return null;
          if ((r.headers.get('x-edge-cache') || '').toUpperCase() === 'STALE') isStaleDwd = true;
          return r.json();
        }),
        fetchWithTimeout(CONFIG.dwdKreisUrl).then(async r => {
          if (!r.ok) return null;
          if ((r.headers.get('x-edge-cache') || '').toUpperCase() === 'STALE') isStaleDwd = true;
          return r.json();
        })
      ]);

      if (gemeindeRes.status === 'fulfilled' && gemeindeRes.value) {
        apiSuccess = true;
        if (gemeindeRes.value.features) {
          features = features.concat(gemeindeRes.value.features);
        }
        if (gemeindeRes.value.timeStamp) {
          apiTimestamp = gemeindeRes.value.timeStamp;
        }
      }

      if (kreisRes.status === 'fulfilled' && kreisRes.value) {
        apiSuccess = true;
        if (kreisRes.value.features) {
          features = features.concat(kreisRes.value.features);
        }
        if (!apiTimestamp && kreisRes.value.timeStamp) {
          apiTimestamp = kreisRes.value.timeStamp;
        }
      }
    } catch (e) {}

    if (apiSuccess) {
      state.lastDwdFetchTime = Date.now();
      const warnings = processDwdFeatures(features);
      return {
        warnings,
        apiTimestamp: apiTimestamp || new Date().toISOString(),
        fetchedAt: state.lastDwdFetchTime,
        status: isStaleDwd ? 'backup (stale-edge)' : (warnings.length === 0 ? 'live (no warnings)' : 'live')
      };
    }

    // Active in-memory session fallback (if previous fetch in this tab succeeded)
    if (state.dwdWarnings && state.dwdWarnings.length >= 0 && state.dwdStatus.startsWith('live')) {
      const now = Date.now();
      const nonExpired = state.dwdWarnings.filter(w => !w.end || new Date(w.end).getTime() > now);
      return {
        warnings: nonExpired,
        apiTimestamp: state.dwdTimestamp,
        fetchedAt: state.lastFetchTime ? state.lastFetchTime.getTime() : Date.now(),
        status: 'backup (lastgood)'
      };
    }

    return {
      warnings: [],
      apiTimestamp: null,
      fetchedAt: null,
      status: 'offline'
    };
  }

  // --- Open-Meteo DWD ICON Forecast Client ---
  async function fetchForecastData(force = false) {
    const now = Date.now();

    // Cache check: weather models update every 3 hours. Do not refetch within 30 min unless forced.
    if (!force && state.forecastData && state.lastForecastFetchTime && (now - state.lastForecastFetchTime.getTime() < CONFIG.forecastMinIntervalSec * 1000)) {
      return {
        data: state.forecastData,
        fetchedAt: state.lastForecastFetchTime.getTime(),
        status: state.forecastStatus === 'live' ? 'cached' : state.forecastStatus
      };
    }

    try {
      const res = await fetchWithTimeout(CONFIG.forecastUrl);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const edgeCache = res.headers.get('x-edge-cache') || '';
      const isStale = edgeCache.toUpperCase() === 'STALE';
      const json = await res.json();

      if (json && json.daily && json.hourly) {
        return {
          data: json,
          fetchedAt: now,
          status: isStale ? 'backup (stale-edge)' : 'live'
        };
      }
      throw new Error('Ungültiges Vorhersageformat von Open-Meteo');
    } catch (err) {
      console.warn('Forecast fetch failed:', err);
      if (state.forecastData) {
        return {
          data: state.forecastData,
          fetchedAt: state.lastForecastFetchTime ? state.lastForecastFetchTime.getTime() : now,
          status: 'backup'
        };
      }
      return {
        data: null,
        fetchedAt: null,
        status: 'empty (error)'
      };
    }
  }

  // WMO Weather Interpretation Codes (WMO code -> Text & FontAwesome Icon)
  function getWeatherCodeInfo(code, isDay = 1) {
    switch (code) {
      case 0:
        return isDay
          ? { label: 'Sonnig', icon: 'fa-sun', cls: 'icon-sun' }
          : { label: 'Klar', icon: 'fa-moon', cls: 'icon-moon' };
      case 1:
        return isDay
          ? { label: 'Überwiegend sonnig', icon: 'fa-sun', cls: 'icon-sun' }
          : { label: 'Überwiegend klar', icon: 'fa-moon', cls: 'icon-moon' };
      case 2:
        return isDay
          ? { label: 'Heiter bis wolkig', icon: 'fa-cloud-sun', cls: 'icon-cloud-sun' }
          : { label: 'Leicht bewölkt', icon: 'fa-cloud-moon', cls: 'icon-cloud-moon' };
      case 3:
        return { label: 'Bedeckt', icon: 'fa-cloud', cls: 'icon-cloud' };
      case 45:
        return { label: 'Nebel', icon: 'fa-smog', cls: 'icon-fog' };
      case 48:
        return { label: 'Reifnebel', icon: 'fa-smog', cls: 'icon-fog' };
      case 51:
        return { label: 'Leichter Nieselregen', icon: 'fa-cloud-rain', cls: 'icon-rain-light' };
      case 53:
        return { label: 'Mäßiger Nieselregen', icon: 'fa-cloud-rain', cls: 'icon-rain-light' };
      case 55:
        return { label: 'Dichter Nieselregen', icon: 'fa-cloud-rain', cls: 'icon-rain' };
      case 56:
      case 57:
        return { label: 'Gefrierender Niesel', icon: 'fa-snowflake', cls: 'icon-snow' };
      case 61:
        return isDay
          ? { label: 'Leichter Regen', icon: 'fa-cloud-sun-rain', cls: 'icon-rain-light' }
          : { label: 'Leichter Regen', icon: 'fa-cloud-moon-rain', cls: 'icon-rain-light' };
      case 63:
        return { label: 'Mäßiger Regen', icon: 'fa-cloud-rain', cls: 'icon-rain' };
      case 65:
        return { label: 'Kräftiger Regen', icon: 'fa-cloud-showers-heavy', cls: 'icon-rain-heavy' };
      case 66:
      case 67:
        return { label: 'Gefrierender Regen', icon: 'fa-snowflake', cls: 'icon-snow' };
      case 71:
        return { label: 'Leichter Schneefall', icon: 'fa-snowflake', cls: 'icon-snow' };
      case 73:
        return { label: 'Mäßiger Schneefall', icon: 'fa-snowflake', cls: 'icon-snow' };
      case 75:
        return { label: 'Starker Schneefall', icon: 'fa-snowflake', cls: 'icon-snow' };
      case 77:
        return { label: 'Schneegriesel', icon: 'fa-snowflake', cls: 'icon-snow' };
      case 80:
        return isDay
          ? { label: 'Leichte Schauer', icon: 'fa-cloud-sun-rain', cls: 'icon-rain-light' }
          : { label: 'Leichte Schauer', icon: 'fa-cloud-moon-rain', cls: 'icon-rain-light' };
      case 81:
        return { label: 'Regenschauer', icon: 'fa-cloud-rain', cls: 'icon-rain' };
      case 82:
        return { label: 'Kräftige Schauer', icon: 'fa-cloud-showers-heavy', cls: 'icon-rain-heavy' };
      case 85:
        return { label: 'Schneeschauer', icon: 'fa-snowflake', cls: 'icon-snow' };
      case 86:
        return { label: 'Kräftige Schneeschauer', icon: 'fa-snowflake', cls: 'icon-snow' };
      case 95:
        return { label: 'Gewitter', icon: 'fa-cloud-bolt', cls: 'icon-storm' };
      case 96:
        return { label: 'Gewitter mit Hagel', icon: 'fa-cloud-bolt', cls: 'icon-storm' };
      case 99:
        return { label: 'Schweres Gewitter', icon: 'fa-cloud-bolt', cls: 'icon-storm' };
      default:
        return { label: 'Wolkig', icon: 'fa-cloud', cls: 'icon-cloud' };
    }
  }

  function getDwdLevel(severity, event, ecGroup) {
    if (ecGroup === 'HEAT' || (event && event.toUpperCase().includes('HITZE'))) {
      return 50; // Hitzewarnung
    }
    switch ((severity || '').toUpperCase()) {
      case 'EXTREME': return 4;
      case 'SEVERE': return 3;
      case 'MODERATE': return 2;
      case 'MINOR': return 1;
      default: return 0;
    }
  }

  function getDwdLevelName(lvl) {
    switch (lvl) {
      case 50: return 'Hitzewarnung';
      case 4: return 'extreme Unwetter';
      case 3: return 'Unwetter';
      case 2: return 'markante Wetterwarnung';
      case 1: return 'Wetterwarnung';
      default: return 'Hinweis';
    }
  }

  function getDwdLevelColor(lvl) {
    const light = isLightMode();
    switch (lvl) {
      case 50: return light ? '#6b21a8' : '#9e46f8'; // DWD Extreme Hitze (RGB 158, 70, 248)
      case 4: return light ? '#880e4f' : '#c2185b';  // DWD Extremes Unwetter (RGB 136, 14, 79)
      case 3: return light ? '#b91c1c' : '#e53935';  // DWD Unwetterwarnung (RGB 229, 57, 53)
      case 2: return light ? '#c2410c' : '#fb8c00';  // DWD Markantes Wetter (RGB 251, 140, 0)
      case 1: return light ? '#854d0e' : '#ffeb3b';  // DWD Wetterwarnung (RGB 255, 235, 59)
      default: return '';
    }
  }

  function getHighestDwdWarningColor(warnings) {
    if (!Array.isArray(warnings) || warnings.length === 0) return '';
    // Priority order: 4 (Extreme) > 3 (Unwetter) > 50 (Hitze) > 2 (Markant) > 1 (Gelb)
    const order = [4, 3, 50, 2, 1];
    for (const lvl of order) {
      if (warnings.some(w => w.level === lvl)) {
        return getDwdLevelColor(lvl);
      }
    }
    return getDwdLevelColor(warnings[0].level);
  }

  function processDwdFeatures(features) {
    if (!Array.isArray(features)) return [];
    const now = Date.now();
    const list = [];

    for (const f of features) {
      const p = f.properties;
      if (!p) continue;

      const event = p.EVENT || p.HEADLINE || 'Warnung';
      const severity = p.SEVERITY || '';
      const ecGroup = p.EC_GROUP || '';
      const level = getDwdLevel(severity, event, ecGroup);
      const start = p.ONSET || p.START || '';
      const end = p.EXPIRES || p.END || '';

      // Check if expired
      if (end) {
        const endDate = new Date(end);
        if (!isNaN(endDate.getTime()) && endDate.getTime() < now) {
          continue;
        }
      }

      list.push({
        id: p.IDENTIFIER || '',
        event: event,
        headline: p.HEADLINE || event,
        level: level,
        levelName: getDwdLevelName(level),
        start: start,
        end: end,
        desc: p.DESCRIPTION || '',
        instruction: p.INSTRUCTION || '',
        sent: p.SENT || ''
      });
    }

    // Deduplicate
    // Note: DWD issues warnings on both Gemeinde (WARNCELLID) and Landkreis (GC_WARNCELLID) levels.
    // Their IDENTIFIERs (w.id) differ even for the exact same meteorological warning event.
    // We deduplicate by event name, level, and normalized start/end times.
    const dedup = [];
    const seen = new Set();
    for (const w of list) {
      const startTime = w.start ? new Date(w.start).getTime() : 0;
      const endTime = w.end ? new Date(w.end).getTime() : 0;
      const eventKey = (w.event || w.headline || '').trim().toUpperCase();
      const key = `${eventKey}_${w.level}_${startTime}_${endTime}`;
      if (!seen.has(key)) {
        seen.add(key);
        dedup.push(w);
      }
    }

    // Sort by level descending, then start date
    dedup.sort((a, b) => {
      if (b.level !== a.level) return b.level - a.level;
      const aTime = a.start ? new Date(a.start).getTime() : 0;
      const bTime = b.start ? new Date(b.start).getTime() : 0;
      return aTime - bTime;
    });

    return dedup;
  }

  // --- Render Functions ---
  function renderWeatherUI() {
    const data = state.weatherData?.parsed;
    const weatherStatus = state.weatherData?.status || 'empty (error)';
    const now = new Date();

    // 1. Metric Cards
    updateMetricCard('temp', data?.temperature?.value, 1, '°C');
    updateMetricCard('pressure', data?.pressure?.value, 0, 'hPa');
    updateMetricCard('humidity', data?.humidity?.value, 0, '%');
    updateMetricCard('pm10', data?.pm10?.value, 1, 'µg/m³');
    updateMetricCard('pm25', data?.pm25?.value, 1, 'µg/m³');

    // 2. Air Quality Metric Card & Badge (Consolidated US EPA InstantCast)
    const aqi = calculateConsolidatedAqi(data?.pm25?.value, data?.pm10?.value);
    updateMetricCard('aqi', aqi.value, 0, 'AQI');

    const aqiBadge = document.getElementById('aqi-badge');
    if (aqiBadge) {
      aqiBadge.textContent = aqi.label;
      aqiBadge.className = `metric-badge ${aqi.cls}`;
    }

    const dominantEl = document.getElementById('aqi-dominant-pollutant');
    if (dominantEl) {
      if (aqi.dominant === 'PM2.5') {
        dominantEl.innerHTML = 'Dominant: PM<sub>2.5</sub>';
      } else if (aqi.dominant === 'PM10') {
        dominantEl.innerHTML = 'Dominant: PM<sub>10</sub>';
      } else {
        dominantEl.textContent = 'US EPA Standard';
      }
    }

    // 3. Status Bar
    const statusPill = document.getElementById('weather-status-pill');
    if (statusPill) {
      if (weatherStatus.startsWith('live')) {
        statusPill.textContent = 'live';
      } else if (weatherStatus.includes('backup')) {
        statusPill.textContent = 'backup (letzter Stand)';
      } else if (weatherStatus === 'offline' || weatherStatus === 'empty (error)') {
        statusPill.textContent = 'offline';
      } else {
        statusPill.textContent = weatherStatus;
      }
      statusPill.className = 'status-pill ' + getStatusClass(weatherStatus);
    }

    const sensorTimeEl = document.getElementById('val-sensor-time');
    if (sensorTimeEl) {
      sensorTimeEl.textContent = data?.latestDate ? formatTimeHHMMSS(data.latestDate) + ' Uhr' : '--:--:--';
    }

    const fetchTimeEl = document.getElementById('val-fetch-time');
    if (fetchTimeEl) {
      fetchTimeEl.textContent = state.lastFetchTime ? formatTimeHHMMSS(state.lastFetchTime) + ' Uhr' : '--:--:--';
    }

    // 4. Upstream outage alert banner
    const outageBanner = document.getElementById('upstream-notice');
    if (outageBanner) {
      if (weatherStatus === 'offline' || weatherStatus === 'empty (error)') {
        outageBanner.classList.add('is-visible');
        const msg = outageBanner.querySelector('.notice-text');
        if (msg) {
          msg.textContent = 'Die OpenSenseMap-Schnittstelle ist derzeit nicht erreichbar. Sobald die Verbindung wiederhergestellt ist, werden die aktuellen Messwerte automatisch geladen.';
        }
      } else if (weatherStatus.includes('backup')) {
        outageBanner.classList.add('is-visible');
        const msg = outageBanner.querySelector('.notice-text');
        if (msg) {
          msg.textContent = 'Die OpenSenseMap-Schnittstelle antwortet vorübergehend nicht. Angezeigt werden die zuletzt im Arbeitsspeicher gehaltenen Messwerte.';
        }
      } else {
        outageBanner.classList.remove('is-visible');
      }
    }

    // 5. Visual Refresh flash on container (only on successful live update)
    if (weatherStatus.startsWith('live')) {
      const container = document.getElementById('weather-dashboard');
      if (container) {
        container.classList.add('refreshed');
        setTimeout(() => container.classList.remove('refreshed'), 400);
      }
    }
  }

  function updateMetricCard(idPrefix, val, decimals, unit) {
    const el = document.getElementById(`metric-${idPrefix}`);
    if (!el) return;
    const formatted = val !== undefined && val !== null ? formatGermanNumber(val, decimals) : '--';
    const numSpan = el.querySelector('.metric-number');
    if (numSpan) {
      numSpan.textContent = formatted;
    }

    // Apply dynamic value color as card accent (Variante 2)
    const dynamicColor = resolveSensorValueColor(idPrefix, val);
    if (dynamicColor) {
      el.style.setProperty('--card-accent', dynamicColor);
    } else {
      el.style.removeProperty('--card-accent');
    }
  }

  function getStatusClass(status) {
    if (!status || status === 'initial') return 'status-neutral';
    if (status.startsWith('live')) return 'status-live';
    if (status.includes('backup')) return 'status-backup';
    return 'status-error';
  }

  function setTextById(id, text) {
    const el = document.getElementById(id);
    if (el) el.textContent = text;
  }

  function renderDwdUI() {
    const container = document.getElementById('dwd-warnings-container');
    if (!container) return;

    const warnings = state.dwdWarnings;
    const status = state.dwdStatus;
    const timestamp = state.dwdTimestamp;
    const standTimeStr = timestamp ? formatDwdTime(timestamp) : '';

    let html = '';

    if (!warnings || warnings.length === 0) {
      if (status === 'empty (error)') {
        html = `
          <div class="dwd-item level-error">
            <span class="dwd-badge level-error">Fehler</span>
            <div class="dwd-head"><strong>Die aktuellen Wetterwarnungen konnten nicht abgerufen werden.</strong></div>
            <div class="dwd-desc">Aktuelle Informationen finden Sie auf der <a href="${CONFIG.dwdWarnkarteUrl}" target="_blank" rel="noopener">offiziellen DWD-Warnkarte für Hanau</a>.</div>
          </div>
        `;
      } else {
        html = `
          <div class="dwd-item level-0">
            <div class="dwd-all-clear">
              <i class="fa-solid fa-circle-check"></i>
              <div>
                <strong>Aktuell liegt keine Wetterwarnung für Hanau vor.</strong>
                <p>Es bestehen keine Unwetter- oder markanten Warnungen für das Stadtgebiet Hanau und den Main-Kinzig-Kreis.</p>
              </div>
            </div>
          </div>
        `;
      }
    } else {
      for (const w of warnings) {
        const lvlCls = `level-${w.level}`;
        let timeStr = '';
        if (w.start || w.end) {
          timeStr = `<div class="dwd-time"><i class="fa-regular fa-clock"></i> `;
          if (w.start) timeStr += `von ${formatDwdTime(w.start)} `;
          if (w.end) timeStr += `bis ${formatDwdTime(w.end)}`;
          timeStr += `</div>`;
        }
        let descStr = '';
        if (w.desc) {
          descStr += `<div class="dwd-desc">${escapeHtml(w.desc)}</div>`;
        }
        if (w.instruction) {
          descStr += `<div class="dwd-instruction"><strong>Handlungsempfehlung:</strong> ${escapeHtml(w.instruction)}</div>`;
        }

        html += `
          <div class="dwd-item ${lvlCls}">
            <div class="dwd-item-header">
              <span class="dwd-badge ${lvlCls}">${escapeHtml(w.levelName)}</span>
              <span class="dwd-event-title">${escapeHtml(w.headline || w.event)}</span>
            </div>
            ${timeStr}
            ${descStr}
          </div>
        `;
      }
    }

    // Stand & Meta Footer
    html += `
      <div class="dwd-meta-footer">
        <span>Quelle: Deutscher Wetterdienst (DWD)</span>
        ${standTimeStr ? `<span>• Datenstand: ${escapeHtml(standTimeStr)}</span>` : ''}
        <span class="dwd-status-tag">• Status: ${escapeHtml(status)}</span>
      </div>
    `;

    container.innerHTML = html;

    // Set warning triangle icon color to match the highest active warning level
    const warningIcon = document.getElementById('dwd-warning-icon');
    if (warningIcon) {
      if (warnings && warnings.length > 0) {
        warningIcon.style.color = getHighestDwdWarningColor(warnings);
      } else {
        warningIcon.style.color = '';
      }
    }
  }

  // --- Render Forecast UI (24-Hour Timeline & 7-Day Trend) ---
  function renderForecastUI() {
    const container = document.getElementById('forecast-content');
    if (!container) return;

    const forecast = state.forecastData;
    const status = state.forecastStatus;

    if (!forecast) {
      if (status === 'empty (error)') {
        container.innerHTML = `
          <div class="forecast-error">
            <i class="fa-solid fa-triangle-exclamation"></i>
            <div>
              <strong>Die Wettervorhersage konnte nicht geladen werden.</strong>
              <p>Die Schnittstelle zu Open-Meteo (DWD ICON) ist vorübergehend nicht erreichbar.</p>
            </div>
          </div>
        `;
      } else {
        container.innerHTML = `
          <div class="forecast-loading">
            <i class="fa-solid fa-spinner fa-spin"></i>
            <div>
              <strong>Lade DWD ICON Wettervorhersage...</strong>
              <p>Berechnung des DWD ICON-Modells wird von Open-Meteo abgerufen.</p>
            </div>
          </div>
        `;
      }
      return;
    }

    // 1. Build 24-Hour Hourly Timeline Strip
    let hourlyItemsHtml = '';
    const hourlyTimes = forecast.hourly?.time || [];
    if (hourlyTimes.length > 0) {
      // Determine current hour ISO in Europe/Berlin
      const now = new Date();
      const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Europe/Berlin',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        hourCycle: 'h23'
      }).formatToParts(now);
      const getPart = type => parts.find(p => p.type === type)?.value;
      const currentHourIso = `${getPart('year')}-${getPart('month')}-${getPart('day')}T${getPart('hour')}:00`;

      let startIdx = hourlyTimes.findIndex(t => t >= currentHourIso);
      if (startIdx === -1) startIdx = 0;
      const endIdx = Math.min(startIdx + 24, hourlyTimes.length);

      for (let idx = startIdx; idx < endIdx; idx++) {
        const timeStr = typeof hourlyTimes[idx] === 'string' ? hourlyTimes[idx] : '';
        const [datePart, hourPartRaw] = timeStr.split('T');
        const hourPart = toTimeHHMM(hourPartRaw);
        const isCurrent = (idx === startIdx);
        const isMidnight = (hourPart === '00:00');
        const temp = toRoundedOrNull(forecast.hourly.temperature_2m?.[idx]);
        const code = toFiniteNumber(forecast.hourly.weather_code?.[idx]);
        const isDay = forecast.hourly.is_day ? toFiniteNumber(forecast.hourly.is_day[idx]) : 1;
        const pop = forecast.hourly.precipitation_probability ? toPercent(forecast.hourly.precipitation_probability[idx]) : 0;
        const precip = forecast.hourly.precipitation ? (toFiniteNumber(forecast.hourly.precipitation[idx]) ?? 0) : 0;
        const info = getWeatherCodeInfo(code, isDay);

        let timeLabel = hourPart || '--:--';
        let dateBadgeText = '';
        if (isCurrent) {
          timeLabel = 'Jetzt';
          dateBadgeText = 'Heute';
        } else if (isMidnight) {
          const d = new Date(datePart + 'T12:00:00');
          if (!isNaN(d.getTime())) {
            dateBadgeText = d.toLocaleDateString('de-DE', { weekday: 'short', timeZone: 'Europe/Berlin' });
          }
        }

        const dateBadgeHtml = `<span class="forecast-hourly-date-badge${dateBadgeText ? '' : ' is-empty'}" aria-hidden="${!dateBadgeText}">${escapeHtml(dateBadgeText) || '&nbsp;'}</span>`;

        let popHtml = '';
        if (pop > 0) {
          const precipTitle = precip > 0 ? ` (${formatGermanNumber(precip, 1)} mm)` : '';
          popHtml = `<span class="forecast-hourly-pop" title="Niederschlagswahrscheinlichkeit: ${pop}%${precipTitle}"><i class="fa-solid fa-droplet"></i> ${pop}%</span>`;
        } else {
          popHtml = `<span class="forecast-hourly-pop zero" title="Kein Niederschlag erwartet">-</span>`;
        }

        hourlyItemsHtml += `
          <div class="forecast-hourly-item ${isCurrent ? 'is-current' : ''}">
            ${dateBadgeHtml}
            <span class="forecast-hourly-time">${escapeHtml(timeLabel)}</span>
            <div class="forecast-hourly-icon">
              <i class="fa-solid ${info.icon} ${info.cls}" title="${escapeHtml(info.label)}"></i>
            </div>
            <span class="forecast-hourly-temp">${temp === null ? '--' : temp}°</span>
            ${popHtml}
          </div>
        `;
      }
    }

    // 2. Build 7-Day Daily Forecast Grid
    let dailyCardsHtml = '';
    const daily = forecast.daily || {};
    const dailyTimes = daily.time || [];
    const maxTemps = daily.temperature_2m_max || [];
    const minTemps = daily.temperature_2m_min || [];
    const weekMinVals = minTemps.map(v => toFiniteNumber(v)).filter(v => v !== null);
    const weekMaxVals = maxTemps.map(v => toFiniteNumber(v)).filter(v => v !== null);
    const weekMin = weekMinVals.length ? Math.min(...weekMinVals) : 0;
    const weekMax = weekMaxVals.length ? Math.max(...weekMaxVals) : 1;
    const totalTempRange = (weekMax - weekMin) || 1;

    for (let dIdx = 0; dIdx < dailyTimes.length; dIdx++) {
      const dayStr = typeof dailyTimes[dIdx] === 'string' ? dailyTimes[dIdx] : '';
      const d = new Date(dayStr + 'T12:00:00');
      const validDate = dayStr !== '' && !isNaN(d.getTime());
      const isToday = (dIdx === 0);
      const isTomorrow = (dIdx === 1);
      const dayLabel = isToday ? 'Heute' : isTomorrow ? 'Morgen' : validDate ? d.toLocaleDateString('de-DE', { weekday: 'short', timeZone: 'Europe/Berlin' }) : '--';
      const dateFormatted = validDate ? d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', timeZone: 'Europe/Berlin' }) : '--';

      const code = daily.weather_code ? toFiniteNumber(daily.weather_code[dIdx]) : null;
      const info = getWeatherCodeInfo(code, 1);
      const maxT = toRoundedOrNull(maxTemps[dIdx]);
      const minT = toRoundedOrNull(minTemps[dIdx]);

      const pop = daily.precipitation_probability_max ? toPercent(daily.precipitation_probability_max[dIdx]) : 0;
      const precipSum = daily.precipitation_sum ? (toFiniteNumber(daily.precipitation_sum[dIdx]) ?? 0) : 0;
      const windGust = daily.wind_gusts_10m_max ? toRoundedOrNull(daily.wind_gusts_10m_max[dIdx]) : null;

      const sunriseStr = daily.sunrise && daily.sunrise[dIdx] ? toTimeHHMM(String(daily.sunrise[dIdx]).split('T')[1]) : '';
      const sunsetStr = daily.sunset && daily.sunset[dIdx] ? toTimeHHMM(String(daily.sunset[dIdx]).split('T')[1]) : '';
      const sunTooltip = (sunriseStr && sunsetStr) ? `Sonnenaufgang: ${sunriseStr} Uhr • Sonnenuntergang: ${sunsetStr} Uhr` : '';

      // Visual min-max bar range inside week spread
      const barMin = toFiniteNumber(minTemps[dIdx]) ?? weekMin;
      const barMax = toFiniteNumber(maxTemps[dIdx]) ?? weekMax;
      const barLeft = Math.max(0, ((barMin - weekMin) / totalTempRange) * 100);
      const barWidth = Math.max(10, ((barMax - barMin) / totalTempRange) * 100);

      dailyCardsHtml += `
        <div class="forecast-daily-card ${isToday ? 'is-today' : ''}" ${sunTooltip ? `title="${escapeHtml(sunTooltip)}"` : ''}>
          <div class="forecast-daily-header">
            <span class="forecast-daily-day">${escapeHtml(dayLabel)}</span>
            <span class="forecast-daily-date">${escapeHtml(dateFormatted)}</span>
          </div>
          <div class="forecast-daily-icon">
            <i class="fa-solid ${info.icon} ${info.cls}" title="${escapeHtml(info.label)}"></i>
          </div>
          <div class="forecast-daily-condition" title="${escapeHtml(info.label)}">${escapeHtml(info.label)}</div>
          <div class="forecast-daily-temp-row">
            <span class="forecast-daily-temp-max" title="Tageshöchstwert">${maxT === null ? '--' : maxT}°</span>
            <span class="forecast-daily-temp-min" title="Tiefstwert">${minT === null ? '--' : minT}°</span>
          </div>
          <div class="forecast-daily-temp-bar-bg" title="Tagesspanne: ${minT === null ? '--' : minT}°C bis ${maxT === null ? '--' : maxT}°C (Wochentrend ${Math.round(weekMin)}° bis ${Math.round(weekMax)}°C)">
            <div class="forecast-daily-temp-bar-fill" data-left="${barLeft.toFixed(1)}" data-width="${barWidth.toFixed(1)}"></div>
          </div>
          <div class="forecast-daily-metrics">
            <div class="forecast-daily-metric-item pop ${pop === 0 ? 'zero' : ''}" title="Niederschlag: ${pop}% (${formatGermanNumber(precipSum, 1)} mm)">
              <i class="fa-solid fa-droplet"></i>
              <span>${pop}%${precipSum > 0 ? ` <small>(${formatGermanNumber(precipSum, 1)} mm)</small>` : ''}</span>
            </div>
            <div class="forecast-daily-metric-item ${windGust === null ? 'zero' : ''}" title="${windGust !== null ? `Maximale Windböen: bis ${windGust} km/h` : 'Keine Winddaten'}">
              <i class="fa-solid fa-wind"></i>
              <span>${windGust !== null ? `${windGust} km/h` : '--'}</span>
            </div>
          </div>
        </div>
      `;
    }

    // 3. Assemble Full Component HTML
    const updatedStr = state.lastForecastFetchTime ? formatTimeHHMMSS(state.lastForecastFetchTime) : '--:--:--';
    const statusText = status.startsWith('live') ? 'live' : status.includes('backup') ? 'backup' : status;

    container.innerHTML = `
      <div class="forecast-block-header">
        <div class="forecast-block-title">
          <i class="fa-regular fa-clock"></i>
          <span>Nächste 24 Stunden</span>
        </div>
        <div class="forecast-scroll-controls" aria-hidden="true">
          <button id="btn-hourly-left" class="forecast-scroll-btn" type="button" title="Frühere Stunden anzeigen" aria-label="Nach links scrollen">
            <i class="fa-solid fa-chevron-left"></i>
          </button>
          <button id="btn-hourly-right" class="forecast-scroll-btn" type="button" title="Spätere Stunden anzeigen" aria-label="Nach rechts scrollen">
            <i class="fa-solid fa-chevron-right"></i>
          </button>
        </div>
      </div>

      <div class="forecast-hourly-container">
        <div id="forecast-hourly-strip" class="forecast-hourly-strip">
          ${hourlyItemsHtml}
        </div>
      </div>

      <div class="forecast-block-header forecast-block-header--spaced">
        <div class="forecast-block-title">
          <i class="fa-regular fa-calendar-days"></i>
          <span>7-Tage-Wettertrend</span>
        </div>
      </div>

      <div class="forecast-daily-grid">
        ${dailyCardsHtml}
      </div>

      <div class="forecast-meta-footer">
        <span><i class="fa-solid fa-circle-info"></i> <a href="${CONFIG.dwdIconModelUrl}" target="_blank" rel="noopener" title="Offizielle Modelldokumentation des Deutschen Wetterdienstes (DWD)">Modell: DWD ICON (Gitter 2–7 km)</a> via <a href="https://open-meteo.com/" target="_blank" rel="noopener">Open-Meteo</a></span>
        <span>• Stand: ${escapeHtml(updatedStr)} Uhr</span>
        <span class="forecast-status-tag">• Status: ${escapeHtml(statusText)}</span>
      </div>
    `;

    // Apply temp-bar positions via CSSOM (style attributes are blocked by the CSP)
    container.querySelectorAll('.forecast-daily-temp-bar-fill').forEach(fill => {
      fill.style.left = `${fill.dataset.left}%`;
      fill.style.width = `${fill.dataset.width}%`;
    });

    // 4. Attach Hourly Scroll Controls
    const strip = document.getElementById('forecast-hourly-strip');
    const btnLeft = document.getElementById('btn-hourly-left');
    const btnRight = document.getElementById('btn-hourly-right');
    if (btnLeft && strip) {
      btnLeft.addEventListener('click', () => {
        strip.scrollBy({ left: -260, behavior: 'smooth' });
      });
    }
    if (btnRight && strip) {
      btnRight.addEventListener('click', () => {
        strip.scrollBy({ left: 260, behavior: 'smooth' });
      });
    }
  }

  function escapeHtml(str) {
    if (!str) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  // --- Manual Refresh Rate Limiting & Cooldown ---
  function startManualCooldown(seconds = CONFIG.manualCooldownSec) {
    const refreshBtn = document.getElementById('btn-refresh');
    const refreshLabel = document.getElementById('btn-refresh-label');
    const countdownWrap = document.getElementById('btn-refresh-countdown');
    if (!refreshBtn) return;

    if (state.cooldownTimerId) {
      clearInterval(state.cooldownTimerId);
      state.cooldownTimerId = null;
    }

    refreshBtn.disabled = true;
    if (countdownWrap) countdownWrap.style.display = '';

    let remaining = seconds;
    const updateUi = () => {
      if (remaining > (seconds - 3)) {
        if (refreshLabel) refreshLabel.textContent = 'Aktualisiert ✓';
      } else {
        if (refreshLabel) refreshLabel.textContent = 'Aktualisieren';
      }
      refreshBtn.setAttribute('title', `Gerade aktualisiert. Neuer Abruf in ${remaining}s möglich.`);
    };

    updateUi();

    state.cooldownTimerId = setInterval(() => {
      remaining--;
      if (remaining > 0) {
        updateUi();
      } else {
        clearInterval(state.cooldownTimerId);
        state.cooldownTimerId = null;
        refreshBtn.disabled = false;
        if (refreshLabel) refreshLabel.textContent = 'Aktualisieren';
        refreshBtn.setAttribute('title', 'Messwerte jetzt neu abfragen (automatischer Abruf alle 90s)');
      }
    }, 1000);
  }

  // --- Main Refresh Cycle ---
  async function refreshAll(forceManual = false) {
    if (state.isFetching) return;

    // Rate-limiting check for manual clicks
    const now = Date.now();
    if (forceManual) {
      const elapsed = (now - state.lastManualRefreshTime) / 1000;
      if (elapsed < CONFIG.manualCooldownSec) {
        return;
      }
      state.lastManualRefreshTime = now;
    }

    state.isFetching = true;

    const refreshBtn = document.getElementById('btn-refresh');
    const refreshLabel = document.getElementById('btn-refresh-label');
    const countdownWrap = document.getElementById('btn-refresh-countdown');
    if (refreshBtn) {
      refreshBtn.classList.add('loading');
      refreshBtn.disabled = true;
      if (refreshLabel) refreshLabel.textContent = 'Aktualisiere...';
      if (countdownWrap) countdownWrap.style.display = 'none';
    }

    try {
      // Parallel fetch for weather, DWD warnings and forecast
      const [weatherRes, dwdRes, forecastRes] = await Promise.allSettled([
        fetchWeatherData(),
        fetchDwdWarnings(forceManual),
        fetchForecastData(forceManual)
      ]);

      if (weatherRes.status === 'fulfilled' && weatherRes.value) {
        state.weatherData = weatherRes.value;
        state.weatherStatus = weatherRes.value.status;
        // Update lastFetchTime to when the data was actually retrieved from upstream
        if (weatherRes.value.fetchedAt) {
          state.lastFetchTime = new Date(weatherRes.value.fetchedAt);
        }
      }

      if (dwdRes.status === 'fulfilled' && dwdRes.value) {
        state.dwdWarnings = dwdRes.value.warnings || [];
        state.dwdStatus = dwdRes.value.status || 'cached';
        state.dwdTimestamp = dwdRes.value.apiTimestamp;
      }

      if (forecastRes.status === 'fulfilled' && forecastRes.value) {
        if (forecastRes.value.data) {
          state.forecastData = forecastRes.value.data;
        }
        state.forecastStatus = forecastRes.value.status || 'cached';
        if (forecastRes.value.fetchedAt) {
          state.lastForecastFetchTime = new Date(forecastRes.value.fetchedAt);
        }
      }

      renderWeatherUI();
      renderDwdUI();
      renderForecastUI();
    } catch (e) {
      console.error('Error during weather refresh:', e);
    } finally {
      state.isFetching = false;
      state.countdownSec = (state.weatherStatus.includes('backup') || state.weatherStatus.includes('offline') || state.weatherStatus.includes('error'))
        ? CONFIG.retryIntervalSec
        : CONFIG.refreshIntervalSec;

      if (refreshBtn) {
        refreshBtn.classList.remove('loading');

        if (forceManual) {
          startManualCooldown(CONFIG.manualCooldownSec);
        } else {
          // Automatic refresh: only enable if not currently within manual cooldown
          const elapsed = (Date.now() - state.lastManualRefreshTime) / 1000;
          if (elapsed >= CONFIG.manualCooldownSec) {
            refreshBtn.disabled = false;
            if (refreshLabel) refreshLabel.textContent = 'Aktualisieren';
            if (countdownWrap) countdownWrap.style.display = '';
            refreshBtn.setAttribute('title', 'Messwerte jetzt neu abfragen (automatischer Abruf alle 90s)');
          }
        }

        const countdownEl = document.getElementById('val-countdown');
        if (countdownEl) {
          countdownEl.textContent = `${Math.max(0, state.countdownSec)}s`;
        }
      }
    }
  }

  // --- Ticker & Visibility Management ---
  function startTicker() {
    if (state.countdownTimerId) clearInterval(state.countdownTimerId);

    state.countdownTimerId = setInterval(() => {
      if (document.visibilityState === 'visible' && !state.isFetching) {
        state.countdownSec--;
        const countdownEl = document.getElementById('val-countdown');
        if (countdownEl) {
          countdownEl.textContent = `${Math.max(0, state.countdownSec)}s`;
        }
        if (state.countdownSec <= 0) {
          refreshAll();
        }
      }
    }, 1000);
  }

  // Handle visibility changes (pause countdown while tab is backgrounded)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      const elapsed = (Date.now() - state.lastManualRefreshTime) / 1000;
      if (elapsed >= CONFIG.manualCooldownSec && !state.isFetching) {
        if (state.cooldownTimerId) {
          clearInterval(state.cooldownTimerId);
          state.cooldownTimerId = null;
        }
        const refreshBtn = document.getElementById('btn-refresh');
        const refreshLabel = document.getElementById('btn-refresh-label');
        if (refreshBtn) {
          refreshBtn.disabled = false;
          if (refreshLabel) refreshLabel.textContent = 'Aktualisieren';
          refreshBtn.setAttribute('title', 'Messwerte jetzt neu abfragen (automatischer Abruf alle 90s)');
        }
      }
      // If we were away for more than the refresh interval, trigger immediate update
      refreshAll();
    }
  });

  // --- Initialization ---
  function init() {
    // Purge legacy weather cache keys from localStorage if present
    try {
      localStorage.removeItem('wk_weather_last_good');
      localStorage.removeItem('wk_dwd_last_good');
      localStorage.removeItem('wk_cache_v2');
    } catch (e) {}

    // Attach manual refresh button listener with rate limiting
    const refreshBtn = document.getElementById('btn-refresh');
    if (refreshBtn) {
      refreshBtn.addEventListener('click', (e) => {
        e.preventDefault();
        const elapsed = (Date.now() - state.lastManualRefreshTime) / 1000;
        if (elapsed < CONFIG.manualCooldownSec) {
          return;
        }
        refreshAll(true);
      });
    }

    // Listen for theme changes to adapt dynamic accent colors
    window.addEventListener('themechange', () => {
      renderWeatherUI();
      renderForecastUI();
    });
    if (window.matchMedia) {
      window.matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => {
        renderWeatherUI();
        renderForecastUI();
      });
    }

    // Initial fetch
    refreshAll();
    startTicker();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
