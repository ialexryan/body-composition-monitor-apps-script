const GOOGLE_HEALTH = {
  API_BASE_URL: 'https://health.googleapis.com/v4',
  TOKEN_URL: 'https://oauth2.googleapis.com/token',
  READONLY_SCOPE: 'https://www.googleapis.com/auth/googlehealth.health_metrics_and_measurements.readonly',
  ALL_SOURCES_FAMILY: 'users/me/dataSourceFamilies/all-sources',
  ACCESS_TOKEN_CACHE_KEY: 'google_health_access_token',
};

const CONFIG_DEFAULTS = {
  GOOGLE_HEALTH_CLIENT_ID: '',
  GOOGLE_HEALTH_CLIENT_SECRET: '',
  GOOGLE_HEALTH_REFRESH_TOKEN: '',
  EMAIL_TO: '',
  SPREADSHEET_ID: '',

  TIMEZONE: 'America/Los_Angeles',
  DAY_ROLLOVER_HOUR: 4,
  SYNC_HOUR: 14,
  SYNC_MINUTE: 0,
  DIGEST_HOUR: 8,
  DIGEST_MINUTE: 0,

  TARGET_LOSS_LB_PER_WEEK_FAST: -0.9,
  TARGET_LOSS_LB_PER_WEEK_SLOW: -0.6,

  WEIGHT_EWMA_HALF_LIFE_DAYS: 7,
  BODY_FAT_EWMA_HALF_LIFE_DAYS: 14,
  SHORT_PACE_WINDOW_DAYS: 14,
  LONG_PACE_WINDOW_DAYS: 28,
  NOISE_WINDOW_DAYS: 14,

  WEIGHT_SELECTION: 'MIN', // MIN | FIRST | LAST | MEAN
  BODY_FAT_SELECTION: 'PAIRED', // PAIRED | MEAN | MIN

  FETCH_PERIOD: 'max', // max | 1y | 6m | 3m | 1m
  HEALTH_DATA_SOURCE_FAMILY: GOOGLE_HEALTH.ALL_SOURCES_FAMILY,

  ENABLE_EMAIL: true,
};

const CONFIG_PROPERTY_KEYS = {
  GOOGLE_HEALTH_CLIENT_ID: 'GOOGLE_HEALTH_CLIENT_ID',
  GOOGLE_HEALTH_CLIENT_SECRET: 'GOOGLE_HEALTH_CLIENT_SECRET',
  GOOGLE_HEALTH_REFRESH_TOKEN: 'GOOGLE_HEALTH_REFRESH_TOKEN',
  EMAIL_TO: 'EMAIL_TO',
  SPREADSHEET_ID: 'SPREADSHEET_ID',
  ENABLE_EMAIL: 'ENABLE_EMAIL',
};

const USER_STATE_KEYS = {
  GOOGLE_HEALTH_AUTHORIZED_AT: 'GOOGLE_HEALTH_AUTHORIZED_AT',
};

const RUNTIME_STATUS_PROPERTY_KEYS = {
  AUTH_STATUS: 'RUNTIME_AUTH_STATUS',
  AUTH_AT: 'RUNTIME_AUTH_AT',
  AUTH_ERROR: 'RUNTIME_AUTH_ERROR',
  AUTH_DETAILS: 'RUNTIME_AUTH_DETAILS',
  SYNC_STATUS: 'RUNTIME_SYNC_STATUS',
  SYNC_AT: 'RUNTIME_SYNC_AT',
  SYNC_ERROR: 'RUNTIME_SYNC_ERROR',
  SYNC_DETAILS: 'RUNTIME_SYNC_DETAILS',
  DIGEST_STATUS: 'RUNTIME_DIGEST_STATUS',
  DIGEST_AT: 'RUNTIME_DIGEST_AT',
  DIGEST_ERROR: 'RUNTIME_DIGEST_ERROR',
  DIGEST_DETAILS: 'RUNTIME_DIGEST_DETAILS',
};

const CONFIG_INPUT_TO_PROPERTY_MAP = {
  googleHealthClientId: CONFIG_PROPERTY_KEYS.GOOGLE_HEALTH_CLIENT_ID,
  googleHealthClientSecret: CONFIG_PROPERTY_KEYS.GOOGLE_HEALTH_CLIENT_SECRET,
  googleHealthRefreshToken: CONFIG_PROPERTY_KEYS.GOOGLE_HEALTH_REFRESH_TOKEN,
  emailTo: CONFIG_PROPERTY_KEYS.EMAIL_TO,
  spreadsheetId: CONFIG_PROPERTY_KEYS.SPREADSHEET_ID,
  enableEmail: CONFIG_PROPERTY_KEYS.ENABLE_EMAIL,
};

const SHEETS = {
  RAW_WEIGHT: 'raw_weight_logs',
  RAW_FAT: 'raw_body_fat_logs',
  DAILY: 'daily_metrics',
  DIGEST_LOG: 'digest_log',
  CONFIG_NOTES: 'setup_notes',
};

function onOpen() {
  const ui = getUiOrNull_();
  if (!ui) return;

  ui.createMenu('Body Monitor')
    .addItem('1) Setup project + triggers', 'setupProject')
    .addItem('2) Validate Google Health access', 'authorizeGoogleHealthAccess')
    .addSeparator()
    .addItem('Sync body composition data now', 'syncHealthDataNow')
    .addItem('Send digest now', 'sendDigestNow')
    .addSeparator()
    .addItem('Check Google Health access', 'getGoogleHealthAccessStatus')
    .addToUi();
}

function configureProject(settings) {
  if (settings === undefined || settings === null || settings === '') {
    return getConfigurationStatus();
  }

  let parsedSettings = settings;
  if (typeof settings === 'string') {
    parsedSettings = JSON.parse(settings);
  }

  if (!parsedSettings || typeof parsedSettings !== 'object' || Array.isArray(parsedSettings)) {
    throw new Error('configureProject expects an object like { googleHealthClientId, googleHealthClientSecret, googleHealthRefreshToken, emailTo, spreadsheetId, enableEmail }.');
  }

  const scriptProperties = PropertiesService.getScriptProperties();

  Object.keys(CONFIG_INPUT_TO_PROPERTY_MAP).forEach(function(inputKey) {
    if (!Object.prototype.hasOwnProperty.call(parsedSettings, inputKey)) return;
    persistScriptProperty_(CONFIG_INPUT_TO_PROPERTY_MAP[inputKey], parsedSettings[inputKey], scriptProperties);
  });

  safeRefreshSetupNotes_();
  return getConfigurationStatus();
}

