const CUT_MONITOR_ANALYTICS_DEFAULTS = {
  TIMEZONE: 'America/Los_Angeles',
  DAY_ROLLOVER_HOUR: 4,
  TARGET_LOSS_LB_PER_WEEK_FAST: -0.9,
  TARGET_LOSS_LB_PER_WEEK_SLOW: -0.6,
  WEIGHT_EWMA_HALF_LIFE_DAYS: 7,
  BODY_FAT_EWMA_HALF_LIFE_DAYS: 14,
  SHORT_PACE_WINDOW_DAYS: 14,
  LONG_PACE_WINDOW_DAYS: 28,
  NOISE_WINDOW_DAYS: 14,
  WEIGHT_SELECTION: 'MIN',
  BODY_FAT_SELECTION: 'PAIRED',
};

function getAnalyticsConfig_(config) {
  const merged = {};
  Object.keys(CUT_MONITOR_ANALYTICS_DEFAULTS).forEach(function(key) {
    merged[key] = CUT_MONITOR_ANALYTICS_DEFAULTS[key];
  });

  if (!config) return merged;

  Object.keys(CUT_MONITOR_ANALYTICS_DEFAULTS).forEach(function(key) {
    if (config[key] !== undefined && config[key] !== null && config[key] !== '') {
      merged[key] = config[key];
    }
  });
  return merged;
}

function normalizeWeightEntries_(payload, apiPath, config) {
  if (payload && Array.isArray(payload.dataPoints)) {
    return normalizeGoogleHealthWeightEntries_(payload, apiPath, config);
  }

  const runtimeConfig = getAnalyticsConfig_(config);
  const raw = payload.weight || payload['body-weight'] || payload.weights || [];
  const mode = payload.weight ? 'weight-log' : 'weight-time-series';

  return raw.map(function(item) {
    const date = cleanDate_(item.date || item.dateTime, runtimeConfig);
    const time = cleanTime_(item.time || item.dateTime || '00:00:00');
    const sample = applyDayRollover_(date, time, runtimeConfig);
    const weightLb = numberOrNull_(item.weight !== undefined ? item.weight : item.value);
    return {
      date: sample.date,
      time: sample.time,
      timestampKey: sample.timestampKey,
      logId: stringOrNull_(item.logId) || sample.timestampKey,
      weightLb: weightLb,
      bmi: numberOrNull_(item.bmi),
      source: item.source || item.dataSource || '',
      apiMode: mode,
      apiPath: apiPath,
      raw: item,
    };
  }).filter(function(entry) {
    return entry.date && entry.weightLb !== null;
  });
}

function normalizeFatEntries_(payload, apiPath, config) {
  if (payload && Array.isArray(payload.dataPoints)) {
    return normalizeGoogleHealthBodyFatEntries_(payload, apiPath, config);
  }

  const runtimeConfig = getAnalyticsConfig_(config);
  const raw = payload.fat || payload['body-fat'] || payload.bodyFat || [];
  const mode = payload.fat ? 'fat-log' : 'fat-time-series';

  return raw.map(function(item) {
    const date = cleanDate_(item.date || item.dateTime, runtimeConfig);
    const time = cleanTime_(item.time || item.dateTime || '00:00:00');
    const sample = applyDayRollover_(date, time, runtimeConfig);
    const bodyFatPct = numberOrNull_(item.fat !== undefined ? item.fat : item.value);
    return {
      date: sample.date,
      time: sample.time,
      timestampKey: sample.timestampKey,
      logId: stringOrNull_(item.logId) || sample.timestampKey,
      bodyFatPct: bodyFatPct,
      source: item.source || item.dataSource || '',
      apiMode: mode,
      apiPath: apiPath,
      raw: item,
    };
  }).filter(function(entry) {
    return entry.date && entry.bodyFatPct !== null;
  });
}

