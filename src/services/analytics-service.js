const pool = require('../config/db');
const {
    ANALYTICS_PERIODS,
    ANALYTICS_DATA_SOURCES,
    ANALYTICS_GRANULARITIES,
    PERIOD_LOOKBACK_DAYS,
    GRANULARITY_BY_PERIOD,
    DEFAULT_TOP_MENUS_LIMIT,
    WIB_TIMEZONE,
    DAY_NAMES_ID,
    WEEK_DAY_ORDER,
} = require('../constants/analytics');
const { ORDER_STATUSES } = require('../constants/order');
const { getWibDateString, shiftIsoDate, diffIsoDaysInclusive } = require('../utils/wib-date');

const TREND_BUCKET_EXPRESSION = Object.freeze({
    [ANALYTICS_GRANULARITIES.DAY]: `TO_CHAR(o.created_at AT TIME ZONE '${WIB_TIMEZONE}', 'YYYY-MM-DD')`,
    [ANALYTICS_GRANULARITIES.WEEK]: `TO_CHAR(o.created_at AT TIME ZONE '${WIB_TIMEZONE}', 'IYYY-"W"IW')`,
    [ANALYTICS_GRANULARITIES.MONTH]: `TO_CHAR(o.created_at AT TIME ZONE '${WIB_TIMEZONE}', 'YYYY-MM')`,
    [ANALYTICS_GRANULARITIES.YEAR]: `TO_CHAR(o.created_at AT TIME ZONE '${WIB_TIMEZONE}', 'YYYY')`,
});

function resolveDefaultGranularity(period, startDate, endDate, explicitGranularity) {
    if (explicitGranularity) {
        return explicitGranularity;
    }

    if (period !== 'custom') {
        return GRANULARITY_BY_PERIOD[period] || ANALYTICS_GRANULARITIES.MONTH;
    }

    if (startDate && endDate) {
        const spanDays = diffIsoDaysInclusive(startDate, endDate);
        if (spanDays <= 62) {
            return ANALYTICS_GRANULARITIES.DAY;
        }
        if (spanDays <= 730) {
            return ANALYTICS_GRANULARITIES.MONTH;
        }
        return ANALYTICS_GRANULARITIES.YEAR;
    }

    return ANALYTICS_GRANULARITIES.MONTH;
}

/**
 * Menormalkan filter periode, tanggal kustom WIB, sumber data, dan granularity.
 */
function resolveAnalyticsFilter(filters = {}, now = new Date()) {
    const hasCustomRange = Boolean(filters.start_date || filters.end_date);
    let period = filters.period || ANALYTICS_PERIODS.ALL;
    let startDate = null;
    let endDate = null;

    if (hasCustomRange) {
        period = 'custom';
        startDate = filters.start_date || null;
        endDate = filters.end_date || null;
    } else if (period !== ANALYTICS_PERIODS.ALL) {
        const lookbackDays = PERIOD_LOOKBACK_DAYS[period];
        endDate = getWibDateString(now);
        startDate = shiftIsoDate(endDate, -(lookbackDays - 1));
    }

    const dataSource = filters.data_source || ANALYTICS_DATA_SOURCES.ALL;
    const granularity = resolveDefaultGranularity(period, startDate, endDate, filters.granularity);

    return {
        period,
        start_date: startDate,
        end_date: endDate,
        data_source: dataSource,
        granularity,
    };
}

/**
 * Membangun klausa WHERE berparameter untuk query tabel orders dengan rentang tanggal WIB.
 */
function buildOrderWhereClause(resolvedFilter, { alias = 'o', onlyCompleted = false } = {}) {
    const conditions = [];
    const values = [];

    if (onlyCompleted) {
        values.push(ORDER_STATUSES.SELESAI);
        conditions.push(`${alias}.order_status = $${values.length}`);
    }

    if (resolvedFilter.data_source !== ANALYTICS_DATA_SOURCES.ALL) {
        values.push(resolvedFilter.data_source);
        conditions.push(`${alias}.data_source = $${values.length}`);
    }

    if (resolvedFilter.start_date) {
        values.push(resolvedFilter.start_date);
        conditions.push(
            `${alias}.created_at >= ($${values.length}::date::timestamp AT TIME ZONE '${WIB_TIMEZONE}')`,
        );
    }

    if (resolvedFilter.end_date) {
        values.push(resolvedFilter.end_date);
        conditions.push(
            `${alias}.created_at < (($${values.length}::date + 1)::timestamp AT TIME ZONE '${WIB_TIMEZONE}')`,
        );
    }

    return {
        conditions,
        values,
        whereSql: conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '',
    };
}