function setTrackingSpreadsheet(spreadsheetId) {
  let nextSpreadsheetId = spreadsheetId;
  if (!nextSpreadsheetId) {
    const activeSpreadsheet = tryGetActiveSpreadsheet_();
    if (!activeSpreadsheet) {
      throw new Error('Provide a spreadsheet ID or run this from an open spreadsheet.');
    }
    nextSpreadsheetId = activeSpreadsheet.getId();
  }

  persistScriptProperty_(CONFIG_PROPERTY_KEYS.SPREADSHEET_ID, nextSpreadsheetId);
  safeRefreshSetupNotes_();
  return getConfigurationStatus();
}

function createTrackingSpreadsheet(name) {
  const spreadsheet = SpreadsheetApp.create(name || 'Body Composition Monitor');
  persistScriptProperty_(CONFIG_PROPERTY_KEYS.SPREADSHEET_ID, spreadsheet.getId());
  const setup = setupProjectCore_();

  return {
    spreadsheetId: spreadsheet.getId(),
    spreadsheetUrl: spreadsheet.getUrl(),
    setup: setup,
  };
}

function getConfigurationStatus() {
  return buildConfigurationStatus_();
}

function pingExecutionApi() {
  return {
    ok: true,
    timestamp: new Date().toISOString(),
    scriptId: ScriptApp.getScriptId(),
  };
}

function diagnoseExecutionEnvironment() {
  return {
    ping: inspectExecutionStep_(function() {
      return {
        scriptId: ScriptApp.getScriptId(),
        timestamp: new Date().toISOString(),
      };
    }),
    session: inspectExecutionStep_(function() {
      return {
        effectiveUser: safeGetUserEmail_(Session.getEffectiveUser()),
        activeUser: safeGetUserEmail_(Session.getActiveUser()),
      };
    }),
    scriptProperties: inspectExecutionStep_(function() {
      const properties = PropertiesService.getScriptProperties().getProperties();
      return {
        propertyKeys: Object.keys(properties).sort(),
        propertyCount: Object.keys(properties).length,
      };
    }),
    userProperties: inspectExecutionStep_(function() {
      const properties = PropertiesService.getUserProperties().getProperties();
      return {
        propertyKeys: Object.keys(properties).sort(),
        propertyCount: Object.keys(properties).length,
      };
    }),
    scriptCache: inspectExecutionStep_(function() {
      const cache = CacheService.getScriptCache();
      cache.put('cut_monitor_diagnostic', 'ok', 30);
      return {
        cachedValue: cache.get('cut_monitor_diagnostic'),
      };
    }),
    userCache: inspectExecutionStep_(function() {
      const cache = CacheService.getUserCache();
      cache.put('cut_monitor_user_diagnostic', 'ok', 30);
      return {
        cachedValue: cache.get('cut_monitor_user_diagnostic'),
      };
    }),
    configuredSpreadsheetId: inspectExecutionStep_(function() {
      const properties = PropertiesService.getScriptProperties();
      return {
        spreadsheetId: properties.getProperty(CONFIG_PROPERTY_KEYS.SPREADSHEET_ID) || '',
      };
    }),
    configuredSpreadsheetOpen: inspectExecutionStep_(function() {
      const spreadsheetId = PropertiesService.getScriptProperties().getProperty(CONFIG_PROPERTY_KEYS.SPREADSHEET_ID) || '';
      if (!spreadsheetId) {
        return {
          skipped: true,
          reason: 'SPREADSHEET_ID is not set.',
        };
      }

      const spreadsheet = SpreadsheetApp.openById(spreadsheetId);
      return {
        spreadsheetId: spreadsheet.getId(),
        spreadsheetUrl: spreadsheet.getUrl(),
      };
    }),
  };
}

function setupProject() {
  const result = setupProjectCore_();
  const nextMessage = result.readyForSync
    ? 'Next: run a sync.'
    : 'Next: store Google Health OAuth credentials with configureProject().';
  alertOrLog_('Setup complete', nextMessage);
  return result;
}

function authorizeGoogleHealthAccess() {
  return runGoogleHealthAuthCheck_(true);
}

function getGoogleHealthAccessStatus() {
  return runGoogleHealthAuthCheck_(false);
}

function showFitbitAuthorizationDialog() {
  return authorizeGoogleHealthAccess();
}

function getFitbitAuthorizationUrl() {
  const config = getConfig_();
  return {
    authorized: hasGoogleHealthAuthorization_(config),
    authorizationUrl: '',
    instructions: hasGoogleHealthOAuthConfig_(config)
      ? 'Run getGoogleHealthAccessStatus() or syncHealthDataNow() to validate the stored Google Health OAuth credentials.'
      : 'Call configureProject({ googleHealthClientId, googleHealthClientSecret, googleHealthRefreshToken }) first.',
  };
}

function authCallback() {
  return HtmlService.createHtmlOutput('<p>This project now uses a stored Google OAuth refresh token for Google Health API access. You can close this tab.</p>');
}

function resetGoogleHealthAuthorization() {
  clearGoogleHealthAccessGranted_();
  clearGoogleHealthAccessTokenCache_();
  clearOperationStatus_('auth');
  removeSyncTriggers_();
  removeDigestTriggers_();
  ensureSetupNotesSheet_();
  alertOrLog_('Google Health authorization marker cleared.', 'If needed, store a fresh refresh token with configureProject() and validate access again.');
  return {
    authorized: false,
    cleared: true,
  };
}

function resetFitbitAuthorization() {
  return resetGoogleHealthAuthorization();
}

function syncHealthDataNow() {
  const dailyRows = runSyncHealthData_();
  const result = buildSyncSummary_(dailyRows);
  alertOrLog_('Sync complete', result.dailyRows + ' daily rows refreshed.');
  return result;
}

function syncFitbitDataNow() {
  return syncHealthDataNow();
}

function scheduledSync() {
  return runSyncHealthData_();
}

function sendDigestNow() {
  const dailyRows = runSyncHealthData_();
  const sendResult = runDigestSend_(dailyRows);
  alertOrLog_('Digest sent.', sendResult.recipient ? 'Sent to ' + sendResult.recipient + '.' : '');
  return sendResult;
}

function scheduledDigest() {
  const dailyRows = runSyncHealthData_();
  return runDigestSend_(dailyRows);
}

