const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { shouldScheduleRun, getZonedTimeParts } = require('../src/scheduler');

describe('Schedule Matching Logic across Days & Timezones', () => {
  it('matches exact weekday and HH:MM in America/Toronto (EST, UTC-5)', () => {
    // 2026-01-12 is a Monday. 14:30 UTC = 09:30 America/Toronto (EST)
    const date = new Date('2026-01-12T14:30:00Z');
    const schedule = {
      enabled: true,
      days: 'mon,tue,wed,thu,fri',
      time_hhmm: '09:30',
    };

    assert.equal(shouldScheduleRun(schedule, date, 'America/Toronto'), true);
    assert.equal(shouldScheduleRun(schedule, date, 'UTC'), false);
  });

  it('respects daylight saving time in America/Toronto (EDT, UTC-4)', () => {
    // 2026-07-15 is a Wednesday. 13:30 UTC = 09:30 America/Toronto (EDT)
    const date = new Date('2026-07-15T13:30:00Z');
    const schedule = {
      enabled: true,
      days: 'wed',
      time_hhmm: '09:30',
    };

    assert.equal(shouldScheduleRun(schedule, date, 'America/Toronto'), true);
  });

  it('handles day-of-week rollover across timezones (UTC Sunday night -> Tokyo Monday morning)', () => {
    // 2026-01-11 is Sunday 22:00 UTC -> Monday 07:00 in Asia/Tokyo (UTC+9)
    const date = new Date('2026-01-11T22:00:00Z');
    const tokyoParts = getZonedTimeParts(date, 'Asia/Tokyo');
    assert.equal(tokyoParts.day, 'mon');
    assert.equal(tokyoParts.timeHHMM, '07:00');

    const monMorning = { enabled: true, days: 'mon', time_hhmm: '07:00' };
    const sunMorning = { enabled: true, days: 'sun', time_hhmm: '07:00' };

    assert.equal(shouldScheduleRun(monMorning, date, 'Asia/Tokyo'), true);
    assert.equal(shouldScheduleRun(sunMorning, date, 'Asia/Tokyo'), false);
  });

  it('never runs when schedule is disabled or day does not match', () => {
    const date = new Date('2026-01-12T14:30:00Z'); // Monday 09:30 Toronto
    assert.equal(
      shouldScheduleRun(
        { enabled: false, days: 'mon', time_hhmm: '09:30' },
        date,
        'America/Toronto'
      ),
      false
    );
    assert.equal(
      shouldScheduleRun(
        { enabled: true, days: 'sat,sun', time_hhmm: '09:30' },
        date,
        'America/Toronto'
      ),
      false
    );
  });
});
