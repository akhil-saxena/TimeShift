/**
 * chrono-bundle.js — Main orchestration module (Stage 4).
 * Implements the full 6-stage pipeline with locale routing:
 *   Stage 1: Sanitizer
 *   Stage 2A: Tokenizer (non-destructive)
 *   Stage 3: City & Timezone Extractor
 *   Stage 4: Locale detection + Chrono parse (with 2B if locale == en)
 *   Stage 5: Timezone resolution
 *   Stage 6: Date construction
 *
 * Built with esbuild into libs/chrono.bundle.js as window.TimeShiftParser.
 */

const chrono = require('chrono-node');
const { sanitize } = require('./sanitizer.js');
const { tokenizePhaseA, tokenizePhaseB } = require('./tokenizer.js');
const { extract } = require('./city-extractor.js');
const { resolveTimezone, getOffsetAtDate } = require('./timezone-resolver.js');
const { constructDateInTimezone } = require('./date-constructor.js');
const { AMBIGUOUS_ABBREVIATIONS, ABBREVIATION_MAP } = require('./timezone-data.js');

/**
 * Known offsets for ambiguous abbreviation candidates.
 * Maps "ABBR:IANA" -> offset in minutes.
 * Used to disambiguate when chrono detects a timezone offset from text.
 */
const ABBR_ZONE_OFFSETS = {
    'BST:Europe/London': 60,      // British Summer Time = UTC+1
    'BST:Asia/Dhaka': 360,        // Bangladesh Standard Time = UTC+6
    'CST:America/Chicago': -360,  // Central Standard Time = UTC-6
    'CST:Asia/Shanghai': 480,     // China Standard Time = UTC+8
    'IST:Asia/Kolkata': 330,      // India Standard Time = UTC+5:30
    'IST:Asia/Jerusalem': 120,    // Israel Standard Time = UTC+2
    'IST:Europe/Dublin': 60,      // Irish Standard Time = UTC+1
    'AST:America/Halifax': -240,  // Atlantic Standard Time = UTC-4
    'AST:Asia/Riyadh': 180,       // Arabia Standard Time = UTC+3
    'GST:Asia/Dubai': 240,        // Gulf Standard Time = UTC+4
    'SST:Pacific/Pago_Pago': -660, // Samoa Standard Time = UTC-11
};

// All chrono locale parsers
const LOCALE_PARSERS = {
    de: chrono.de,
    fr: chrono.fr,
    ja: chrono.ja,
    pt: chrono.pt,
    nl: chrono.nl,
    es: chrono.es,
    zh: chrono.zh,
    ru: chrono.ru,
    uk: chrono.uk,
    it: chrono.it,
    sv: chrono.sv,
};

// Fallback locales: tried if en parser returns null (no detection cues for these)
const FALLBACK_LOCALES = ['it', 'sv', 'uk'];

/**
 * Locale detection keyword/pattern table.
 * Runs on original text (pre-tokenization) to preserve locale cues.
 * Order: check each locale's patterns; first match wins.
 */
const LOCALE_PATTERNS = [
    {
        locale: 'ja',
        patterns: [/午後/, /午前/, /時/, /月曜/, /火曜/, /水曜/, /木曜/, /金曜/, /土曜/, /日曜/]
    },
    {
        locale: 'zh',
        patterns: [/上午/, /下午/, /星期/, /點/]
    },
    {
        locale: 'ru',
        patterns: [/утра/, /вечера/, /понедельник/, /вторник/, /среда/, /четверг/, /пятница/, /часов/, /часа/]
    },
    {
        locale: 'de',
        patterns: [/\bUhr\b/i, /\bMontag\b/i, /\bDienstag\b/i, /\bMittwoch\b/i, /\bDonnerstag\b/i, /\bFreitag\b/i, /\bSamstag\b/i, /\bSonntag\b/i, /\bMärz\b/i, /\bJanuar\b/i, /\bFebruar\b/i, /\bMEZ\b/i, /\bMESZ\b/i]
    },
    {
        locale: 'fr',
        patterns: [/\bheure\b/i, /\blundi\b/i, /\bmardi\b/i, /\bmercredi\b/i, /\bjeudi\b/i, /\bvendredi\b/i, /\bsamedi\b/i, /\bdimanche\b/i, /\bmars\b/i, /\bjanvier\b/i, /\bfévrier\b/i, /\d{1,2}h\d{2}/i]
    },
    {
        locale: 'pt',
        patterns: [/\bmanhã\b/i, /\bsegunda\b/i, /\bterça\b/i, /\bquarta\b/i, /\bquinta\b/i, /\bsexta\b/i, /\bsábado\b/i, /\bdomingo\b/i, /\bda\s+tarde\b/i, /\bda\s+manhã\b/i]
    },
    {
        locale: 'nl',
        patterns: [/\bmaandag\b/i, /\bdinsdag\b/i, /\bwoensdag\b/i, /\bdonderdag\b/i, /\bvrijdag\b/i, /\bzaterdag\b/i, /\bzondag\b/i, /\buur\b/i]
    },
    {
        locale: 'es',
        patterns: [/\btarde\b/i, /\blunes\b/i, /\bmartes\b/i, /\bmiércoles\b/i, /\bjueves\b/i, /\bviernes\b/i, /\bsábado\b/i, /\bdomingo\b/i, /\bde\s+la\s+tarde\b/i, /\bde\s+la\s+mañana\b/i]
    },
];