function logRedirectUri() {
  const message = 'This project now uses a stored Google OAuth refresh token for Google Health API access; the standalone redirect URI is only needed when minting or rotating that refresh token locally.';
  Logger.log(message);
  return message;
}

function setupNotes() {
  ensureSetupNotesSheet_();
  return getConfigurationStatus();
}

function syncHealthData_() {
  const config = validateConfig_();
  const weightEntries = fetchBodyEntries_('weight', config);
  const fatEntries = fetchBodyEntries_('body-fat', config);

  writeRawWeightSheet_(weightEntries);
  writeRawFatSheet_(fatEntries);

  const dailyRows = buildDailyRows_(weightEntries, fatEntries, config);
  writeDailySheet_(dailyRows);
  markGoogleHealthAccessGranted_();
  return dailyRows;
}

function runGoogleHealthAuthCheck_(installTriggers) {
  try {
    const status = probeGoogleHealthAccess_();
    markGoogleHealthAccessGranted_();
    recordOperationSuccess_('auth', buildAuthStatusDetails_(status));
    if (installTriggers) {
      installSyncTriggers_();
      installDigestTriggers_();
    }
    safeRefreshSetupNotes_();
    if (installTriggers) {
      alertOrLog_('Google Health access ready.', 'Stored Google Health OAuth credentials are working. Next: run a sync.');
    }
    return status;
  } catch (err) {
    recordOperationFailure_('auth', err);
    safeRefreshSetupNotes_();
    throw err;
  }
}

function runSyncHealthData_() {
  try {
    const dailyRows = syncHealthData_();
    recordOperationSuccess_('sync', buildSyncStatusDetails_(dailyRows));
    safeRefreshSetupNotes_();
    return dailyRows;
  } catch (err) {
    recordOperationFailure_('sync', err);
    safeRefreshSetupNotes_();
    throw err;
  }
}

function runDigestSend_(dailyRows) {
  try {
    const sendResult = sendDigest_(dailyRows);
    recordOperationSuccess_('digest', buildDigestStatusDetails_(sendResult));
    safeRefreshSetupNotes_();
    return sendResult;
  } catch (err) {
    recordOperationFailure_('digest', err);
    safeRefreshSetupNotes_();
    throw err;
  }
}

function fetchBodyEntries_(kind, config) {
  const dataType = kind === 'weight' ? 'weight' : 'body-fat';
  const payload = fetchGoogleHealthDataPoints_(dataType, config);
  const entries = dataType === 'weight'
    ? normalizeWeightEntries_(payload, buildGoogleHealthResourcePath_(dataType), config)
    : normalizeFatEntries_(payload, buildGoogleHealthResourcePath_(dataType), config);
  return dedupeEntries_(entries, dataType === 'weight' ? 'weight' : 'fat');
}

function fetchGoogleHealthDataPoints_(dataType, config) {
  const runtimeConfig = config || getConfig_();
  const resourcePath = buildGoogleHealthResourcePath_(dataType);
  const filter = buildGoogleHealthFilter_(dataType, runtimeConfig);
  const pageSize = 1000;
  let nextPageToken = '';
  const dataPoints = [];

  do {
    const query = {
      filter: filter,
      pageSize: pageSize,
      dataSourceFamily: runtimeConfig.HEALTH_DATA_SOURCE_FAMILY,
    };
    if (nextPageToken) query.pageToken = nextPageToken;
    const page = googleHealthRequest_(resourcePath, query);
    if (Array.isArray(page.dataPoints) && page.dataPoints.length) {
      Array.prototype.push.apply(dataPoints, page.dataPoints);
    }
    nextPageToken = page.nextPageToken || '';
  } while (nextPageToken);

  return {
    reconciled: true,
    dataPoints: dataPoints,
  };
}

function probeGoogleHealthAccess_() {
  const query = {
    filter: buildGoogleHealthProbeFilter_(),
    pageSize: 1,
    dataSourceFamily: getConfig_().HEALTH_DATA_SOURCE_FAMILY,
  };
  const page = googleHealthRequest_(buildGoogleHealthResourcePath_('weight'), query);
  markGoogleHealthAccessGranted_();
  return {
    authorized: true,
    dataPointCount: Array.isArray(page.dataPoints) ? page.dataPoints.length : 0,
    healthScope: GOOGLE_HEALTH.READONLY_SCOPE,
    recordedAuthorizedAt: getGoogleHealthAuthorizedAt_(),
    triggersInstalled: hasDigestTriggersInstalled_(),
  };
}

function googleHealthRequest_(path, query) {
  const response = UrlFetchApp.fetch(buildUrlWithQuery_(GOOGLE_HEALTH.API_BASE_URL + path, query), {
    method: 'get',
    muteHttpExceptions: true,
    headers: {
      Authorization: 'Bearer ' + getGoogleHealthAccessToken_(),
      Accept: 'application/json',
    },
  });

  const code = response.getResponseCode();
  const body = response.getContentText();

  if (code >= 200 && code < 300) {
    return JSON.parse(body);
  }

  if (code === 401 || code === 403) {
    clearGoogleHealthAccessGranted_();
    clearGoogleHealthAccessTokenCache_();
    throw new Error('Google Health access failed with the stored OAuth credentials. Re-run configureProject() with a valid client ID, client secret, and refresh token. Response: ' + body);
  }

  throw new Error('Google Health API error ' + code + ' for ' + path + ': ' + body);
}

function getGoogleHealthAccessToken_() {
  const config = validateConfig_();
  const cache = CacheService.getScriptCache();
  const cachedToken = cache.get(GOOGLE_HEALTH.ACCESS_TOKEN_CACHE_KEY);
  if (cachedToken) {
    return cachedToken;
  }

  const response = UrlFetchApp.fetch(GOOGLE_HEALTH.TOKEN_URL, {
    method: 'post',
    muteHttpExceptions: true,
    contentType: 'application/x-www-form-urlencoded',
    payload: buildGoogleHealthRefreshTokenPayload_(config),
    headers: {
      Accept: 'application/json',
    },
  });

  const code = response.getResponseCode();
  const body = response.getContentText();
  let payload = null;

  if (body) {
    try {
      payload = JSON.parse(body);
    } catch (err) {
      payload = null;
    }
  }

  if (code >= 200 && code < 300 && payload && payload.access_token) {
    const expiresInSeconds = Number(payload.expires_in) || 3600;
    const cacheTtlSeconds = Math.max(60, Math.min(expiresInSeconds - 120, 21600));
    cache.put(GOOGLE_HEALTH.ACCESS_TOKEN_CACHE_KEY, payload.access_token, cacheTtlSeconds);
    return payload.access_token;
  }

  clearGoogleHealthAccessGranted_();
  clearGoogleHealthAccessTokenCache_();
  throw new Error('Failed to refresh the Google Health access token. Re-run configureProject() with a valid Google OAuth client ID, client secret, and refresh token. Response: ' + body);
}

