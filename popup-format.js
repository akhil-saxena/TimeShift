/**
 * Pure formatting helpers for the popup.
 * Loaded as a plain script in the extension and as a module in tests.
 */
(function (root) {
    'use strict';

    const DAY_MS = 24 * 60 * 60 * 1000;

    /** Calendar parts of an instant as seen in a timezone. */
    function partsInZone(date, zone) {
        const parts = new Intl.DateTimeFormat('en-US', {
            timeZone: zone, year: 'numeric', month: 'numeric', day: 'numeric',
            hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23'
        }).formatToParts(date);
        const get = (type) => parseInt(parts.find(p => p.type === type).value, 10);
        return {
            year: get('year'), month: get('month'), day: get('day'),
            hour: get('hour'), minute: get('minute'), second: get('second')
        };
    }

    /** UTC offset of a zone in minutes at a given instant. */
    function offsetMinutes(zone, date = new Date()) {
        if (zone === 'UTC') return 0;
        try {
            const p = partsInZone(date, zone);
            const wall = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
            return Math.round((wall - Math.floor(date.getTime() / 1000) * 1000) / 60000);
        } catch {
            return 0;
        }
    }

    /** "UTC-05:00", "UTC+05:30" */
    function formatOffset(minutes) {
        const sign = minutes < 0 ? '-' : '+';
        const abs = Math.abs(minutes);
        const h = String(Math.floor(abs / 60)).padStart(2, '0');
        const m = String(abs % 60).padStart(2, '0');
        return `UTC${sign}${h}:${m}`;
    }

    /** Time of an instant in a zone, in 12 or 24 hour form. */
    function formatTime(date, zone, opts = {}) {
        const hour12 = opts.hour12 !== false;
        const options = {
            timeZone: zone,
            hour: hour12 ? 'numeric' : '2-digit',
            minute: '2-digit',
            hourCycle: hour12 ? 'h12' : 'h23'
        };
        if (opts.seconds) options.second = '2-digit';
        return new Intl.DateTimeFormat('en-US', options).format(date);
    }

    /** Time from wall-clock fields, exactly as the person wrote it. */
    function formatWallClock(wc, opts = {}) {
        if (!wc) return '';
        const hour12 = opts.hour12 !== false;
        const min = String(wc.minute).padStart(2, '0');
        const sec = opts.seconds ? ':' + String(wc.second || 0).padStart(2, '0') : '';
        if (!hour12) {
            return `${String(wc.hour).padStart(2, '0')}:${min}${sec}`;
        }
        const ampm = wc.hour >= 12 ? 'PM' : 'AM';
        const h = wc.hour % 12 === 0 ? 12 : wc.hour % 12;
        return `${h}:${min}${sec} ${ampm}`;
    }

    /** "Tuesday, March 17, 2026" */
    function formatLongDate(date, zone) {
        return new Intl.DateTimeFormat('en-US', {
            timeZone: zone, weekday: 'long', year: 'numeric', month: 'long', day: 'numeric'
        }).format(date);
    }

    /** "Tue, Mar 17" */
    function formatShortDate(date, zone) {
        return new Intl.DateTimeFormat('en-US', {
            timeZone: zone, weekday: 'short', month: 'short', day: 'numeric'
        }).format(date);
    }

    /** Whole calendar days the target zone is ahead of the source zone at an instant. */
    function dayDiff(date, sourceZone, targetZone) {
        try {
            const s = partsInZone(date, sourceZone);
            const t = partsInZone(date, targetZone);
            const src = Date.UTC(s.year, s.month - 1, s.day);
            const tgt = Date.UTC(t.year, t.month - 1, t.day);
            return Math.round((tgt - src) / DAY_MS);
        } catch {
            return 0;
        }
    }

    /** "" for the same day, otherwise "+1 day", "-1 day", "+2 days". */
    function dayDiffLabel(diff) {
        if (!diff) return '';
        const sign = diff > 0 ? '+' : '-';
        const abs = Math.abs(diff);
        return `${sign}${abs} ${abs === 1 ? 'day' : 'days'}`;
    }

    const ABBREVIATIONS = /\b(NZDT|NZST|AEDT|AEST|ACDT|ACST|AWST|AKDT|AKST|CEST|EEST|IRST|SAST|EST|EDT|CST|CDT|MST|MDT|PST|PDT|HST|BST|IST|CET|EET|WET|JST|KST|SGT|HKT|ICT|WIB|PHT|MSK|TRT|GST|AST|WAT|EAT|BRT|ART|PET|ET|CT|MT|PT)\b/gi;

    const VERBOSE_NAMES = [
        'Pacific Standard Time', 'Pacific Daylight Time', 'Pacific Time',
        'Eastern Standard Time', 'Eastern Daylight Time', 'Eastern Time',
        'Central European Summer Time', 'Central European Time',
        'Central Standard Time', 'Central Daylight Time', 'Central Time',
        'Mountain Standard Time', 'Mountain Daylight Time', 'Mountain Time',
        'India Standard Time', 'Japan Standard Time', 'China Standard Time',
        'British Summer Time', 'Greenwich Mean Time', 'Coordinated Universal Time'
    ];

    const KNOWN_CITIES = 'london|tokyo|paris|berlin|mumbai|delhi|sydney|dubai|moscow';

    /**
     * Remove timezone words from typed text, so the From zone decides the
     * source instead. Used when swapping.
     */
    function stripTimezone(text) {
        let t = text;
        t = t.replace(/\((?:GMT|UTC)\s*[+-]\s*\d{1,2}:?\d{0,2}\)/gi, '');
        t = t.replace(/\b(?:GMT|UTC)\s*[+-]\s*\d{1,2}(?::\d{2})?/gi, '');
        t = t.replace(/\[[^\]]+\]/g, '');
        for (const name of VERBOSE_NAMES) {
            t = t.replace(new RegExp('\\b' + name + '\\b', 'gi'), '');
        }
        t = t.replace(ABBREVIATIONS, '');
        t = t.replace(/\b(?:GMT|UTC)\b/gi, '');
        t = t.replace(new RegExp('\\bin\\s+(' + KNOWN_CITIES + ')\\b', 'gi'), '');
        t = t.replace(new RegExp('\\b(' + KNOWN_CITIES + ')\\s+time\\b', 'gi'), '');
        return t.replace(/\s+/g, ' ').trim();
    }

    /**
     * Text placed on the clipboard.
     * @param {'both'|'result'} format
     */
    function buildCopyText(format, c) {
        const result = `${c.targetTime} ${c.targetLabel}`;
        if (format === 'result') {
            return c.targetDate ? `${result}, ${c.targetDate}` : result;
        }
        return `${c.sourceTime} ${c.sourceLabel} \u2192 ${result}`;
    }

    const api = {
        partsInZone, offsetMinutes, formatOffset, formatTime, formatWallClock,
        formatLongDate, formatShortDate, dayDiff, dayDiffLabel,
        stripTimezone, buildCopyText
    };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    } else {
        root.TimeShiftFormat = api;
    }
})(typeof self !== 'undefined' ? self : this);