/**
 * Detect the locale of the input text by scanning for locale-specific keywords.
 * @param {string} rawText - Original text (pre-tokenization)
 * @returns {string} Detected locale code ('en', 'de', 'fr', etc.)
 */
function detectLocale(rawText) {
    for (const { locale, patterns } of LOCALE_PATTERNS) {
        for (const pattern of patterns) {
            if (pattern.test(rawText)) {
                return locale;
            }
        }
    }
    return 'en';
}

/**
 * Try to parse text with a chrono locale parser.
 * Uses casual mode for non-English locales (their strict mode often rejects
 * locale-specific idioms like "3 de la tarde" or "Montag 15:30").
 * Returns the chrono result array or empty array.
 */
function parseWithLocale(locale, text) {
    const parser = LOCALE_PARSERS[locale];
    if (!parser) return [];

    // Try casual first for non-en locales (captures locale idioms)
    let results = parser.casual.parse(text);
    if (results.length > 0) return results;

    // Fallback to strict
    results = parser.strict.parse(text);
    return results;
}

const NUMERIC_OFFSET = /(?:[+-]\d{1,2}:?\d{2}|\dZ)\s*$/;
const RELATIVE_PHRASE = /\b(?:now|ago|from now)\b|^in\s/i;

/**
 * Parse English text. Casual mode understands relative days ("tomorrow",
 * "next Friday"); strict mode is the fallback when casual finds no clock time.
 */
function parseEnglish(text) {
    const casual = chrono.casual.parse(text).filter(hasClockTime);
    return casual.length > 0 ? casual : chrono.strict.parse(text);
}

function hasClockTime(chronoResult) {
    return chronoResult.start.isCertain('hour');
}

/**
 * Abbreviations that name one fixed offset. "EST" is UTC-5 even in July, when
 * New York itself is on EDT. Used to notice a label that does not match the season.
 * Generic names (ET, PT) are absent: they always follow the zone.
 */
const FIXED_OFFSET_ABBREVIATIONS = {
    EST: -300, EDT: -240, CST: -360, CDT: -300, MST: -420, MDT: -360, PST: -480, PDT: -420,
    AKST: -540, AKDT: -480,
    WET: 0, WEST: 60, BST: 60, CET: 60, CEST: 120, EET: 120, EEST: 180,
    AEST: 600, AEDT: 660, ACST: 570, ACDT: 630, NZST: 720, NZDT: 780,
};

const MAX_OTHER_TIMES = 4;
const MINUTE_MS = 60000;
const DAY_MS = 24 * 60 * 60 * 1000;

const SEGMENT_SEPARATOR = /\s+\/\s+|\s*\|\s*|\s*;\s*|,\s+|\n+/;
const CLOCK_TIME = /\b\d{1,2}(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?)(?![a-z])|\b\d{1,2}:\d{2}\b|\bnoon\b|\bmidnight\b/i;

/**
 * Parse the first time in the text, and list any further times after it.
 *
 * @param {string} text - Raw text to parse
 * @param {object} options
 * @param {string} options.userTimezone - IANA zone to assume when the text names none
 * @returns {object|null} The parsed time, with the rest of the text's times in
 *   `otherTimes`, or null if no time was found
 */
function parse(text, options = {}) {
    const first = parseOne(text, options);
    if (!first) return null;

    first.otherTimes = parseOtherTimes(text, first, options.userTimezone);
    return first;
}

/**
 * Times written after the first one: "Doors 7pm, show 8pm CST".
 * They share the first time's date, and its zone when they name none.
 * Repeats of the same instant ("9 AM PT / 12 PM ET") are dropped.
 */
function parseOtherTimes(text, first, userTimezone) {
    const segments = splitIntoTimeSegments(text);
    if (segments.length < 2) return [];

    const { year, month, day } = first.wallClock;
    const impliedDate = { year, month, day };
    const seenInstants = new Set([first.utcDate.getTime()]);
    const others = [];

    for (const segment of segments.slice(1)) {
        let parsed = parseOne(segment, { userTimezone, impliedDate });
        if (parsed && parsed.confidence === 'low') {
            parsed = parseOne(segment, { userTimezone: first.sourceTimezone, impliedDate });
        }
        if (!parsed || seenInstants.has(parsed.utcDate.getTime())) continue;
        seenInstants.add(parsed.utcDate.getTime());
        others.push(parsed);
    }
    return others.slice(0, MAX_OTHER_TIMES);
}

