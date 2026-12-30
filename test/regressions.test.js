const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { parse } = require('../src/chrono-bundle.js');
const { constructDateInTimezone } = require('../src/date-constructor.js');

const HOME = 'Asia/Kolkata';
const parseAtHome = (text) => parse(text, { userTimezone: HOME });
const iso = (date) => date.toISOString().slice(0, 16) + 'Z';
const HOUR_MS = 60 * 60 * 1000;

describe('relative days', () => {
    it('keeps "tomorrow" instead of converting today', () => {
        const tomorrow = new Date();
        tomorrow.setDate(tomorrow.getDate() + 1);

        const result = parseAtHome('tomorrow 9:30 Berlin');
        assert.equal(result.wallClock.day, tomorrow.getDate());
        assert.equal(result.hasExplicitDate, true);
        assert.equal(result.sourceTimezone, 'Europe/Berlin');
    });

    it('moves "next Friday" to a Friday in the future', () => {
        const result = parseAtHome('next Friday 3pm CET');
        const wall = result.wallClock;
        assert.equal(new Date(wall.year, wall.month, wall.day).getDay(), 5);
        assert.ok(result.utcDate.getTime() > Date.now());
    });

    it('still rejects a day with no clock time', () => {
        assert.equal(parseAtHome('tomorrow'), null);
        assert.equal(parseAtHome('March 20'), null);
    });
});

describe('time ranges', () => {
    it('ends an overnight range on the next day, not two days later', () => {
        const result = parseAtHome('11pm - 1am EST');
        assert.equal(result.rangeEndUtcDate - result.utcDate, 2 * HOUR_MS);
    });

    it('keeps a same-day range on the same day', () => {
        const result = parseAtHome('2 PM - 4 PM EST');
        assert.equal(result.rangeEndUtcDate - result.utcDate, 2 * HOUR_MS);
    });
});

describe('offsets written into the time', () => {
    it('reads an ISO timestamp with a numeric offset', () => {
        const result = parseAtHome('2026-03-10T02:30:00-05:00');
        assert.equal(iso(result.utcDate), '2026-03-10T07:30Z');
        assert.equal(result.confidence, 'high');
    });

    it('reads a trailing Z as UTC', () => {
        assert.equal(iso(parseAtHome('2026-07-01T14:00:00Z').utcDate), '2026-07-01T14:00Z');
        assert.equal(parseAtHome('10:30Z').sourceTimezone, 'UTC');
    });

    it('reads military time before UTC or "hrs"', () => {
        assert.equal(parseAtHome('0900 UTC').utcDate.getUTCHours(), 9);
        assert.equal(parseAtHome('1730 hrs IST').wallClock.minute, 30);
    });

    it('labels the result with the named place when it agrees with the offset', () => {
        const result = parseAtHome('9:00 AM (GMT+08:00) Singapore');
        assert.equal(result.sourceTimezone, 'Asia/Singapore');
    });
});

describe('places and abbreviations', () => {
    it('matches a place that opens or closes the text', () => {
        assert.equal(parseAtHome('9:30 Berlin').sourceTimezone, 'Europe/Berlin');
        assert.equal(parseAtHome('Denver 4 PM').sourceTimezone, 'America/Denver');
        assert.equal(parseAtHome('8pm Arizona').sourceTimezone, 'America/Phoenix');
    });

    it('needs capitals for short names', () => {
        assert.equal(parseAtHome('8pm LA').sourceTimezone, 'America/Los_Angeles');
        assert.equal(parseAtHome('8pm NYC').sourceTimezone, 'America/New_York');
        assert.equal(parseAtHome('8pm la').sourceTimezone, HOME);
    });

    it('leaves a place in the middle of a sentence alone', () => {
        assert.equal(parseAtHome('The Berlin office opens at 9am').sourceTimezone, HOME);
        assert.equal(parseAtHome('Reading 3pm').sourceTimezone, HOME);
    });

    it('uses the abbreviation written first when there are several', () => {
        const result = parseAtHome('Join us at 11am PT | 2pm ET');
        assert.equal(result.sourceTimezone, 'America/Los_Angeles');
        assert.equal(result.wallClock.hour, 11);
    });
});