function formatHourLabel(hour) {
    return `${String(hour).padStart(2, '0')}:00`;
}

function findPeakEntry(entries) {
    let best = null;
    for (const entry of entries) {
        if (entry.orders <= 0) {
            continue;
        }
        if (
            !best ||
            entry.orders > best.orders ||
            (entry.orders === best.orders && entry.revenue > best.revenue)
        ) {
            best = entry;
        }
    }
    return best;
}

/**
 * Mengambil ringkasan performa penjualan, breakdown metode bayar, dan trend waktu WIB.
 */
async function getAnalyticsSummary(filters = {}) {
    const resolvedFilter = resolveAnalyticsFilter(filters);
    const allOrdersWhere = buildOrderWhereClause(resolvedFilter, { onlyCompleted: false });
    const completedWhere = buildOrderWhereClause(resolvedFilter, { onlyCompleted: true });
    const bucketExpr = TREND_BUCKET_EXPRESSION[resolvedFilter.granularity];

    const [totalsRes, itemsRes, breakdownRes, trendRes] = await Promise.all([
        pool.query(
            `SELECT
                COALESCE(SUM(CASE WHEN o.order_status = '${ORDER_STATUSES.SELESAI}' THEN o.total_amount ELSE 0 END), 0)::bigint AS total_revenue,
                COUNT(*) FILTER (WHERE o.order_status = '${ORDER_STATUSES.SELESAI}')::int AS completed_orders,
                COUNT(*) FILTER (WHERE o.order_status = '${ORDER_STATUSES.DIBATALKAN}')::int AS cancelled_orders
             FROM orders o
             ${allOrdersWhere.whereSql}`,
            allOrdersWhere.values,
        ),
        pool.query(
            `SELECT COALESCE(SUM(oi.quantity), 0)::int AS total_items_sold
             FROM order_items oi
             INNER JOIN orders o ON o.id = oi.order_id
             ${completedWhere.whereSql}`,
            completedWhere.values,
        ),
        pool.query(
            `SELECT
                CASE
                    WHEN o.payment_method IN ('kasir', 'tunai') THEN 'kasir'
                    WHEN o.payment_method IN ('midtrans', 'qris') THEN 'midtrans'
                    ELSE o.payment_method
                END AS payment_method,
                COUNT(*)::int AS orders,
                COALESCE(SUM(o.total_amount), 0)::bigint AS revenue
             FROM orders o
             ${completedWhere.whereSql}
             GROUP BY 1
             ORDER BY revenue DESC, payment_method ASC`,
            completedWhere.values,
        ),
        pool.query(
            `SELECT
                ${bucketExpr} AS bucket,
                COUNT(*)::int AS completed_orders,
                COALESCE(SUM(o.total_amount), 0)::bigint AS revenue
             FROM orders o
             ${completedWhere.whereSql}
             GROUP BY 1
             ORDER BY bucket ASC`,
            completedWhere.values,
        ),
    ]);

    const totalsRow = totalsRes.rows[0] || {};
    const itemsRow = itemsRes.rows[0] || {};

    const totalRevenue = Number(totalsRow.total_revenue ?? 0);
    const completedOrders = Number(totalsRow.completed_orders ?? 0);
    const cancelledOrders = Number(totalsRow.cancelled_orders ?? 0);
    const totalItemsSold = Number(itemsRow.total_items_sold ?? 0);
    const averageOrderValue = completedOrders > 0 ? Math.round(totalRevenue / completedOrders) : 0;

    return {
        filter: resolvedFilter,
        summary: {
            total_revenue: totalRevenue,
            completed_orders: completedOrders,
            cancelled_orders: cancelledOrders,
            average_order_value: averageOrderValue,
            total_items_sold: totalItemsSold,
        },
        payment_breakdown: breakdownRes.rows.map((row) => ({
            payment_method: row.payment_method,
            orders: Number(row.orders ?? 0),
            revenue: Number(row.revenue ?? 0),
        })),
        trend: trendRes.rows.map((row) => ({
            bucket: row.bucket,
            completed_orders: Number(row.completed_orders ?? 0),
            revenue: Number(row.revenue ?? 0),
        })),
    };
}

/**
 * Mengambil daftar menu terlaris berdasarkan jumlah porsi terjual & omzet dari pesanan selesai.
 */