function normalizeGoogleHealthWeightEntries_(payload, apiPath, config) {
  const runtimeConfig = getAnalyticsConfig_(config);
  return payload.dataPoints.map(function(point) {
    const metric = point.weight || {};
    const sample = normalizeGoogleHealthSampleTime_(metric.sampleTime, runtimeConfig);
    const logId = stringOrNull_(point.dataPointName || point.name) || sample.timestampKey;
    return {
      date: sample.date,
      time: sample.time,
      timestampKey: sample.timestampKey,
      logId: logId,
      weightLb: gramsToPounds_(metric.weightGrams),
      bmi: null,
      source: normalizeGoogleHealthSource_(point.dataSource),
      apiMode: payload.reconciled ? 'google-health-reconcile' : 'google-health-list',
      apiPath: apiPath,
      raw: point,
    };
  }).filter(function(entry) {
    return entry.date && entry.weightLb !== null;
  });
}

function normalizeGoogleHealthBodyFatEntries_(payload, apiPath, config) {
  const runtimeConfig = getAnalyticsConfig_(config);
  return payload.dataPoints.map(function(point) {
    const metric = point.bodyFat || {};
    const sample = normalizeGoogleHealthSampleTime_(metric.sampleTime, runtimeConfig);
    const logId = stringOrNull_(point.dataPointName || point.name) || sample.timestampKey;
    return {
      date: sample.date,
      time: sample.time,
      timestampKey: sample.timestampKey,
      logId: logId,
      bodyFatPct: numberOrNull_(metric.percentage),
      source: normalizeGoogleHealthSource_(point.dataSource),
      apiMode: payload.reconciled ? 'google-health-reconcile' : 'google-health-list',
      apiPath: apiPath,
      raw: point,
    };
  }).filter(function(entry) {
    return entry.date && entry.bodyFatPct !== null;
  });
}

function dedupeEntries_(entries, kind) {
  const map = {};
  entries.forEach(function(entry) {
    const valuePart = kind === 'weight' ? entry.weightLb : entry.bodyFatPct;
    const key = [entry.timestampKey, entry.logId, valuePart].join('|');
    map[key] = entry;
  });
  return Object.keys(map).sort().map(function(key) { return map[key]; });
}

function buildDailyRows_(weightEntries, fatEntries, config) {
  const runtimeConfig = getAnalyticsConfig_(config);
  const weightByDate = groupBy_(weightEntries, function(entry) { return entry.date; });
  const fatByDate = groupBy_(fatEntries, function(entry) { return entry.date; });
  const dates = Object.keys(weightByDate).sort();

  const rows = dates.map(function(date) {
    const weights = weightByDate[date] || [];
    const fats = fatByDate[date] || [];
    const selectedWeight = pickWeightEntry_(weights, runtimeConfig);
    const selectedFat = pickBodyFatEntry_(selectedWeight, fats, runtimeConfig);

    return {
      date: date,
      dateOrdinal: dateToOrdinal_(date),
      weightLb: selectedWeight ? selectedWeight.weightLb : null,
      bodyFatPct: selectedFat ? selectedFat.bodyFatPct : null,
      bmi: selectedWeight ? selectedWeight.bmi : null,
      weighinsThatDay: weights.length,
      selectedWeightTime: selectedWeight ? selectedWeight.time : '',
      pairedBodyFatTime: selectedFat ? selectedFat.time : '',
      weightSource: selectedWeight ? selectedWeight.source : '',
      bodyFatSource: selectedFat ? selectedFat.source : '',
      weightTrendLb: null,
      bodyFatTrendPct: null,
      weightAvg7dLb: null,
      weightAvg14dLb: null,
      bodyFatAvg14dPct: null,
      weeklyLow7dLb: null,
      pace14dLbPerWeek: null,
      pace28dLbPerWeek: null,
      bodyFatPace28dPctPointsPerWeek: null,
      noise14dLb: null,
      signalQuality: '',
      paceVerdict: '',
      newWeeklyLow: false,
    };
  });

  applyEwma_(rows, 'weightLb', 'weightTrendLb', runtimeConfig.WEIGHT_EWMA_HALF_LIFE_DAYS);
  applyEwma_(rows, 'bodyFatPct', 'bodyFatTrendPct', runtimeConfig.BODY_FAT_EWMA_HALF_LIFE_DAYS);

  rows.forEach(function(row, i) {
    const weightWindow14 = lastNonNullWindow_(rows, i, 'weightLb', runtimeConfig.NOISE_WINDOW_DAYS);
    const fatWindow14 = lastNonNullWindow_(rows, i, 'bodyFatPct', 14);
    const trendWindow14 = lastNonNullWindow_(rows, i, 'weightTrendLb', runtimeConfig.SHORT_PACE_WINDOW_DAYS);
    const trendWindow28 = lastNonNullWindow_(rows, i, 'weightTrendLb', runtimeConfig.LONG_PACE_WINDOW_DAYS);
    const bfTrendWindow28 = lastNonNullWindow_(rows, i, 'bodyFatTrendPct', runtimeConfig.LONG_PACE_WINDOW_DAYS);

    row.weightAvg7dLb = averageField_(lastNonNullWindow_(rows, i, 'weightLb', 7), 'weightLb');
    row.weightAvg14dLb = averageField_(weightWindow14, 'weightLb');
    row.bodyFatAvg14dPct = averageField_(fatWindow14, 'bodyFatPct');
    row.weeklyLow7dLb = minField_(lastNonNullWindow_(rows, i, 'weightLb', 7), 'weightLb');
    row.pace14dLbPerWeek = regressionSlopePerWeek_(trendWindow14, 'weightTrendLb');
    row.pace28dLbPerWeek = regressionSlopePerWeek_(trendWindow28, 'weightTrendLb');
    row.bodyFatPace28dPctPointsPerWeek = regressionSlopePerWeek_(bfTrendWindow28, 'bodyFatTrendPct');
    row.noise14dLb = residualStdDev_(weightWindow14, 'weightLb', 'weightTrendLb');
    row.signalQuality = classifyNoise_(row.noise14dLb);
    row.paceVerdict = classifyPace_(row.pace14dLbPerWeek, row.pace28dLbPerWeek, runtimeConfig);
    row.newWeeklyLow = isNewWeeklyLow_(rows, i);
  });

  return rows;
}