function buildGoogleHealthRefreshTokenPayload_(config) {
  return [
    ['client_id', config.GOOGLE_HEALTH_CLIENT_ID],
    ['client_secret', config.GOOGLE_HEALTH_CLIENT_SECRET],
    ['refresh_token', config.GOOGLE_HEALTH_REFRESH_TOKEN],
    ['grant_type', 'refresh_token'],
  ].map(function(entry) {
    return encodeURIComponent(entry[0]) + '=' + encodeURIComponent(entry[1]);
  }).join('&');
}

function buildGoogleHealthResourcePath_(dataType) {
  return '/users/me/dataTypes/' + dataType + '/dataPoints:reconcile';
}

function buildGoogleHealthFilter_(dataType, config) {
  const range = getFetchDateRange_(config);
  const fieldName = dataType === 'body-fat' ? 'body_fat' : 'weight';
  return fieldName + '.sample_time.civil_time >= "' + range.startDate + '" AND ' +
    fieldName + '.sample_time.civil_time < "' + range.endExclusiveDate + '"';
}

function buildGoogleHealthProbeFilter_() {
  const today = getTodayInTimeZone_(getConfig_().TIMEZONE);
  const startDate = addDaysToIsoDate_(today, -2);
  const endExclusiveDate = addDaysToIsoDate_(today, 1);
  return 'weight.sample_time.civil_time >= "' + startDate + '" AND weight.sample_time.civil_time < "' + endExclusiveDate + '"';
}

function getFetchDateRange_(config) {
  const runtimeConfig = config || getConfig_();
  const today = getTodayInTimeZone_(runtimeConfig.TIMEZONE);
  const period = String(runtimeConfig.FETCH_PERIOD || 'max').toLowerCase();
  const lookbackDays = {
    '1m': 31,
    '3m': 92,
    '6m': 183,
    '1y': 366,
    max: null,
  };
  const endExclusiveDate = addDaysToIsoDate_(today, 1);
  const days = Object.prototype.hasOwnProperty.call(lookbackDays, period) ? lookbackDays[period] : lookbackDays.max;
  return {
    startDate: days === null ? '2000-01-01' : addDaysToIsoDate_(today, -days),
    endExclusiveDate: endExclusiveDate,
  };
}

function buildUrlWithQuery_(baseUrl, query) {
  if (!query) return baseUrl;
  const parts = Object.keys(query)
    .filter(function(key) {
      return query[key] !== undefined && query[key] !== null && query[key] !== '';
    })
    .map(function(key) {
      return encodeURIComponent(key) + '=' + encodeURIComponent(String(query[key]));
    });
  return parts.length ? baseUrl + '?' + parts.join('&') : baseUrl;
}

function getTodayInTimeZone_(timeZone) {
  return Utilities.formatDate(new Date(), timeZone || 'UTC', 'yyyy-MM-dd');
}