/** Split on separators, keeping each piece with the clock time it belongs to. */
function splitIntoTimeSegments(text) {
    const segments = [];
    let current = '';
    for (const piece of String(text).split(SEGMENT_SEPARATOR)) {
        current = current ? `${current}, ${piece}` : piece;
        if (CLOCK_TIME.test(current)) {
            segments.push(current);
            current = '';
        }
    }
    if (current && segments.length > 0) {
        segments[segments.length - 1] += `, ${current}`;
    }
    return segments;
}

function parseOne(text, { userTimezone = 'UTC', impliedDate = null } = {}) {
    const sanitized = sanitize(text);
    if (!sanitized) return null;

    const { normalizedText, rawText } = tokenizePhaseA(sanitized);
    const { cleanedText, signals, normalizedInputText } = extract(normalizedText);
    const detectedLocale = detectLocale(rawText);

    const chronoResult = findClockTime(cleanedText, detectedLocale);
    if (!chronoResult) return null;

    adoptOffsetSeenByChrono(signals, chronoResult);

    const start = wallClockOf(chronoResult.start);
    const hasExplicitDate = ['day', 'month', 'year'].some(part => chronoResult.start.isCertain(part));
    const zone = resolveZone(signals, start, userTimezone, normalizedInputText);

    const dateIsImplied = !hasExplicitDate && !chronoResult.start.isCertain('weekday');
    const startDate = dateIsImplied
        ? impliedDate || todayIn(zone.name, signals.offset)
        : start;
    const wallClock = { ...start, year: startDate.year, month: startDate.month, day: startDate.day };

    noteMismatchedAbbreviation(signals, zone, wallClock);

    const toUtc = (wall) => wallClockToUtc(wall, zone.name, signals.offset);
    const rangeEndWallClock = chronoResult.end ? rangeEndOf(chronoResult, wallClock) : null;

    return {
        utcDate: toUtc(wallClock),
        sourceTimezone: zone.name,
        confidence: zone.confidence,
        confidenceDetail: zone.confidenceDetail,
        isRange: Boolean(rangeEndWallClock),
        rangeEndUtcDate: rangeEndWallClock ? toUtc(rangeEndWallClock) : null,
        explicitOffset: signals.offset,
        hasExplicitDate,
        wallClock,
        rangeEndWallClock,
        detectedLocale,
        cityMatch: signals.cityMatch || null,
        otherTimes: [],
    };
}

/** The first thing chrono finds that has a clock time, trying the detected language first. */
function findClockTime(cleanedText, detectedLocale) {
    let results = [];

    if (detectedLocale !== 'en') {
        results = parseWithLocale(detectedLocale, cleanedText);
    }
    if (results.length === 0) {
        results = parseEnglish(tokenizePhaseB(cleanedText));
    }
    for (const locale of FALLBACK_LOCALES) {
        if (results.length > 0) break;
        if (locale !== detectedLocale) results = parseWithLocale(locale, cleanedText);
    }
    return results.find(hasClockTime) || null;
}

/**
 * Chrono alone sees an offset written as a number ("14:00+05:30", "...T09:00:00Z")
 * or implied by a relative phrase ("now", "in 2 hours"). Either way it fixes the instant.
 * Offsets chrono guesses from a leftover abbreviation are ignored: they do not follow DST.
 */
function adoptOffsetSeenByChrono(signals, chronoResult) {
    const offsetIsTrustworthy = NUMERIC_OFFSET.test(chronoResult.text) || RELATIVE_PHRASE.test(chronoResult.text);
    if (signals.offset === null && offsetIsTrustworthy && chronoResult.start.isCertain('timezoneOffset')) {
        signals.offset = chronoResult.start.get('timezoneOffset');
    }
}

/** Chrono's components as plain fields. `month` is 0-indexed, as in the Date constructor. */
function wallClockOf(components) {
    return {
        year: components.get('year'),
        month: components.get('month') - 1,
        day: components.get('day'),
        hour: components.get('hour'),
        minute: components.get('minute'),
        second: components.get('second') || 0,
    };
}

function wallMsOf({ year, month, day, hour, minute, second }) {
    return Date.UTC(year, month, day, hour, minute, second);
}

function wallClockToUtc(wall, zoneName, offsetMinutes) {
    if (offsetMinutes !== null) {
        return new Date(wallMsOf(wall) - offsetMinutes * MINUTE_MS);
    }
    return constructDateInTimezone(wall.year, wall.month, wall.day, wall.hour, wall.minute, wall.second, zoneName);
}

