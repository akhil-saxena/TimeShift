/**
 * The timezone catalogue: every zone the browser knows, with display names,
 * plus search. Loaded as a plain script in the extension and as a module in tests.
 */
(function (root) {
    'use strict';

    const isNode = typeof module !== 'undefined' && module.exports;
    const data = isNode ? require('./popup-data.js') : TimeShiftData;
    const format = isNode ? require('./popup-format.js') : root.TimeShiftFormat;

    const MAX_SEARCH_GROUPS = 30;

    const FALLBACK_ZONES = [
        'UTC', 'America/New_York', 'America/Chicago', 'America/Denver',
        'America/Los_Angeles', 'Europe/London', 'Europe/Paris', 'Europe/Berlin',
        'Asia/Tokyo', 'Asia/Shanghai', 'Asia/Kolkata', 'Asia/Dubai',
        'Australia/Sydney', 'Pacific/Auckland', 'Africa/Cairo', 'Africa/Lagos'
    ];

    const REGION_BY_PREFIX = {
        America: 'Americas', Europe: 'Europe', Asia: 'Asia', Africa: 'Africa',
        Australia: 'Australia/Oceania', Pacific: 'Pacific', Indian: 'Indian Ocean',
        Atlantic: 'Atlantic', Arctic: 'Arctic', Antarctica: 'Antarctica'
    };

    const zonesByName = new Map();
    let sortedZones = null;

    function timeZoneNamePart(zoneName, style, date = new Date(), locale = 'en-US') {
        const parts = new Intl.DateTimeFormat(locale, { timeZone: zoneName, timeZoneName: style })
            .formatToParts(date);
        return parts.find(p => p.type === 'timeZoneName')?.value || '';
    }

    function isOffsetOnly(abbreviation) {
        return /^(GMT|UTC)[+-]/.test(abbreviation);
    }

    /** American English names US zones (EST); British English names European ones (CET, BST). */
    function intlAbbreviation(zoneName, date) {
        const american = timeZoneNamePart(zoneName, 'short', date);
        if (!isOffsetOnly(american)) return american;
        const british = timeZoneNamePart(zoneName, 'short', date, 'en-GB');
        return isOffsetOnly(british) ? american : british;
    }

    /** The abbreviation in force at an instant, so summer and winter names are right. */
    function abbreviationAt(zoneName, date) {
        if (zoneName === 'UTC') return 'UTC';
        const abbreviation = data.ABBREVIATION_OVERRIDE[zoneName] || intlAbbreviation(zoneName, date);
        return abbreviation === 'GMT+0' ? 'GMT' : abbreviation;
    }

    function longNameAt(zoneName, date) {
        if (zoneName === 'UTC') return 'Coordinated Universal Time';
        return timeZoneNamePart(zoneName, 'long', date);
    }

    function cityOf(zoneName) {
        return data.CITY_DISPLAY_OVERRIDE[zoneName] || zoneName.split('/').pop().replace(/_/g, ' ');
    }

    function regionOf(zoneName) {
        if (zoneName === 'UTC') return 'UTC';
        return REGION_BY_PREFIX[zoneName.split('/')[0]] || 'Other';
    }

    function buildZone(zoneName) {
        const city = cityOf(zoneName);
        const region = regionOf(zoneName);
        const now = new Date();
        const longName = longNameAt(zoneName, now);
        const abbreviation = abbreviationAt(zoneName, now);
        const offsetMinutes = format.offsetMinutes(zoneName);
        const offsetString = format.formatOffset(offsetMinutes);
        const aliases = data.CITY_ALIASES[zoneName] || '';

        return {
            name: zoneName, city, region, longName, abbreviation, offsetMinutes, offsetString, aliases,
            searchText: [zoneName, city, region, longName, abbreviation, offsetString, aliases].join(' ').toLowerCase()
        };
    }

    function browserZoneNames() {
        let names;
        try {
            names = Intl.supportedValuesOf('timeZone');
        } catch {
            names = FALLBACK_ZONES;
        }
        return names.includes('UTC') ? names : ['UTC', ...names];
    }

    function compareForBrowsing(a, b) {
        const byRegion = data.REGION_ORDER.indexOf(a.region) - data.REGION_ORDER.indexOf(b.region);
        return byRegion || a.offsetMinutes - b.offsetMinutes || a.city.localeCompare(b.city);
    }

    function all() {
        if (sortedZones) return sortedZones;
        sortedZones = [];
        for (const name of browserZoneNames()) {
            try {
                const zone = buildZone(name);
                zonesByName.set(name, zone);
                sortedZones.push(zone);
            } catch {
                // The browser listed a zone it cannot format: leave it out.
            }
        }
        sortedZones.sort(compareForBrowsing);
        return sortedZones;
    }

    /** A zone by IANA name, including names the browser does not list (such as Asia/Kolkata in Chrome). */
    function get(zoneName) {
        if (!zoneName) return null;
        all();
        if (!zonesByName.has(zoneName)) {
            try {
                zonesByName.set(zoneName, buildZone(zoneName));
            } catch {
                return null;
            }
        }
        return zonesByName.get(zoneName);
    }

    function detectHome() {
        try {
            const detected = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
            return data.LEGACY_TIMEZONE_MAP[detected] || detected;
        } catch {
            return 'UTC';
        }
    }

    function label(zone) {
        return `${zone.abbreviation} \u00B7 ${zone.city}`;
    }

    function zonesOfMatchingCountries(query) {
        const names = new Set();
        for (const [country, zoneNames] of Object.entries(data.COUNTRY_SEARCH_MAP)) {
            if (country.includes(query)) zoneNames.forEach(name => names.add(name));
        }
        return names;
    }

    function isWellKnown(zone) {
        return zone.aliases ? 1 : 0;
    }

    /** Lower is a better match. */
    function relevance(zone, query, countryZones) {
        const city = zone.city.toLowerCase();
        const aliasWords = zone.aliases.split(/\s+/);

        if (city === query) return 1;
        if (aliasWords.includes(query)) return 2;
        if (zone.abbreviation.toLowerCase() === query) return 3;
        if (countryZones.has(zone.name)) return 4;
        if (city.startsWith(query)) return 10;
        if (aliasWords.some(word => word.startsWith(query))) return 11;
        if (city.includes(query) || zone.aliases.includes(query)) return 20;
        if (zone.name.toLowerCase().includes(query)) return 30;
        return 50;
    }

    /** Zones that share an offset and a name are one result with the rest folded under it. */
    function groupSameTime(zones) {
        const groups = new Map();
        for (const zone of zones) {
            const key = `${zone.offsetMinutes}|${zone.longName}`;
            if (groups.has(key)) {
                groups.get(key).others.push(zone);
            } else {
                groups.set(key, { primary: zone, others: [] });
            }
        }
        return [...groups.values()];
    }

    /** Best matches first, as groups of { primary, others }. */
    function search(rawQuery) {
        const query = rawQuery.toLowerCase().trim();
        if (!query) return [];

        const countryZones = zonesOfMatchingCountries(query);
        const matches = all()
            .filter(zone => zone.searchText.includes(query) || countryZones.has(zone.name))
            .map(zone => ({ zone, score: relevance(zone, query, countryZones) }))
            .sort((a, b) => a.score - b.score || isWellKnown(b.zone) - isWellKnown(a.zone) || a.zone.city.localeCompare(b.zone.city))
            .map(match => match.zone);

        return groupSameTime(matches).slice(0, MAX_SEARCH_GROUPS);
    }

    /** Every zone, as [{ region, zones }] in browsing order. */
    function byRegion() {
        const regions = [];
        for (const zone of all()) {
            const last = regions[regions.length - 1];
            if (last && last.region === zone.region) {
                last.zones.push(zone);
            } else {
                regions.push({ region: zone.region, zones: [zone] });
            }
        }
        return regions;
    }

    const api = { all, get, detectHome, label, search, byRegion, abbreviationAt, longNameAt };

    if (isNode) {
        module.exports = api;
    } else {
        root.TimeShiftZones = api;
    }
})(typeof self !== 'undefined' ? self : this);
