const ANALYTICS_PERIODS = Object.freeze({
    WEEK: 'week',
    MONTH: 'month',
    YEAR: 'year',
    ALL: 'all',
});

const VALID_ANALYTICS_PERIODS = Object.freeze(Object.values(ANALYTICS_PERIODS));

const ANALYTICS_DATA_SOURCES = Object.freeze({
    ALL: 'all',
    LIVE: 'live',
    SINTETIS: 'sintetis',
});

const VALID_ANALYTICS_DATA_SOURCES = Object.freeze(Object.values(ANALYTICS_DATA_SOURCES));

const ANALYTICS_GRANULARITIES = Object.freeze({
    DAY: 'day',
    WEEK: 'week',
    MONTH: 'month',
    YEAR: 'year',
});

const VALID_ANALYTICS_GRANULARITIES = Object.freeze(Object.values(ANALYTICS_GRANULARITIES));

const PERIOD_LOOKBACK_DAYS = Object.freeze({
    [ANALYTICS_PERIODS.WEEK]: 7,
    [ANALYTICS_PERIODS.MONTH]: 30,
    [ANALYTICS_PERIODS.YEAR]: 365,
});

const GRANULARITY_BY_PERIOD = Object.freeze({
    [ANALYTICS_PERIODS.WEEK]: ANALYTICS_GRANULARITIES.DAY,
    [ANALYTICS_PERIODS.MONTH]: ANALYTICS_GRANULARITIES.DAY,
    [ANALYTICS_PERIODS.YEAR]: ANALYTICS_GRANULARITIES.MONTH,
    [ANALYTICS_PERIODS.ALL]: ANALYTICS_GRANULARITIES.MONTH,
});

const DEFAULT_TOP_MENUS_LIMIT = 10;
const MAX_TOP_MENUS_LIMIT = 50;
const WIB_TIMEZONE = 'Asia/Jakarta';

const DAY_NAMES_ID = Object.freeze({
    0: 'Minggu',
    1: 'Senin',
    2: 'Selasa',
    3: 'Rabu',
    4: 'Kamis',
    5: 'Jumat',
    6: 'Sabtu',
});

// Urutan grafik mingguan standar Indonesia: Senin (1) s.d. Minggu (0)
const WEEK_DAY_ORDER = Object.freeze([1, 2, 3, 4, 5, 6, 0]);

module.exports = {
    ANALYTICS_PERIODS,
    VALID_ANALYTICS_PERIODS,
    ANALYTICS_DATA_SOURCES,
    VALID_ANALYTICS_DATA_SOURCES,
    ANALYTICS_GRANULARITIES,
    VALID_ANALYTICS_GRANULARITIES,
    PERIOD_LOOKBACK_DAYS,
    GRANULARITY_BY_PERIOD,
    DEFAULT_TOP_MENUS_LIMIT,
    MAX_TOP_MENUS_LIMIT,
    WIB_TIMEZONE,
    DAY_NAMES_ID,
    WEEK_DAY_ORDER,
};
