const test = require('node:test');
const assert = require('node:assert/strict');

const {
  buildDailyRows_,
  classifyPace_,
  dedupeEntries_,
  normalizeWeightEntries_,
} = require('../fitbit_cut_monitor_analytics.js');

test('normalizeWeightEntries_ parses Fitbit payloads and dedupeEntries_ removes exact duplicates', function() {
  const payload = {
    weight: [
      {
        date: '2026-03-10',
        time: '07:00:00',
        logId: 123,
        weight: '199.4',
        bmi: '25.1',
        source: 'Aria',
      },
      {
        dateTime: '2026-03-10T07:00:00',
        logId: 123,
        value: '199.4',
        bmi: '25.1',
        source: 'Aria',
      },
      {
        date: '2026-03-10',
        time: '08:00:00',
        logId: 124,
        weight: '200.2',
        bmi: '25.2',
        source: 'Aria',
      },
    ],
  };

  const normalized = normalizeWeightEntries_(payload, '/body/log/weight', {
    TIMEZONE: 'America/Los_Angeles',
  });
  const deduped = dedupeEntries_(normalized, 'weight');

  assert.equal(normalized.length, 3);
  assert.equal(deduped.length, 2);
  assert.equal(deduped[0].timestampKey, '2026-03-10T07:00:00');
  assert.equal(deduped[0].weightLb, 199.4);
});

test('normalizeWeightEntries_ parses Google Health data point payloads', function() {
  const payload = {
    reconciled: true,
    dataPoints: [
      {
        dataPointName: 'users/me/dataTypes/weight/dataPoints/w-1',
        weight: {
          weightGrams: 90535.914563,
          sampleTime: {
            physicalTime: '2026-03-10T14:00:00Z',
            civilTime: {
              date: { year: 2026, month: 3, day: 10 },
              time: { hours: 7, minutes: 0, seconds: 0 },
            },
          },
        },
        dataSource: {
          device: {
            displayName: 'Pixel Watch',
          },
        },
      },
    ],
  };

  const normalized = normalizeWeightEntries_(payload, 'users/me/dataTypes/weight/dataPoints:reconcile', {
    TIMEZONE: 'America/Los_Angeles',
  });

  assert.equal(normalized.length, 1);
  assert.equal(normalized[0].date, '2026-03-10');
  assert.equal(normalized[0].time, '07:00:00');
  assert.equal(normalized[0].weightLb.toFixed(1), '199.6');
  assert.equal(normalized[0].apiMode, 'google-health-reconcile');
  assert.equal(normalized[0].source, 'Pixel Watch');
});

test('normalizeWeightEntries_ applies the 4am rollover to Google Health timestamps', function() {
  const payload = {
    reconciled: true,
    dataPoints: [
      {
        dataPointName: 'users/me/dataTypes/weight/dataPoints/w-early',
        weight: {
          weightGrams: 90000,
          sampleTime: {
            physicalTime: '2026-03-10T09:00:00Z',
            civilTime: {
              date: { year: 2026, month: 3, day: 10 },
              time: { hours: 2, minutes: 0, seconds: 0 },
            },
          },
        },
      },
      {
        dataPointName: 'users/me/dataTypes/weight/dataPoints/w-morning',
        weight: {
          weightGrams: 90500,
          sampleTime: {
            physicalTime: '2026-03-10T16:00:00Z',
            civilTime: {
              date: { year: 2026, month: 3, day: 10 },
              time: { hours: 9, minutes: 0, seconds: 0 },
            },
          },
        },
      },
    ],
  };

  const normalized = normalizeWeightEntries_(payload, 'users/me/dataTypes/weight/dataPoints:reconcile', {
    TIMEZONE: 'America/Los_Angeles',
    DAY_ROLLOVER_HOUR: 4,
  });
  const rows = buildDailyRows_(normalized, [], {
    WEIGHT_SELECTION: 'MIN',
    DAY_ROLLOVER_HOUR: 4,
  });

  assert.equal(normalized[0].date, '2026-03-09');
  assert.equal(normalized[0].time, '02:00:00');
  assert.equal(normalized[1].date, '2026-03-10');
  assert.equal(rows.length, 2);
  assert.equal(rows[0].date, '2026-03-09');
  assert.equal(rows[1].date, '2026-03-10');
});

test('buildDailyRows_ picks the configured daily weight and nearest body-fat reading', function() {
  const weightEntries = [
    {
      date: '2026-03-10',
      time: '07:00:00',
      timestampKey: '2026-03-10T07:00:00',
      logId: 'w-1',
      weightLb: 199,
      bmi: 25,
      source: 'Aria',
    },
    {
      date: '2026-03-10',
      time: '08:00:00',
      timestampKey: '2026-03-10T08:00:00',
      logId: 'w-2',
      weightLb: 200,
      bmi: 25.1,
      source: 'Aria',
    },
    {
      date: '2026-03-11',
      time: '07:00:00',
      timestampKey: '2026-03-11T07:00:00',
      logId: 'w-3',
      weightLb: 198,
      bmi: 24.9,
      source: 'Aria',
    },
    {
      date: '2026-03-12',
      time: '07:00:00',
      timestampKey: '2026-03-12T07:00:00',
      logId: 'w-4',
      weightLb: 197,
      bmi: 24.8,
      source: 'Aria',
    },
  ];

  const fatEntries = [
    {
      date: '2026-03-10',
      time: '07:05:00',
      timestampKey: '2026-03-10T07:05:00',
      logId: 'f-1',
      bodyFatPct: 18.2,
      source: 'Aria',
    },
    {
      date: '2026-03-10',
      time: '08:05:00',
      timestampKey: '2026-03-10T08:05:00',
      logId: 'f-2',
      bodyFatPct: 17.8,
      source: 'Aria',
    },
    {
      date: '2026-03-11',
      time: '07:05:00',
      timestampKey: '2026-03-11T07:05:00',
      logId: 'f-3',
      bodyFatPct: 18.0,
      source: 'Aria',
    },
    {
      date: '2026-03-12',
      time: '07:05:00',
      timestampKey: '2026-03-12T07:05:00',
      logId: 'f-4',
      bodyFatPct: 17.7,
      source: 'Aria',
    },
  ];

  const rows = buildDailyRows_(weightEntries, fatEntries, {
    WEIGHT_SELECTION: 'MIN',
    BODY_FAT_SELECTION: 'PAIRED',
  });

  assert.equal(rows.length, 3);
  assert.equal(rows[0].weightLb, 199);
  assert.equal(rows[0].selectedWeightTime, '07:00:00');
  assert.equal(rows[0].pairedBodyFatTime, '07:05:00');
  assert.equal(rows[2].weightLb, 197);
  assert.equal(rows[2].newWeeklyLow, true);
  assert.ok(rows[2].pace14dLbPerWeek < 0);
});

test('classifyPace_ reflects the target band decisions', function() {
  assert.equal(classifyPace_(-0.7, -0.8, {}), 'ON TARGET');
  assert.equal(classifyPace_(-0.4, -0.5, {}), 'TOO SLOW');
  assert.equal(classifyPace_(-1.1, -1.0, {}), 'TOO FAST');
  assert.equal(classifyPace_(-0.7, -1.1, {}), 'MOSTLY ON TARGET');
});