function pickWeightEntry_(entries, config) {
  const runtimeConfig = getAnalyticsConfig_(config);
  if (!entries || !entries.length) return null;

  const sorted = entries.slice().sort(function(a, b) {
    return a.timestampKey.localeCompare(b.timestampKey);
  });

  switch ((runtimeConfig.WEIGHT_SELECTION || 'MIN').toUpperCase()) {
    case 'FIRST':
      return sorted[0];
    case 'LAST':
      return sorted[sorted.length - 1];
    case 'MEAN':
      return {
        date: sorted[0].date,
        time: '',
        timestampKey: sorted[0].date + 'T00:00:00',
        logId: 'MEAN-' + sorted[0].date,
        weightLb: averageField_(sorted, 'weightLb'),
        bmi: averageField_(sorted.filter(function(x) { return x.bmi !== null; }), 'bmi'),
        source: 'MEAN',
      };
    case 'MIN':
    default:
      return sorted.reduce(function(best, entry) {
        if (!best) return entry;
        if (entry.weightLb < best.weightLb) return entry;
        if (entry.weightLb === best.weightLb && entry.timestampKey < best.timestampKey) return entry;
        return best;
      }, null);
  }
}

function pickBodyFatEntry_(selectedWeight, fatEntries, config) {
  const runtimeConfig = getAnalyticsConfig_(config);
  if (!fatEntries || !fatEntries.length) return null;

  const strategy = (runtimeConfig.BODY_FAT_SELECTION || 'PAIRED').toUpperCase();
  const sorted = fatEntries.slice().sort(function(a, b) {
    return a.timestampKey.localeCompare(b.timestampKey);
  });

  if (strategy === 'MEAN') {
    return {
      date: sorted[0].date,
      time: '',
      timestampKey: sorted[0].date + 'T00:00:00',
      logId: 'MEAN-' + sorted[0].date,
      bodyFatPct: averageField_(sorted, 'bodyFatPct'),
      source: 'MEAN',
    };
  }

  if (strategy === 'MIN') {
    return sorted.reduce(function(best, entry) {
      if (!best) return entry;
      if (entry.bodyFatPct < best.bodyFatPct) return entry;
      if (entry.bodyFatPct === best.bodyFatPct && entry.timestampKey < best.timestampKey) return entry;
      return best;
    }, null);
  }

  if (!selectedWeight) {
    return sorted[0];
  }

  const exact = sorted.find(function(entry) {
    return entry.timestampKey === selectedWeight.timestampKey || entry.logId === selectedWeight.logId;
  });
  if (exact) return exact;

  if (!selectedWeight.time) return sorted[0];

  const targetSeconds = timeToSeconds_(selectedWeight.time);
  return sorted.reduce(function(best, entry) {
    if (!best) return entry;
    const entryDelta = Math.abs(timeToSeconds_(entry.time || '00:00:00') - targetSeconds);
    const bestDelta = Math.abs(timeToSeconds_(best.time || '00:00:00') - targetSeconds);
    return entryDelta < bestDelta ? entry : best;
  }, null);
}