/** Today's date where the time was written, so "3pm EST" means today in New York. */
function todayIn(zoneName, offsetMinutes) {
    const offset = offsetMinutes ?? getOffsetAtDate(zoneName, new Date()) ?? 0;
    const local = new Date(Date.now() + offset * MINUTE_MS);
    return { year: local.getUTCFullYear(), month: local.getUTCMonth(), day: local.getUTCDate() };
}

function resolveZone(signals, wall, userTimezone, textWithAbbreviation) {
    const resolved = resolveTimezone({ signals, parsedDate: new Date(wallMsOf(wall)), userTimezone });
    const zone = { name: resolved.zone, confidence: resolved.confidence, confidenceDetail: resolved.confidenceDetail };

    const isUnsettledAbbreviation = signals.abbreviation
        && AMBIGUOUS_ABBREVIATIONS[signals.abbreviation]
        && zone.confidence === 'medium';
    return isUnsettledAbbreviation
        ? settleByChronoOffset(zone, signals.abbreviation, textWithAbbreviation)
        : zone;
}

/**
 * For an ambiguous abbreviation, ask chrono which offset it reads from the original
 * text. That separates BST as British (+1) from BST as Bangladesh (+6).
 */
function settleByChronoOffset(zone, abbreviation, textWithAbbreviation) {
    const withAbbreviation = chrono.strict.parse(textWithAbbreviation)
        .find(result => result.start.isCertain('timezoneOffset'));
    if (!withAbbreviation) return zone;

    const chronoOffset = withAbbreviation.start.get('timezoneOffset');
    const candidates = Object.keys(AMBIGUOUS_ABBREVIATIONS[abbreviation].candidates);
    const match = candidates.find(candidate => ABBR_ZONE_OFFSETS[`${abbreviation}:${candidate}`] === chronoOffset);
    if (!match) return zone;

    return {
        name: match,
        confidence: 'high',
        confidenceDetail: `Detected ${abbreviation} (${match}) via chrono offset`,
    };
}

/**
 * "3pm EST" in July: EST is UTC-5 all year, but New York is on EDT then.
 * People who write it nearly always mean New York time, so convert as local time
 * and say that the label does not match the season.
 */
function noteMismatchedAbbreviation(signals, zone, wall) {
    const fixedOffset = FIXED_OFFSET_ABBREVIATIONS[signals.abbreviation];
    const abbreviationNamesThisZone = ABBREVIATION_MAP[signals.abbreviation] === zone.name;
    if (fixedOffset === undefined || !abbreviationNamesThisZone || signals.offset !== null) return;

    const instant = constructDateInTimezone(wall.year, wall.month, wall.day, wall.hour, wall.minute, wall.second, zone.name);
    const zoneOffset = getOffsetAtDate(zone.name, instant);
    if (zoneOffset === fixedOffset) return;

    zone.confidence = 'medium';
    zone.confidenceDetail = `${signals.abbreviation} read as ${cityOf(zone.name)} time, `
        + `which is ${formatOffset(zoneOffset)} on that date. `
        + `For exactly ${formatOffset(fixedOffset)}, write ${formatOffset(fixedOffset)}.`;
}

function formatOffset(minutes) {
    const sign = minutes < 0 ? '-' : '+';
    const abs = Math.abs(minutes);
    return `UTC${sign}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`;
}

function cityOf(zoneName) {
    return zoneName.split('/').pop().replace(/_/g, ' ');
}

/**
 * The end of a range, on the start's date plus however many days chrono put between them.
 * An end that is still not after the start belongs to the next day ("11pm - 1am").
 */
function rangeEndOf(chronoResult, startWall) {
    const chronoStart = wallClockOf(chronoResult.start);
    const chronoEnd = wallClockOf(chronoResult.end);
    const daysApart = Math.round(
        (Date.UTC(chronoEnd.year, chronoEnd.month, chronoEnd.day)
            - Date.UTC(chronoStart.year, chronoStart.month, chronoStart.day)) / DAY_MS
    );

    const end = { ...chronoEnd, year: startWall.year, month: startWall.month, day: startWall.day + daysApart };
    if (wallMsOf(end) <= wallMsOf(startWall)) end.day += 1;

    return normalised(end);
}

/** Roll an overflowing day (32 January) into the right month and year. */
function normalised(wall) {
    const date = new Date(wallMsOf(wall));
    return {
        year: date.getUTCFullYear(), month: date.getUTCMonth(), day: date.getUTCDate(),
        hour: date.getUTCHours(), minute: date.getUTCMinutes(), second: date.getUTCSeconds(),
    };
}

module.exports = { parse };
