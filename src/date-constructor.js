/**
 * Date Constructor — turns a wall-clock time in a timezone into a UTC Date.
 * Uses Intl.DateTimeFormat for offsets, so daylight saving follows the browser's data.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * @param {number} month - 0-indexed, as in the Date constructor
 * @returns {Date} The instant at which clocks in the zone show the given time.
 *   A time repeated when clocks go back resolves to its first occurrence.
 *   A time skipped when clocks go forward resolves to the same amount of time after the change.
 */
function constructDateInTimezone(year, month, day, hour, minute, second, ianaZone) {
    const wallMs = Date.UTC(year, month, day, hour, minute, second);
    const formatter = new Intl.DateTimeFormat('en-US', {
        timeZone: ianaZone,
        year: 'numeric', month: 'numeric', day: 'numeric',
        hour: 'numeric', minute: 'numeric', second: 'numeric',
        hourCycle: 'h23'
    });

    // The zone's offset a day either side covers both sides of any clock change.
    const offsetBefore = offsetMsAt(formatter, wallMs - DAY_MS);
    const offsetAfter = offsetMsAt(formatter, wallMs + DAY_MS);
    const candidates = [wallMs - offsetBefore, wallMs - offsetAfter];

    const showsWallTime = (utcMs) => utcMs + offsetMsAt(formatter, utcMs) === wallMs;
    const matching = candidates.filter(showsWallTime);

    const isSkippedTime = matching.length === 0;
    return new Date(isSkippedTime ? wallMs - offsetBefore : Math.min(...matching));
}

function offsetMsAt(formatter, utcMs) {
    const parts = formatter.formatToParts(new Date(utcMs));
    const get = (type) => parseInt(parts.find(p => p.type === type).value, 10);
    const zoneWallMs = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
    return zoneWallMs - Math.floor(utcMs / 1000) * 1000;
}

module.exports = { constructDateInTimezone };