function addDaysToIsoDate_(dateString, days) {
  const date = new Date(dateString + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function writeRawWeightSheet_(entries) {
  const headers = [
    'date', 'time', 'timestamp_key', 'log_id', 'weight_lb', 'bmi', 'source', 'api_mode', 'raw_json',
  ];
  const sheet = ensureSheet_(SHEETS.RAW_WEIGHT, headers);
  sheet.clearContents();
  ensureHeaders_(sheet, headers);

  if (!entries.length) return;

  const values = entries
    .slice()
    .sort(function(a, b) { return a.timestampKey.localeCompare(b.timestampKey); })
    .map(function(entry) {
      return [
        entry.date,
        entry.time,
        entry.timestampKey,
        entry.logId,
        entry.weightLb,
        entry.bmi,
        entry.source,
        entry.apiMode,
        JSON.stringify(entry.raw),
      ];
    });

  sheet.getRange(2, 1, values.length, values[0].length).setValues(values);
}

function writeRawFatSheet_(entries) {
  const headers = [
    'date', 'time', 'timestamp_key', 'log_id', 'body_fat_pct', 'source', 'api_mode', 'raw_json',
  ];
  const sheet = ensureSheet_(SHEETS.RAW_FAT, headers);
  sheet.clearContents();
  ensureHeaders_(sheet, headers);

  if (!entries.length) return;

  const values = entries
    .slice()
    .sort(function(a, b) { return a.timestampKey.localeCompare(b.timestampKey); })
    .map(function(entry) {
      return [
        entry.date,
        entry.time,
        entry.timestampKey,
        entry.logId,
        entry.bodyFatPct,
        entry.source,
        entry.apiMode,
        JSON.stringify(entry.raw),
      ];
    });

  sheet.getRange(2, 1, values.length, values[0].length).setValues(values);
}

function writeDailySheet_(rows) {
  const headers = [
    'date',
    'weight_lb',
    'body_fat_pct',
    'bmi',
    'weighins_that_day',
    'selected_weight_time',
    'paired_body_fat_time',
    'weight_source',
    'body_fat_source',
    'weight_trend_lb',
    'body_fat_trend_pct',
    'weight_avg_7d_lb',
    'weight_avg_14d_lb',
    'body_fat_avg_14d_pct',
    'weekly_low_7d_lb',
    'pace_14d_lb_per_week',
    'pace_28d_lb_per_week',
    'body_fat_pace_28d_pct_points_per_week',
    'noise_14d_lb',
    'signal_quality',
    'pace_verdict',
    'new_weekly_low',
  ];
  const sheet = ensureSheet_(SHEETS.DAILY, headers);
  sheet.clearContents();
  ensureHeaders_(sheet, headers);

  if (!rows.length) return;

  const values = rows.map(function(row) {
    return [
      row.date,
      row.weightLb,
      row.bodyFatPct,
      row.bmi,
      row.weighinsThatDay,
      row.selectedWeightTime,
      row.pairedBodyFatTime,
      row.weightSource,
      row.bodyFatSource,
      row.weightTrendLb,
      row.bodyFatTrendPct,
      row.weightAvg7dLb,
      row.weightAvg14dLb,
      row.bodyFatAvg14dPct,
      row.weeklyLow7dLb,
      row.pace14dLbPerWeek,
      row.pace28dLbPerWeek,
      row.bodyFatPace28dPctPointsPerWeek,
      row.noise14dLb,
      row.signalQuality,
      row.paceVerdict,
      row.newWeeklyLow,
    ];
  });

  sheet.getRange(2, 1, values.length, headers.length).setValues(values);
}

function sendDigest_(rows) {
  const config = getConfig_();
  if (!config.ENABLE_EMAIL) {
    return {
      sent: false,
      recipient: '',
      reason: 'email_disabled',
    };
  }
  if (!rows.length) throw new Error('No rows available for digest.');

  const latest = rows[rows.length - 1];
  const digest = buildDigest_(latest);
  const recipient = resolveEmailRecipient_(config);

  MailApp.sendEmail({
    to: recipient,
    subject: digest.subject,
    body: digest.plainText,
    htmlBody: digest.html,
  });

  logDigest_(latest);

  return {
    sent: true,
    recipient: recipient,
    subject: digest.subject,
    latestDate: latest.date,
  };
}

function buildDigest_(latest) {
  const verdictText = verdictDescription_(latest.paceVerdict);

  const subject = [
    '[Cut Monitor]',
    fmtSigned_(latest.pace14dLbPerWeek, 2) + ' lb/wk',
    '| ' + latest.paceVerdict,
    '| Trend ' + fmt_(latest.weightTrendLb, 1) + 'lb',
  ].join(' ');

  const digestRows = [
    ['14d pace', fmtSigned_(latest.pace14dLbPerWeek, 2) + ' lb/week'],
    ['28d pace', fmtSigned_(latest.pace28dLbPerWeek, 2) + ' lb/week'],
    ['Trend weight', fmt_(latest.weightTrendLb, 1) + ' lb'],
    ['Body-fat trend', fmt_(latest.bodyFatTrendPct, 2) + '%'],
    ['28d body-fat pace', fmtSigned_(latest.bodyFatPace28dPctPointsPerWeek, 3) + ' pct-pts/week'],
    ['Recent scale noise', fmt_(latest.noise14dLb, 2) + ' lb (' + latest.signalQuality + ' signal quality)'],
    ['Verdict', verdictText],
  ];

  const lines = digestRows.map(function(row) {
    return row[0] + '\t' + row[1];
  });

  const html = [
    '<div style="font-family:Arial,sans-serif;line-height:1.45">',
    '<table style="border-collapse:collapse">',
    digestRows.map(function(row) {
      return rowHtml_(row[0], row[1]);
    }).join(''),
    '</table>',
    '</div>',
  ].join(' ');

  return {
    subject: subject,
    plainText: lines.join('\n'),
    html: html,
  };
}

function logDigest_(latest) {
  const sheet = ensureSheet_(SHEETS.DIGEST_LOG, [
    'sent_at', 'latest_date', 'trend_weight_lb', 'pace_14d_lb_per_week', 'pace_28d_lb_per_week',
    'body_fat_trend_pct', 'body_fat_pace_28d_pct_points_per_week', 'noise_14d_lb', 'pace_verdict',
  ]);
  sheet.appendRow([
    new Date(),
    latest.date,
    latest.weightTrendLb,
    latest.pace14dLbPerWeek,
    latest.pace28dLbPerWeek,
    latest.bodyFatTrendPct,
    latest.bodyFatPace28dPctPointsPerWeek,
    latest.noise14dLb,
    latest.paceVerdict,
  ]);
}

function installDigestTriggers_() {
  const config = getConfig_();

  removeDigestTriggers_();

  [ScriptApp.WeekDay.WEDNESDAY, ScriptApp.WeekDay.SUNDAY].forEach(function(day) {
    ScriptApp.newTrigger('scheduledDigest')
      .timeBased()
      .everyWeeks(1)
      .onWeekDay(day)
      .atHour(config.DIGEST_HOUR)
      .nearMinute(config.DIGEST_MINUTE)
      .inTimezone(config.TIMEZONE)
      .create();
  });
}

function installSyncTriggers_() {
  const config = getConfig_();

  removeSyncTriggers_();

  ScriptApp.newTrigger('scheduledSync')
    .timeBased()
    .everyDays(1)
    .atHour(config.SYNC_HOUR)
    .nearMinute(config.SYNC_MINUTE)
    .inTimezone(config.TIMEZONE)
    .create();
}

function ensureSetupNotesSheet_() {
  const config = getConfig_();
  const sheet = ensureSheet_(SHEETS.CONFIG_NOTES, ['item', 'value']);
  sheet.clearContents();
  ensureHeaders_(sheet, ['item', 'value']);

  const spreadsheet = getSpreadsheet_();
  const googleHealthOAuthConfigured = hasGoogleHealthOAuthConfig_(config);
  const googleHealthAuthorized = hasGoogleHealthAuthorization_(config);
  const syncTriggersInstalled = hasSyncTriggersInstalled_();
  const digestTriggersInstalled = hasDigestTriggersInstalled_();
  const runtimeStatus = buildRuntimeStatus_();
  const notes = [
    ['Runtime status', runtimeStatus.overallStatusLabel],
    ['Latest runtime warning', runtimeStatus.latestWarning || 'none'],
    ['Data provider', 'Google Health API'],
    ['Authorization model', 'Stored Google OAuth refresh token'],
    ['Google Health scope', GOOGLE_HEALTH.READONLY_SCOPE],
    ['Google Health OAuth configured', googleHealthOAuthConfigured ? 'yes' : 'no'],
    ['Google Health access recorded', googleHealthAuthorized ? 'yes' : 'no'],
    ['Google Health auth check', formatOperationStatusDisplay_(runtimeStatus.auth)],
    ['Google Health auth check error', runtimeStatus.auth.error || 'none'],
    ['Google Health data source family', config.HEALTH_DATA_SOURCE_FAMILY],
    ['Configured spreadsheet ID', spreadsheet.getId()],
    ['Configured spreadsheet URL', spreadsheet.getUrl()],
    ['Recorded authorization time', getGoogleHealthAuthorizedAt_() || 'not recorded yet'],
    ['Daily sync trigger installed', syncTriggersInstalled ? 'yes' : 'no'],
    ['Daily sync time', config.SYNC_HOUR + ':' + pad2_(config.SYNC_MINUTE)],
    ['Digest triggers installed', digestTriggersInstalled ? 'yes' : 'no'],
    ['Last sync attempt', formatOperationStatusDisplay_(runtimeStatus.sync)],
    ['Last sync error', runtimeStatus.sync.error || 'none'],
    ['Last digest attempt', formatOperationStatusDisplay_(runtimeStatus.digest)],
    ['Last digest error', runtimeStatus.digest.error || 'none'],
    ['Weight selection', config.WEIGHT_SELECTION],
    ['Body-fat selection', config.BODY_FAT_SELECTION],
    ['Daily sync days', 'Every day'],
    ['Digest days', 'Wednesday and Sunday'],
    ['Digest time zone', config.TIMEZONE],
    ['Day rollover hour', config.DAY_ROLLOVER_HOUR + ':00'],
    ['Digest time', config.DIGEST_HOUR + ':' + pad2_(config.DIGEST_MINUTE)],
    ['Target pace band (lb/week)', config.TARGET_LOSS_LB_PER_WEEK_FAST + ' to ' + config.TARGET_LOSS_LB_PER_WEEK_SLOW],
    ['Next required step', googleHealthAuthorized
      ? 'Run syncHealthDataNow() to fetch data.'
      : (googleHealthOAuthConfigured
        ? 'Run getGoogleHealthAccessStatus() or syncHealthDataNow() to validate the stored Google Health credentials.'
        : 'Call configureProject({ googleHealthClientId, googleHealthClientSecret, googleHealthRefreshToken }).')],
  ];

  sheet.getRange(2, 1, notes.length, 2).setValues(notes);
}

function ensureSheet_(name, headers) {
  const ss = getSpreadsheet_();
  let sheet = ss.getSheetByName(name);
  if (!sheet) sheet = ss.insertSheet(name);
  ensureHeaders_(sheet, headers);
  return sheet;
}

function ensureHeaders_(sheet, headers) {
  sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
}

function validateConfig_() {
  const config = getConfig_();
  if (!hasGoogleHealthOAuthConfig_(config)) {
    throw new Error('Google Health OAuth credentials are not configured. Call configureProject({ googleHealthClientId, googleHealthClientSecret, googleHealthRefreshToken }) first.');
  }
  return config;
}

function resolveEmailRecipient_(config) {
  const runtimeConfig = config || getConfig_();
  if (runtimeConfig.EMAIL_TO) return runtimeConfig.EMAIL_TO;
  const email = Session.getEffectiveUser().getEmail() || Session.getActiveUser().getEmail();
  if (!email) {
    throw new Error('Set EMAIL_TO explicitly; Apps Script could not infer your email address.');
  }
  return email;
}

function setupProjectCore_() {
  const config = getConfig_();
  const googleHealthOAuthConfigured = hasGoogleHealthOAuthConfig_(config);
  const googleHealthAuthorized = hasGoogleHealthAuthorization_(config);
  const spreadsheet = getSpreadsheet_();
  spreadsheet.setSpreadsheetTimeZone(config.TIMEZONE);

  ensureSheet_(SHEETS.RAW_WEIGHT, [
    'date', 'time', 'timestamp_key', 'log_id', 'weight_lb', 'bmi', 'source', 'api_mode', 'raw_json',
  ]);
  ensureSheet_(SHEETS.RAW_FAT, [
    'date', 'time', 'timestamp_key', 'log_id', 'body_fat_pct', 'source', 'api_mode', 'raw_json',
  ]);
  ensureSheet_(SHEETS.DAILY, [
    'date',
    'weight_lb',
    'body_fat_pct',
    'bmi',
    'weighins_that_day',
    'selected_weight_time',
    'paired_body_fat_time',
    'weight_source',
    'body_fat_source',
    'weight_trend_lb',
    'body_fat_trend_pct',
    'weight_avg_7d_lb',
    'weight_avg_14d_lb',
    'body_fat_avg_14d_pct',
    'weekly_low_7d_lb',
    'pace_14d_lb_per_week',
    'pace_28d_lb_per_week',
    'body_fat_pace_28d_pct_points_per_week',
    'noise_14d_lb',
    'signal_quality',
    'pace_verdict',
    'new_weekly_low',
  ]);
  ensureSheet_(SHEETS.DIGEST_LOG, [
    'sent_at', 'latest_date', 'trend_weight_lb', 'pace_14d_lb_per_week', 'pace_28d_lb_per_week',
    'body_fat_trend_pct', 'body_fat_pace_28d_pct_points_per_week', 'noise_14d_lb', 'pace_verdict',
  ]);

  if (googleHealthAuthorized) {
    installSyncTriggers_();
    installDigestTriggers_();
  } else {
    removeSyncTriggers_();
    removeDigestTriggers_();
  }
  ensureSetupNotesSheet_();

  return {
    spreadsheetId: spreadsheet.getId(),
    spreadsheetUrl: spreadsheet.getUrl(),
    googleHealthOAuthConfigured: googleHealthOAuthConfigured,
    googleHealthAuthorized: googleHealthAuthorized,
    readyForSync: googleHealthOAuthConfigured,
    nextRequiredAction: googleHealthOAuthConfigured ? 'sync_google_health' : 'configure_google_health_oauth',
    syncTriggersInstalled: hasSyncTriggersInstalled_(),
    digestTriggersInstalled: hasDigestTriggersInstalled_(),
    triggersInstalled: hasSyncTriggersInstalled_() && hasDigestTriggersInstalled_(),
    config: buildConfigurationStatus_(),
  };
}

function getConfig_() {
  const scriptProperties = PropertiesService.getScriptProperties();
  const config = {};

  Object.keys(CONFIG_DEFAULTS).forEach(function(key) {
    config[key] = CONFIG_DEFAULTS[key];
  });

  config.GOOGLE_HEALTH_CLIENT_ID = scriptProperties.getProperty(CONFIG_PROPERTY_KEYS.GOOGLE_HEALTH_CLIENT_ID) || '';
  config.GOOGLE_HEALTH_CLIENT_SECRET = scriptProperties.getProperty(CONFIG_PROPERTY_KEYS.GOOGLE_HEALTH_CLIENT_SECRET) || '';
  config.GOOGLE_HEALTH_REFRESH_TOKEN = scriptProperties.getProperty(CONFIG_PROPERTY_KEYS.GOOGLE_HEALTH_REFRESH_TOKEN) || '';
  config.EMAIL_TO = scriptProperties.getProperty(CONFIG_PROPERTY_KEYS.EMAIL_TO) || '';
  config.SPREADSHEET_ID = scriptProperties.getProperty(CONFIG_PROPERTY_KEYS.SPREADSHEET_ID) || '';

  const enableEmailValue = scriptProperties.getProperty(CONFIG_PROPERTY_KEYS.ENABLE_EMAIL);
  if (enableEmailValue !== null) {
    config.ENABLE_EMAIL = !/^(false|0|no)$/i.test(enableEmailValue);
  }

  return config;
}

function buildConfigurationStatus_() {
  const config = getConfig_();
  const status = {
    googleHealthOAuthConfigured: hasGoogleHealthOAuthConfig_(config),
    googleHealthAuthorized: hasGoogleHealthAuthorization_(config),
    googleHealthScope: GOOGLE_HEALTH.READONLY_SCOPE,
    emailTo: config.EMAIL_TO || '',
    enableEmail: config.ENABLE_EMAIL,
    dayRolloverHour: config.DAY_ROLLOVER_HOUR,
    syncHour: config.SYNC_HOUR,
    syncMinute: config.SYNC_MINUTE,
    syncTriggersInstalled: hasSyncTriggersInstalled_(),
    digestTriggersInstalled: hasDigestTriggersInstalled_(),
    healthDataSourceFamily: config.HEALTH_DATA_SOURCE_FAMILY,
    spreadsheetId: config.SPREADSHEET_ID || '',
    spreadsheetUrl: '',
    recordedAuthorizedAt: getGoogleHealthAuthorizedAt_() || '',
    runtimeStatus: buildRuntimeStatus_(),
  };

  if (config.SPREADSHEET_ID) {
    try {
      status.spreadsheetUrl = SpreadsheetApp.openById(config.SPREADSHEET_ID).getUrl();
    } catch (err) {
      status.spreadsheetError = err.message;
    }
  }

  return status;
}

function persistScriptProperty_(key, value, scriptProperties) {
  const properties = scriptProperties || PropertiesService.getScriptProperties();
  if (value === null || value === undefined || value === '') {
    properties.deleteProperty(key);
    return;
  }
  properties.setProperty(key, String(value));
}

function recordOperationSuccess_(operationName, details) {
  const properties = PropertiesService.getScriptProperties();
  const keys = getOperationStatusKeys_(operationName);
  const now = new Date().toISOString();
  properties.setProperty(keys.status, 'ok');
  properties.setProperty(keys.at, now);
  persistScriptProperty_(keys.details, details || '', properties);
  properties.deleteProperty(keys.error);
}

function recordOperationFailure_(operationName, err) {
  const properties = PropertiesService.getScriptProperties();
  const keys = getOperationStatusKeys_(operationName);
  const now = new Date().toISOString();
  properties.setProperty(keys.status, 'error');
  properties.setProperty(keys.at, now);
  properties.setProperty(keys.error, truncateErrorMessage_(err));
  properties.deleteProperty(keys.details);
}

function clearOperationStatus_(operationName) {
  const properties = PropertiesService.getScriptProperties();
  const keys = getOperationStatusKeys_(operationName);
  properties.deleteProperty(keys.status);
  properties.deleteProperty(keys.at);
  properties.deleteProperty(keys.error);
  properties.deleteProperty(keys.details);
}

function buildRuntimeStatus_() {
  const auth = readOperationStatus_('auth');
  const sync = readOperationStatus_('sync');
  const digest = readOperationStatus_('digest');
  return {
    overallStatus: determineOverallRuntimeStatus_(auth, sync, digest),
    overallStatusLabel: determineOverallRuntimeStatusLabel_(auth, sync, digest),
    latestWarning: selectLatestOperationWarning_(auth, sync, digest),
    auth: auth,
    sync: sync,
    digest: digest,
  };
}

function readOperationStatus_(operationName) {
  const properties = PropertiesService.getScriptProperties();
  const keys = getOperationStatusKeys_(operationName);
  return {
    status: properties.getProperty(keys.status) || '',
    at: properties.getProperty(keys.at) || '',
    error: properties.getProperty(keys.error) || '',
    details: properties.getProperty(keys.details) || '',
  };
}

function getOperationStatusKeys_(operationName) {
  const map = {
    auth: {
      status: RUNTIME_STATUS_PROPERTY_KEYS.AUTH_STATUS,
      at: RUNTIME_STATUS_PROPERTY_KEYS.AUTH_AT,
      error: RUNTIME_STATUS_PROPERTY_KEYS.AUTH_ERROR,
      details: RUNTIME_STATUS_PROPERTY_KEYS.AUTH_DETAILS,
    },
    sync: {
      status: RUNTIME_STATUS_PROPERTY_KEYS.SYNC_STATUS,
      at: RUNTIME_STATUS_PROPERTY_KEYS.SYNC_AT,
      error: RUNTIME_STATUS_PROPERTY_KEYS.SYNC_ERROR,
      details: RUNTIME_STATUS_PROPERTY_KEYS.SYNC_DETAILS,
    },
    digest: {
      status: RUNTIME_STATUS_PROPERTY_KEYS.DIGEST_STATUS,
      at: RUNTIME_STATUS_PROPERTY_KEYS.DIGEST_AT,
      error: RUNTIME_STATUS_PROPERTY_KEYS.DIGEST_ERROR,
      details: RUNTIME_STATUS_PROPERTY_KEYS.DIGEST_DETAILS,
    },
  };

  if (!Object.prototype.hasOwnProperty.call(map, operationName)) {
    throw new Error('Unknown operation status key: ' + operationName);
  }

  return map[operationName];
}

function determineOverallRuntimeStatus_(auth, sync, digest) {
  if (auth.status === 'error' || sync.status === 'error' || digest.status === 'error') {
    return 'attention';
  }
  if (auth.status === 'ok' && sync.status === 'ok') {
    return 'healthy';
  }
  if (auth.status === 'ok') {
    return 'ready';
  }
  return 'unknown';
}

function determineOverallRuntimeStatusLabel_(auth, sync, digest) {
  const status = determineOverallRuntimeStatus_(auth, sync, digest);
  const labels = {
    healthy: 'Healthy',
    ready: 'Ready but not fully exercised',
    attention: 'Needs attention',
    unknown: 'Not checked yet',
  };
  return labels[status] || status;
}

function formatOperationStatusDisplay_(operationStatus) {
  if (!operationStatus || !operationStatus.status) {
    return 'not run yet';
  }
  const label = operationStatus.status === 'ok' ? 'ok' : 'error';
  const parts = [label];
  if (operationStatus.at) parts.push(operationStatus.at);
  if (operationStatus.details) parts.push(operationStatus.details);
  return parts.join(' | ');
}

function selectLatestOperationWarning_(auth, sync, digest) {
  const warnings = [
    { label: 'auth', status: auth },
    { label: 'sync', status: sync },
    { label: 'digest', status: digest },
  ].filter(function(entry) {
    return entry.status && entry.status.error;
  });

  if (!warnings.length) return '';

  warnings.sort(function(left, right) {
    return String(right.status.at || '').localeCompare(String(left.status.at || ''));
  });

  return warnings[0].label + ': ' + warnings[0].status.error;
}

function truncateErrorMessage_(err) {
  const message = err && err.message ? err.message : String(err);
  return message.length > 500 ? message.slice(0, 497) + '...' : message;
}

function buildAuthStatusDetails_(status) {
  return 'data points visible: ' + status.dataPointCount;
}

function buildSyncStatusDetails_(dailyRows) {
  return 'daily rows: ' + dailyRows.length;
}

function buildDigestStatusDetails_(sendResult) {
  return 'recipient: ' + (sendResult.recipient || 'unknown');
}

function safeRefreshSetupNotes_() {
  try {
    const config = getConfig_();
    if (!config.SPREADSHEET_ID) return;
    ensureSetupNotesSheet_();
  } catch (err) {
    Logger.log('Failed to refresh setup notes: ' + (err && err.message ? err.message : String(err)));
  }
}

function markGoogleHealthAccessGranted_() {
  PropertiesService.getUserProperties().setProperty(USER_STATE_KEYS.GOOGLE_HEALTH_AUTHORIZED_AT, new Date().toISOString());
}

function clearGoogleHealthAccessGranted_() {
  PropertiesService.getUserProperties().deleteProperty(USER_STATE_KEYS.GOOGLE_HEALTH_AUTHORIZED_AT);
}

function getGoogleHealthAuthorizedAt_() {
  return PropertiesService.getUserProperties().getProperty(USER_STATE_KEYS.GOOGLE_HEALTH_AUTHORIZED_AT) || '';
}

function hasGoogleHealthAuthorization_(config) {
  const runtimeConfig = config || getConfig_();
  return hasGoogleHealthOAuthConfig_(runtimeConfig) && !!getGoogleHealthAuthorizedAt_();
}

function hasGoogleHealthOAuthConfig_(config) {
  const runtimeConfig = config || getConfig_();
  return !!(runtimeConfig.GOOGLE_HEALTH_CLIENT_ID && runtimeConfig.GOOGLE_HEALTH_CLIENT_SECRET && runtimeConfig.GOOGLE_HEALTH_REFRESH_TOKEN);
}

function clearGoogleHealthAccessTokenCache_() {
  CacheService.getScriptCache().remove(GOOGLE_HEALTH.ACCESS_TOKEN_CACHE_KEY);
}

function removeSyncTriggers_() {
  ScriptApp.getProjectTriggers().forEach(function(trigger) {
    if (trigger.getHandlerFunction() === 'scheduledSync') {
      ScriptApp.deleteTrigger(trigger);
    }
  });
}

function hasSyncTriggersInstalled_() {
  return ScriptApp.getProjectTriggers().some(function(trigger) {
    return trigger.getHandlerFunction() === 'scheduledSync';
  });
}

function removeDigestTriggers_() {
  ScriptApp.getProjectTriggers().forEach(function(trigger) {
    if (trigger.getHandlerFunction() === 'scheduledDigest') {
      ScriptApp.deleteTrigger(trigger);
    }
  });
}

function hasDigestTriggersInstalled_() {
  return ScriptApp.getProjectTriggers().some(function(trigger) {
    return trigger.getHandlerFunction() === 'scheduledDigest';
  });
}

function tryGetActiveSpreadsheet_() {
  try {
    return SpreadsheetApp.getActiveSpreadsheet();
  } catch (err) {
    return null;
  }
}

function getSpreadsheet_() {
  const activeSpreadsheet = tryGetActiveSpreadsheet_();
  if (activeSpreadsheet) {
    if (!getConfig_().SPREADSHEET_ID) {
      persistScriptProperty_(CONFIG_PROPERTY_KEYS.SPREADSHEET_ID, activeSpreadsheet.getId());
    }
    return activeSpreadsheet;
  }

  const config = getConfig_();
  if (!config.SPREADSHEET_ID) {
    throw new Error('No spreadsheet is bound. Set SPREADSHEET_ID via configureProject(), setTrackingSpreadsheet(), or createTrackingSpreadsheet().');
  }

  return SpreadsheetApp.openById(config.SPREADSHEET_ID);
}

function getUiOrNull_() {
  try {
    return SpreadsheetApp.getUi();
  } catch (err) {
    return null;
  }
}

function alertOrLog_(title, message) {
  const ui = getUiOrNull_();
  if (ui) {
    if (message) {
      ui.alert(title, message, ui.ButtonSet.OK);
    } else {
      ui.alert(title);
    }
    return;
  }

  Logger.log(message ? title + ': ' + message : title);
}

function buildSyncSummary_(dailyRows) {
  const latest = dailyRows.length ? dailyRows[dailyRows.length - 1] : null;
  return {
    dailyRows: dailyRows.length,
    latestDate: latest ? latest.date : '',
    latestTrendWeightLb: latest ? latest.weightTrendLb : null,
    latestPace14dLbPerWeek: latest ? latest.pace14dLbPerWeek : null,
  };
}

function inspectExecutionStep_(fn) {
  try {
    return {
      ok: true,
      value: fn(),
    };
  } catch (err) {
    return {
      ok: false,
      name: err && err.name ? err.name : 'Error',
      message: err && err.message ? err.message : String(err),
      stack: err && err.stack ? String(err.stack).split('\n').slice(0, 5) : [],
    };
  }
}

function safeGetUserEmail_(user) {
  if (!user) return '';
  try {
    return user.getEmail();
  } catch (err) {
    return 'ERROR: ' + err.message;
  }
}

function rowHtml_(label, value) {
  return '<tr>' +
    '<td style="padding:4px 12px 4px 0;color:#555">' + escapeHtml_(label) + '</td>' +
    '<td style="padding:4px 0"><b>' + escapeHtml_(String(value)) + '</b></td>' +
    '</tr>';
}

function escapeHtml_(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function pad2_(n) {
  return String(n).padStart(2, '0');
}