function applyEwma_(rows, sourceField, targetField, halfLifeDays) {
  if (!rows.length) return;
  const alpha = 1 - Math.exp(Math.log(0.5) / halfLifeDays);
  let trend = null;

  rows.forEach(function(row) {
    const value = row[sourceField];
    if (value === null || value === '' || value === undefined) {
      row[targetField] = trend;
      return;
    }
    if (trend === null) trend = value;
    else trend = alpha * value + (1 - alpha) * trend;
    row[targetField] = trend;
  });
}

function lastNonNullWindow_(rows, endIndex, field, maxCount) {
  const out = [];
  for (let i = endIndex; i >= 0 && out.length < maxCount; i--) {
    const value = rows[i][field];
    if (value !== null && value !== '' && value !== undefined) {
      out.unshift(rows[i]);
    }
  }
  return out;
}

function regressionSlopePerWeek_(rows, field) {
  if (!rows || rows.length < 2) return null;

  const xs = rows.map(function(row) { return row.dateOrdinal; });
  const ys = rows.map(function(row) { return row[field]; });
  const meanX = averageArray_(xs);
  const meanY = averageArray_(ys);

  let numerator = 0;
  let denominator = 0;
  for (let i = 0; i < xs.length; i++) {
    const dx = xs[i] - meanX;
    numerator += dx * (ys[i] - meanY);
    denominator += dx * dx;
  }
  if (!denominator) return null;
  return (numerator / denominator) * 7;
}

function residualStdDev_(rows, rawField, trendField) {
  if (!rows || rows.length < 2) return null;
  const residuals = rows
    .map(function(row) { return row[rawField] - row[trendField]; })
    .filter(function(x) { return x !== null && !isNaN(x); });
  if (residuals.length < 2) return null;
  const mean = averageArray_(residuals);
  const variance = averageArray_(residuals.map(function(x) {
    const d = x - mean;
    return d * d;
  }));
  return Math.sqrt(variance);
}

function classifyNoise_(noise) {
  if (noise === null) return 'unknown';
  if (noise < 1.0) return 'high';
  if (noise < 1.75) return 'medium';
  return 'low';
}

function classifyPace_(pace14, pace28, config) {
  const runtimeConfig = getAnalyticsConfig_(config);
  const fast = runtimeConfig.TARGET_LOSS_LB_PER_WEEK_FAST;
  const slow = runtimeConfig.TARGET_LOSS_LB_PER_WEEK_SLOW;
  if (pace14 === null && pace28 === null) return 'UNKNOWN';

  const slow14 = pace14 !== null && pace14 > slow;
  const slow28 = pace28 !== null && pace28 > slow;
  const fast14 = pace14 !== null && pace14 < fast;
  const fast28 = pace28 !== null && pace28 < fast;

  if (slow14 && slow28) return 'TOO SLOW';
  if (fast14 && fast28) return 'TOO FAST';

  const onTarget14 = pace14 !== null && pace14 >= fast && pace14 <= slow;
  const onTarget28 = pace28 !== null && pace28 >= fast && pace28 <= slow;
  if (onTarget14 && onTarget28) return 'ON TARGET';
  if (onTarget14 || onTarget28) return 'MOSTLY ON TARGET';
  return 'MIXED';
}

