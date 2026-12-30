const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const Format = require('../popup-format.js');

const WINTER = new Date('2026-01-15T20:00:00Z');
const SUMMER = new Date('2026-07-15T20:00:00Z');

describe('popup-format', () => {
    describe('offsetMinutes', () => {
        it('follows daylight saving', () => {
            assert.equal(Format.offsetMinutes('America/New_York', WINTER), -300);
            assert.equal(Format.offsetMinutes('America/New_York', SUMMER), -240);
        });

        it('handles half-hour zones and UTC', () => {
            assert.equal(Format.offsetMinutes('Asia/Kolkata', WINTER), 330);
            assert.equal(Format.offsetMinutes('UTC', WINTER), 0);
        });
    });

    describe('formatOffset', () => {
        it('pads and signs the offset', () => {
            assert.equal(Format.formatOffset(-300), 'UTC-05:00');
            assert.equal(Format.formatOffset(330), 'UTC+05:30');
            assert.equal(Format.formatOffset(0), 'UTC+00:00');
        });
    });

    describe('formatTime', () => {
        it('formats in 12-hour form by default', () => {
            assert.equal(Format.formatTime(WINTER, 'America/New_York'), '3:00 PM');
        });

        it('formats in 24-hour form', () => {
            assert.equal(Format.formatTime(WINTER, 'Asia/Kolkata', { hour12: false }), '01:30');
        });

        it('shows midnight as 00 in 24-hour form', () => {
            const midnightUtc = new Date('2026-01-15T00:05:00Z');
            assert.equal(Format.formatTime(midnightUtc, 'UTC', { hour12: false }), '00:05');
        });

        it('adds seconds on request', () => {
            assert.equal(Format.formatTime(WINTER, 'UTC', { seconds: true }), '8:00:00 PM');
        });
    });

    describe('formatWallClock', () => {
        it('formats noon and midnight in 12-hour form', () => {
            assert.equal(Format.formatWallClock({ hour: 0, minute: 5 }), '12:05 AM');
            assert.equal(Format.formatWallClock({ hour: 12, minute: 0 }), '12:00 PM');
            assert.equal(Format.formatWallClock({ hour: 15, minute: 30 }), '3:30 PM');
        });

        it('formats in 24-hour form with seconds', () => {
            const text = Format.formatWallClock({ hour: 9, minute: 5, second: 7 }, { hour12: false, seconds: true });
            assert.equal(text, '09:05:07');
        });

        it('returns an empty string without a wall clock', () => {
            assert.equal(Format.formatWallClock(null), '');
        });
    });

    describe('dayDiff', () => {
        it('is 1 when the target is already on the next day', () => {
            assert.equal(Format.dayDiff(WINTER, 'America/New_York', 'Asia/Kolkata'), 1);
        });

        it('is -1 when the target is still on the previous day', () => {
            assert.equal(Format.dayDiff(WINTER, 'Asia/Kolkata', 'America/New_York'), -1);
        });

        it('is 0 on the same day, and across a month boundary counts days', () => {
            assert.equal(Format.dayDiff(WINTER, 'Europe/Paris', 'Europe/London'), 0);
            const monthEnd = new Date('2026-01-31T23:00:00Z');
            assert.equal(Format.dayDiff(monthEnd, 'UTC', 'Asia/Tokyo'), 1);
        });
    });

    describe('dayDiffLabel', () => {
        it('names the difference', () => {
            assert.equal(Format.dayDiffLabel(0), '');
            assert.equal(Format.dayDiffLabel(1), '+1 day');
            assert.equal(Format.dayDiffLabel(-1), '-1 day');
            assert.equal(Format.dayDiffLabel(2), '+2 days');
        });
    });

    describe('stripTimezone', () => {
        it('removes abbreviations, offsets and bracket notes', () => {
            assert.equal(Format.stripTimezone('3:00 PM EST'), '3:00 PM');
            assert.equal(Format.stripTimezone('12 PM (GMT-5:00) Eastern [US & Canada]'), '12 PM Eastern');
            assert.equal(Format.stripTimezone('14:00 UTC+5:30'), '14:00');
        });

        it('removes long names and city phrases', () => {
            assert.equal(Format.stripTimezone('9 AM Central European Summer Time'), '9 AM');
            assert.equal(Format.stripTimezone('5pm in London'), '5pm');
            assert.equal(Format.stripTimezone('5pm Tokyo time'), '5pm');
        });

        it('leaves plain times alone', () => {
            assert.equal(Format.stripTimezone('tomorrow 9:30'), 'tomorrow 9:30');
        });
    });

    describe('buildCopyText', () => {
        const conversion = {
            sourceTime: '3:00 PM', sourceLabel: 'New York',
            targetTime: '1:30 AM', targetLabel: 'Kolkata', targetDate: ''
        };

        it('copies both sides', () => {
            assert.equal(Format.buildCopyText('both', conversion), '3:00 PM New York \u2192 1:30 AM Kolkata');
        });

        it('copies only the result, with the date when there is one', () => {
            assert.equal(Format.buildCopyText('result', conversion), '1:30 AM Kolkata');
            const dated = { ...conversion, targetDate: 'Friday, March 20, 2026' };
            assert.equal(Format.buildCopyText('result', dated), '1:30 AM Kolkata, Friday, March 20, 2026');
        });
    });
});
