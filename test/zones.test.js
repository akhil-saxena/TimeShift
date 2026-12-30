const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const Zones = require('../zones.js');

const WINTER = new Date('2026-01-15T12:00:00Z');
const SUMMER = new Date('2026-07-15T12:00:00Z');
const firstResult = (query) => Zones.search(query)[0]?.primary.name;

describe('zones', () => {
    describe('all', () => {
        it('lists every zone once, with UTC first', () => {
            const zones = Zones.all();
            assert.ok(zones.length > 300);
            assert.equal(zones[0].name, 'UTC');
            assert.equal(new Set(zones.map(z => z.name)).size, zones.length);
        });
    });

    describe('get', () => {
        it('describes a zone', () => {
            const zone = Zones.get('Asia/Tokyo');
            assert.equal(zone.city, 'Tokyo');
            assert.equal(zone.abbreviation, 'JST');
            assert.equal(zone.offsetString, 'UTC+09:00');
            assert.equal(zone.region, 'Asia');
        });

        it('resolves modern names the runtime may not list', () => {
            assert.equal(Zones.get('Asia/Kolkata').city, 'Kolkata');
        });

        it('returns null for nothing or nonsense', () => {
            assert.equal(Zones.get(null), null);
            assert.equal(Zones.get('Not/AZone'), null);
        });
    });

    describe('abbreviationAt', () => {
        it('follows daylight saving', () => {
            assert.equal(Zones.abbreviationAt('America/New_York', WINTER), 'EST');
            assert.equal(Zones.abbreviationAt('America/New_York', SUMMER), 'EDT');
        });

        it('names European zones instead of showing an offset', () => {
            assert.equal(Zones.abbreviationAt('Europe/Paris', WINTER), 'CET');
            assert.equal(Zones.abbreviationAt('Europe/Paris', SUMMER), 'CEST');
            assert.equal(Zones.abbreviationAt('Europe/London', WINTER), 'GMT');
            assert.equal(Zones.abbreviationAt('Europe/London', SUMMER), 'BST');
        });
    });

    describe('search', () => {
        it('finds a city by name, alias, country and abbreviation', () => {
            assert.equal(firstResult('tokyo'), 'Asia/Tokyo');
            assert.equal(firstResult('nyc'), 'America/New_York');
            assert.equal(firstResult('japan'), 'Asia/Tokyo');
            assert.equal(firstResult('jst'), 'Asia/Tokyo');
        });

        it('ignores case and surrounding spaces', () => {
            assert.equal(firstResult('  TOKYO '), 'Asia/Tokyo');
        });

        it('folds zones that share a time under one result', () => {
            const group = Zones.search('new york')[0];
            assert.equal(group.primary.name, 'America/New_York');
            assert.ok(Array.isArray(group.others));
        });

        it('returns nothing for an empty or unmatched query', () => {
            assert.deepEqual(Zones.search(''), []);
            assert.deepEqual(Zones.search('zzzzqqq'), []);
        });
    });

    describe('byRegion', () => {
        it('groups zones by region in browsing order', () => {
            const regions = Zones.byRegion().map(r => r.region);
            assert.deepEqual(regions.slice(0, 3), ['UTC', 'Americas', 'Europe']);
        });
    });
});