function verdictDescription_(verdict) {
  switch (verdict) {
    case 'TOO SLOW':
      return 'Too slow - the short and long windows both say the cut is drifting above your target pace band.';
    case 'TOO FAST':
      return 'Too fast - both windows are more negative than your target pace band.';
    case 'ON TARGET':
      return 'On target - both the 14d and 28d pace sit inside your target band.';
    case 'MOSTLY ON TARGET':
      return 'Mostly on target - one window is inside the band and the other is close.';
    case 'MIXED':
      return 'Mixed - the short and long windows disagree enough that you should avoid overreacting.';
    default:
      return 'Not enough data yet.';
  }
}

function isNewWeeklyLow_(rows, index) {
  const current = rows[index].weightLb;
  if (current === null) return false;
  const recent = lastNonNullWindow_(rows, index, 'weightLb', 7);
  const min = minField_(recent, 'weightLb');
  return min !== null && current === min;
}

function averageField_(rows, field) {
  if (!rows || !rows.length) return null;
  const values = rows
    .map(function(row) { return row[field]; })
    .filter(function(v) { return v !== null && v !== '' && v !== undefined && !isNaN(v); });
  return values.length ? averageArray_(values) : null;
}

function minField_(rows, field) {
  if (!rows || !rows.length) return null;
  const values = rows
    .map(function(row) { return row[field]; })
    .filter(function(v) { return v !== null && v !== '' && v !== undefined && !isNaN(v); });
  return values.length ? Math.min.apply(null, values) : null;
}

function averageArray_(values) {
  if (!values.length) return null;
  return values.reduce(function(sum, value) { return sum + value; }, 0) / values.length;
}

function groupBy_(items, keyFn) {
  return items.reduce(function(map, item) {
    const key = keyFn(item);
    if (!map[key]) map[key] = [];
    map[key].push(item);
    return map;
  }, {});
}

function cleanDate_(value, config) {
  const runtimeConfig = getAnalyticsConfig_(config);
  if (!value) return '';
  if (value instanceof Date) {
    if (typeof Utilities !== 'undefined' && Utilities.formatDate) {
      return Utilities.formatDate(value, runtimeConfig.TIMEZONE, 'yyyy-MM-dd');
    }
    return formatDateInTimeZoneFallback_(value, runtimeConfig.TIMEZONE);
  }
  return String(value).slice(0, 10);
}

function cleanTime_(value) {
  if (!value) return '00:00:00';
  const s = String(value);
  const match = s.match(/(\d{2}:\d{2}:\d{2})/);
  if (match) return match[1];
  const shortMatch = s.match(/(\d{2}:\d{2})/);
  if (shortMatch) return shortMatch[1] + ':00';
  return '00:00:00';
}

function normalizeGoogleHealthSampleTime_(sampleTime, config) {
  if (!sampleTime) {
    return {
      date: '',
      time: '00:00:00',
      timestampKey: makeTimestampKey_('', '00:00:00'),
    };
  }

  if (sampleTime.civilTime) {
    const date = formatCivilDate_(sampleTime.civilTime.date);
    const time = formatCivilTime_(sampleTime.civilTime.time);
    return applyDayRollover_(date, time, config);
  }

  const date = cleanDate_(sampleTime.physicalTime || '', config);
  const time = cleanTime_(sampleTime.physicalTime || '');
  return applyDayRollover_(date, time, config);
}

function formatCivilDate_(date) {
  if (!date) return '';
  return [
    String(date.year || 0).padStart(4, '0'),
    String(date.month || 0).padStart(2, '0'),
    String(date.day || 0).padStart(2, '0'),
  ].join('-');
}

function formatCivilTime_(time) {
  if (!time) return '00:00:00';
  return [
    String(time.hours || 0).padStart(2, '0'),
    String(time.minutes || 0).padStart(2, '0'),
    String(time.seconds || 0).padStart(2, '0'),
  ].join(':');
}

function normalizeGoogleHealthSource_(dataSource) {
  if (!dataSource) return 'google-health';
  if (dataSource.application && dataSource.application.displayName) {
    return dataSource.application.displayName;
  }
  if (dataSource.device && dataSource.device.displayName) {
    return dataSource.device.displayName;
  }
  return dataSource.name || 'google-health';
}