describe('daylight saving changes', () => {
    const newYork = (month, day, hour, minute) =>
        iso(constructDateInTimezone(2026, month - 1, day, hour, minute, 0, 'America/New_York'));

    it('converts the hours just after clocks go forward', () => {
        assert.equal(newYork(3, 8, 3, 0), '2026-03-08T07:00Z');
        assert.equal(newYork(3, 8, 6, 30), '2026-03-08T10:30Z');
    });

    it('moves a skipped time forward by the size of the gap', () => {
        assert.equal(newYork(3, 8, 2, 30), '2026-03-08T07:30Z');
    });

    it('takes the first occurrence of a repeated time', () => {
        assert.equal(newYork(11, 1, 1, 30), '2026-11-01T05:30Z');
    });

    it('round-trips every half hour of the year in zones with unusual rules', () => {
        const zones = ['America/New_York', 'Europe/London', 'Australia/Lord_Howe', 'Pacific/Chatham', 'Asia/Kathmandu', 'Africa/Casablanca'];
        for (const zone of zones) {
            const formatter = new Intl.DateTimeFormat('en-US', {
                timeZone: zone, year: 'numeric', month: 'numeric', day: 'numeric',
                hour: 'numeric', minute: 'numeric', hourCycle: 'h23'
            });
            const wallOf = (date) => {
                const parts = formatter.formatToParts(date);
                const get = (type) => Number(parts.find(p => p.type === type).value);
                return Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'));
            };
            let wrong = 0;
            for (let wallMs = Date.UTC(2026, 0, 1); wallMs < Date.UTC(2027, 0, 1); wallMs += 30 * 60000) {
                const wall = new Date(wallMs);
                const result = constructDateInTimezone(
                    wall.getUTCFullYear(), wall.getUTCMonth(), wall.getUTCDate(),
                    wall.getUTCHours(), wall.getUTCMinutes(), 0, zone
                );
                const shift = wallOf(result) - wallMs;
                const isExactOrSkippedForward = shift >= 0 && shift <= HOUR_MS;
                if (!isExactOrSkippedForward) wrong++;
            }
            assert.equal(wrong, 0, zone);
        }
    });
});

describe('an abbreviation that does not match the season', () => {
    it('reads EST in summer as New York time and says so', () => {
        const result = parseAtHome('July 4 2026 3pm EST');
        assert.equal(iso(result.utcDate), '2026-07-04T19:00Z');
        assert.equal(result.explicitOffset, null);
        assert.match(result.confidenceDetail, /EST read as New York time, which is UTC-04:00/);
        assert.match(result.confidenceDetail, /write UTC-05:00/);
    });

    it('reads BST in winter as London time and says so', () => {
        const result = parseAtHome('Dec 15 2026 3pm BST');
        assert.equal(iso(result.utcDate), '2026-12-15T15:00Z');
        assert.match(result.confidenceDetail, /BST read as London time/);
    });

    it('says nothing when the abbreviation matches the season', () => {
        const result = parseAtHome('Jan 15 2027 3pm EST');
        assert.equal(result.confidence, 'high');
    });

    it('says nothing for generic names', () => {
        assert.equal(parseAtHome('July 4 2026 3pm ET').confidence, 'high');
    });

    it('takes a numeric offset literally', () => {
        assert.equal(iso(parseAtHome('July 4 2026 3pm UTC-5').utcDate), '2026-07-04T20:00Z');
    });
});

describe('a time with no date', () => {
    it('means today in the zone it was written for', () => {
        const result = parse('3pm PST', { userTimezone: 'Pacific/Auckland' });
        const todayInLosAngeles = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', day: 'numeric' })
            .format(new Date());
        assert.equal(String(result.wallClock.day), todayInLosAngeles);
    });
});

describe('other ways of writing a time', () => {
    it('reads office hours before an abbreviation', () => {
        const result = parseAtHome('9-5 PST');
        assert.equal(result.wallClock.hour, 9);
        assert.equal(result.rangeEndWallClock.hour, 17);
    });

    it('reads short afternoon and morning spans', () => {
        assert.equal(parseAtHome('1-3 EST').wallClock.hour, 13);
        assert.equal(parseAtHome('8-11 CET').rangeEndWallClock.hour, 11);
    });

    it('reads spoken quarters and halves', () => {
        const quarterTo = parseAtHome('quarter to 5 pm EST').wallClock;
        assert.deepEqual([quarterTo.hour, quarterTo.minute], [16, 45]);
        assert.equal(parseAtHome('half past 3 pm EST').wallClock.minute, 30);
        assert.equal(parseAtHome('quarter past 1 GMT').wallClock.minute, 15);
    });

    it('reads a bare four-digit time but not a year', () => {
        assert.equal(parseAtHome('1500').wallClock.hour, 15);
        assert.equal(parseAtHome('1500 EST').sourceTimezone, 'America/New_York');
        assert.equal(parseAtHome('2026'), null);
    });
});

describe('several times in one text', () => {
    const others = (text) => parse(text, { userTimezone: 'America/New_York' }).otherTimes;

    it('lists the times after the first', () => {
        const [show] = others('Doors 7pm, show 8pm CST');
        assert.equal(show.wallClock.hour, 20);
        assert.equal(show.sourceTimezone, 'America/Chicago');
    });

    it('reads a shared abbreviation the same way for every time', () => {
        const result = parse('Doors 7pm, show 8pm CST', { userTimezone: 'Asia/Kolkata' });
        assert.equal(result.sourceTimezone, result.otherTimes[0].sourceTimezone);
    });

    it('keeps each time in its own zone', () => {
        const zones = others('Standup 9am PT; retro 3pm ET; demo 10am CET').map(o => o.sourceTimezone);
        assert.deepEqual(zones, ['America/New_York', 'Europe/Paris']);
    });

    it('drops the same moment written for other zones', () => {
        assert.deepEqual(others('Join us Thursday, January 7 at 11am PT | 2pm ET'), []);
    });

    it('does not split a date that contains commas or slashes', () => {
        assert.deepEqual(others('Kickoff: 8 PM ET (Saturday, March 15)'), []);
        assert.deepEqual(others('12/31/2026 5:00 PM PST'), []);
        assert.deepEqual(others('3pm EST'), []);
    });
});
