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
    apiUrl: 'https://api.opensensemap.org/boxes/62f77dc305b75c001bb659fc/sensors',
    apiUrlFallback: 'https://api.opensensemap.org/boxes/62f77dc305b75c001bb659fc',
    dwdGemeindeUrl: "https://maps.dwd.de/geoserver/dwd/wfs?service=WFS&version=2.0.0&request=GetFeature&typeName=dwd:Warnungen_Gemeinden&outputFormat=application/json&CQL_FILTER=WARNCELLID%3D806435014",
    dwdKreisUrl: "https://maps.dwd.de/geoserver/dwd/wfs?service=WFS&version=2.0.0&request=GetFeature&typeName=dwd:Warnungen_Landkreise&outputFormat=application/json&CQL_FILTER=GC_WARNCELLID%3D'106435000'",
    dwdWarnkarteUrl: 'https://www.dwd.de/DE/wetter/warnungen_gemeinden/warnWetter_node.html?ort=Hanau',
    refreshIntervalSec: 90,
    retryIntervalSec: 10,
    dwdMinIntervalSec: 90,
    fetchTimeoutMs: 6000
  };

  // State
  let state = {
    weatherStatus: 'initial',
    dwdStatus: 'initial',
    lastFetchTime: null,
    lastDwdFetchTime: null,
    weatherData: null,
    dwdWarnings: [],
    dwdTimestamp: null,
    countdownSec: CONFIG.refreshIntervalSec,
    timerId: null,
    countdownTimerId: null,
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

  function getAirQualityCategory(pm25, pm10) {
    const hasP25 = isValidNum(pm25);
    const hasP10 = isValidNum(pm10);

    // If neither sensor has reported a valid numeric value
    if (!hasP25 && !hasP10) {
      return { text: 'Keine Daten', cls: 'status-neutral' };
    }

    // WHO Guidelines 2021 & European AQI thresholds
    // Using worst-case classification among available PM sensors:
    const p25 = hasP25 ? pm25 : null;
    const p10 = hasP10 ? pm10 : null;

    if ((p25 !== null && p25 > 25) || (p10 !== null && p10 > 50)) {
      return { text: 'Erhöht', cls: 'status-warning' };
    }
    if ((p25 !== null && p25 > 15) || (p10 !== null && p10 > 45)) {
      return { text: 'Mäßig (EU-Grenzbereich)', cls: 'status-moderate' };
    }
    if ((p25 !== null && p25 > 10) || (p10 !== null && p10 > 20)) {
      return { text: 'Gut (WHO-Richtwert)', cls: 'status-good' };
    }
    return { text: 'Sehr gut (WHO-Ideal)', cls: 'status-good' };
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

    // 1. Try Live API
    try {
      const resp = await fetchWithTimeout(CONFIG.apiUrl);
      if (resp.ok) {
        const json = await resp.json();
        rawSensors = json.sensors || json;
      }
    } catch (err) {
      // Retry once after 400ms
      try {
        await new Promise(r => setTimeout(r, 400));
        const respRetry = await fetchWithTimeout(CONFIG.apiUrl);
        if (respRetry.ok) {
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
          status: isRetry ? 'live (after retry)' : 'live'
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

    try {
      const [gemeindeRes, kreisRes] = await Promise.allSettled([
        fetchWithTimeout(CONFIG.dwdGemeindeUrl).then(r => r.ok ? r.json() : null),
        fetchWithTimeout(CONFIG.dwdKreisUrl).then(r => r.ok ? r.json() : null)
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
        status: warnings.length === 0 ? 'live (no warnings)' : 'live'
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
    const dedup = [];
    const seen = new Set();
    for (const w of list) {
      const key = `${w.id}_${w.event}_${w.start}_${w.end}_${w.level}`;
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

    // 2. Air Quality Badge
    const aqiBadge = document.getElementById('aqi-badge');
    if (aqiBadge) {
      const aqi = getAirQualityCategory(data?.pm25?.value, data?.pm10?.value);
      aqiBadge.textContent = aqi.text;
      aqiBadge.className = `metric-badge ${aqi.cls}`;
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
        outageBanner.style.display = 'flex';
        const msg = outageBanner.querySelector('.notice-text');
        if (msg) {
          msg.textContent = 'Die OpenSenseMap-Schnittstelle ist derzeit nicht erreichbar. Sobald die Verbindung wiederhergestellt ist, werden die aktuellen Messwerte automatisch geladen.';
        }
      } else if (weatherStatus.includes('backup')) {
        outageBanner.style.display = 'flex';
        const msg = outageBanner.querySelector('.notice-text');
        if (msg) {
          msg.textContent = 'Die OpenSenseMap-Schnittstelle antwortet vorübergehend nicht. Angezeigt werden die zuletzt im Arbeitsspeicher gehaltenen Messwerte.';
        }
      } else {
        outageBanner.style.display = 'none';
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
  }

  function getStatusClass(status) {
    if (!status || status === 'initial') return 'status-neutral';
    if (status.startsWith('live')) return 'status-live';
    if (status.includes('backup') || status.includes('cached')) return 'status-backup';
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
        <span>• <a href="${CONFIG.dwdWarnkarteUrl}" target="_blank" rel="noopener" class="dwd-link">DWD-Warnkarte Hanau <i class="fa-solid fa-arrow-up-right-from-square"></i></a></span>
        <span class="dwd-status-tag">• Status: ${escapeHtml(status)}</span>
      </div>
    `;

    container.innerHTML = html;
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

  // --- Main Refresh Cycle ---
  async function refreshAll(forceManual = false) {
    if (state.isFetching) return;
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
      // Parallel fetch for weather and DWD warnings (DWD respects dwdMinInterval unless forceManual)
      const [weatherRes, dwdRes] = await Promise.allSettled([
        fetchWeatherData(),
        fetchDwdWarnings(forceManual)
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

      renderWeatherUI();
      renderDwdUI();
    } catch (e) {
      console.error('Error during weather refresh:', e);
    } finally {
      state.isFetching = false;
      state.countdownSec = (state.weatherStatus.includes('backup') || state.weatherStatus.includes('offline') || state.weatherStatus.includes('error'))
        ? CONFIG.retryIntervalSec
        : CONFIG.refreshIntervalSec;

      if (refreshBtn) {
        refreshBtn.classList.remove('loading');
        refreshBtn.disabled = false;
        if (refreshLabel) refreshLabel.textContent = 'Aktualisieren';
        if (countdownWrap) countdownWrap.style.display = '';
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
    } catch (e) {}

    // Attach manual refresh button listener
    const refreshBtn = document.getElementById('btn-refresh');
    if (refreshBtn) {
      refreshBtn.addEventListener('click', (e) => {
        e.preventDefault();
        refreshAll(true);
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