function gramsToPounds_(value) {
  const grams = numberOrNull_(value);
  if (grams === null) return null;
  return grams / 453.59237;
}

function makeTimestampKey_(date, time) {
  return date + 'T' + (time || '00:00:00');
}

function applyDayRollover_(date, time, config) {
  const runtimeConfig = getAnalyticsConfig_(config);
  if (!date) {
    return {
      date: '',
      time: time || '00:00:00',
      timestampKey: makeTimestampKey_('', time || '00:00:00'),
    };
  }

  const normalizedTime = time || '00:00:00';
  const rolloverHour = numberOrNull_(runtimeConfig.DAY_ROLLOVER_HOUR);
  const shouldShift = rolloverHour !== null &&
    rolloverHour > 0 &&
    rolloverHour < 24 &&
    timeToSeconds_(normalizedTime) < rolloverHour * 3600;
  const adjustedDate = shouldShift ? shiftIsoDateByDays_(date, -1) : date;

  return {
    date: adjustedDate,
    time: normalizedTime,
    timestampKey: makeTimestampKey_(adjustedDate, normalizedTime),
  };
}

function shiftIsoDateByDays_(dateString, days) {
  const date = new Date(dateString + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function dateToOrdinal_(dateString) {
  return Math.floor(new Date(dateString + 'T00:00:00Z').getTime() / 86400000);
}

function timeToSeconds_(timeString) {
  const parts = (timeString || '00:00:00').split(':').map(function(x) { return parseInt(x, 10) || 0; });
  return parts[0] * 3600 + parts[1] * 60 + (parts[2] || 0);
}

function numberOrNull_(value) {
  if (value === null || value === '' || value === undefined) return null;
  const n = Number(value);
  return isFinite(n) ? n : null;
}

function stringOrNull_(value) {
  if (value === null || value === '' || value === undefined) return null;
  return String(value);
}

function fmt_(value, decimals) {
  if (value === null || value === undefined || isNaN(value)) return '-';
  return Number(value).toFixed(decimals);
}

function fmtSigned_(value, decimals) {
  if (value === null || value === undefined || isNaN(value)) return '-';
  const prefix = value > 0 ? '+' : '';
  return prefix + Number(value).toFixed(decimals);
}

function formatDateInTimeZoneFallback_(value, timeZone) {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: timeZone || 'UTC',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const parts = formatter.formatToParts(value);
  const map = {};
  parts.forEach(function(part) {
    map[part.type] = part.value;
  });
  return [map.year, map.month, map.day].join('-');
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    CUT_MONITOR_ANALYTICS_DEFAULTS: CUT_MONITOR_ANALYTICS_DEFAULTS,
    normalizeWeightEntries_: normalizeWeightEntries_,
    normalizeFatEntries_: normalizeFatEntries_,
    dedupeEntries_: dedupeEntries_,
    buildDailyRows_: buildDailyRows_,
    pickWeightEntry_: pickWeightEntry_,
    pickBodyFatEntry_: pickBodyFatEntry_,
    applyEwma_: applyEwma_,
    lastNonNullWindow_: lastNonNullWindow_,
    regressionSlopePerWeek_: regressionSlopePerWeek_,
    residualStdDev_: residualStdDev_,
    classifyNoise_: classifyNoise_,
    classifyPace_: classifyPace_,
    verdictDescription_: verdictDescription_,
    isNewWeeklyLow_: isNewWeeklyLow_,
    averageField_: averageField_,
    minField_: minField_,
    averageArray_: averageArray_,
    groupBy_: groupBy_,
    cleanDate_: cleanDate_,
    cleanTime_: cleanTime_,
    makeTimestampKey_: makeTimestampKey_,
    dateToOrdinal_: dateToOrdinal_,
    timeToSeconds_: timeToSeconds_,
    numberOrNull_: numberOrNull_,
    stringOrNull_: stringOrNull_,
    fmt_: fmt_,
    fmtSigned_: fmtSigned_,
    getAnalyticsConfig_: getAnalyticsConfig_,
    gramsToPounds_: gramsToPounds_,
  };
}