async function getTopMenus(filters = {}) {
    const resolvedFilter = resolveAnalyticsFilter(filters);
    const limit = filters.limit ?? DEFAULT_TOP_MENUS_LIMIT;
    const { conditions, values } = buildOrderWhereClause(resolvedFilter, { onlyCompleted: true });

    if (Array.isArray(filters.category) && filters.category.length > 0) {
        values.push(filters.category);
        conditions.push(`m.category = ANY($${values.length}::text[])`);
    }

    values.push(limit);
    const limitPlaceholder = `$${values.length}`;

    const result = await pool.query(
        `SELECT
            oi.menu_id,
            m.menu_code,
            COALESCE(m.name, oi.menu_name) AS menu_name,
            m.category,
            COALESCE(SUM(oi.quantity), 0)::int AS qty_sold,
            COALESCE(SUM(oi.subtotal), 0)::bigint AS revenue
         FROM order_items oi
         INNER JOIN orders o ON o.id = oi.order_id
         LEFT JOIN menus m ON m.id = oi.menu_id
         WHERE ${conditions.join(' AND ')}
         GROUP BY oi.menu_id, m.menu_code, COALESCE(m.name, oi.menu_name), m.category
         ORDER BY qty_sold DESC, revenue DESC, menu_name ASC
         LIMIT ${limitPlaceholder}`,
        values,
    );

    return {
        items: result.rows.map((row) => ({
            menu_id: row.menu_id ?? null,
            menu_code: row.menu_code ?? null,
            menu_name: row.menu_name,
            category: row.category ?? null,
            qty_sold: Number(row.qty_sold ?? 0),
            revenue: Number(row.revenue ?? 0),
        })),
    };
}

/**
 * Mengambil distribusi jam ramai (00-23 WIB) dan hari ramai (Senin-Minggu) dari pesanan selesai.
 */
async function getBusyHours(filters = {}) {
    const resolvedFilter = resolveAnalyticsFilter(filters);
    const completedWhere = buildOrderWhereClause(resolvedFilter, { onlyCompleted: true });

    const [hourlyRes, dailyRes] = await Promise.all([
        pool.query(
            `SELECT
                EXTRACT(HOUR FROM (o.created_at AT TIME ZONE '${WIB_TIMEZONE}'))::int AS hour,
                COUNT(*)::int AS orders,
                COALESCE(SUM(o.total_amount), 0)::bigint AS revenue
             FROM orders o
             ${completedWhere.whereSql}
             GROUP BY 1
             ORDER BY hour ASC`,
            completedWhere.values,
        ),
        pool.query(
            `SELECT
                EXTRACT(DOW FROM (o.created_at AT TIME ZONE '${WIB_TIMEZONE}'))::int AS day_of_week,
                COUNT(*)::int AS orders,
                COALESCE(SUM(o.total_amount), 0)::bigint AS revenue
             FROM orders o
             ${completedWhere.whereSql}
             GROUP BY 1
             ORDER BY day_of_week ASC`,
            completedWhere.values,
        ),
    ]);

    const hourlyMap = new Map(
        hourlyRes.rows.map((row) => [
            Number(row.hour),
            { orders: Number(row.orders ?? 0), revenue: Number(row.revenue ?? 0) },
        ]),
    );

    const dailyMap = new Map(
        dailyRes.rows.map((row) => [
            Number(row.day_of_week),
            { orders: Number(row.orders ?? 0), revenue: Number(row.revenue ?? 0) },
        ]),
    );

    const hourly = Array.from({ length: 24 }, (_, hour) => {
        const stats = hourlyMap.get(hour);
        return {
            hour,
            label: formatHourLabel(hour),
            orders: stats?.orders ?? 0,
            revenue: stats?.revenue ?? 0,
        };
    });

    const daily = WEEK_DAY_ORDER.map((dayOfWeek) => {
        const stats = dailyMap.get(dayOfWeek);
        return {
            day_of_week: dayOfWeek,
            day_name: DAY_NAMES_ID[dayOfWeek],
            orders: stats?.orders ?? 0,
            revenue: stats?.revenue ?? 0,
        };
    });

    const peakHourEntry = findPeakEntry(hourly);
    const peakDayEntry = findPeakEntry(daily);

    return {
        peak_hour: peakHourEntry
            ? {
                  hour: peakHourEntry.hour,
                  label: peakHourEntry.label,
                  orders: peakHourEntry.orders,
              }
            : null,
        peak_day: peakDayEntry
            ? {
                  day_of_week: peakDayEntry.day_of_week,
                  day_name: peakDayEntry.day_name,
                  orders: peakDayEntry.orders,
              }
            : null,
        hourly,
        daily,
    };
}

module.exports = {
    resolveAnalyticsFilter,
    getAnalyticsSummary,
    getTopMenus,
    getBusyHours,
};
