const pool = require('../config/db');
const aiGateway = require('../config/ai-client');
const menuService = require('./menu-service');
const analyticsService = require('./analytics-service');
const AppError = require('../utils/app-error');
const { ORDER_STATUSES } = require('../constants/order');
const { DAY_NAMES_ID, WEEK_DAY_ORDER } = require('../constants/analytics');
const {
    AI_HORIZONS,
    HORIZON_MONTH_MULTIPLIER,
    AI_FALLBACK_REASONS,
    VALID_FALLBACK_REASONS,
    CROWD_LEVELS,
    VALID_CROWD_LEVELS,
    PREDICTION_NOTE,
    DEFAULT_PREDICTION_LIMIT,
    DEFAULT_HISTORY_PAGE,
    DEFAULT_HISTORY_LIMIT,
} = require('../constants/ai');

const FALLBACK_REASON_OPENERS = Object.freeze({
    [AI_FALLBACK_REASONS.TIMEOUT]:
        'Maaf, Asisten Menu AI sedang membutuhkan waktu terlalu lama untuk merespons.',
    [AI_FALLBACK_REASONS.RATE_LIMITED]:
        'Maaf, layanan Asisten Menu AI sedang sibuk karena batas permintaan tercapai.',
    [AI_FALLBACK_REASONS.UNAVAILABLE]:
        'Maaf, layanan Asisten Menu AI sedang tidak dapat dihubungi saat ini.',
});

const DRINK_CATEGORIES = new Set(['Wedang/Minuman', 'Minuman', 'Kopi']);

function toIsoOrNull(value) {
    if (!value) {
        return null;
    }
    return value instanceof Date ? value.toISOString() : value;
}

function normalizeFallbackReason(reason, defaultReason = AI_FALLBACK_REASONS.UNAVAILABLE) {
    if (typeof reason === 'string' && VALID_FALLBACK_REASONS.includes(reason)) {
        return reason;
    }
    return defaultReason;
}

function formatRupiah(amount) {
    return `Rp${Number(amount || 0).toLocaleString('id-ID')}`;
}

function roundMetric(value) {
    const num = Number(value);
    if (!Number.isFinite(num)) {
        return 0;
    }
    return Math.max(0, Math.round(num * 100) / 100);
}

function formatMenuForAiService(menu) {
    const tags = [];
    if (menu.is_best_seller) tags.push('best_seller');
    if (menu.is_group_friendly) tags.push('group_friendly');
    if (menu.is_addon) tags.push('addon');

    return {
        id: menu.id,
        name: menu.name,
        category: menu.category,
        price: Number(menu.price),
        is_available: Boolean(menu.is_available),
        portions: Number(menu.portions || 1),
        sold_count: Number(menu.sold_count || 0),
        is_addon: Boolean(menu.is_addon),
        spicy_level: menu.spicy_level || '',
        description: menu.description || '',
        portion_weight: menu.portion_weight || '',
        tags,
    };
}

function formatHourLabel(hour) {
    return `${String(hour).padStart(2, '0')}:00`;
}

function classifyCrowdLevel(predictedOrders, maxOrders) {
    if (!Number.isFinite(predictedOrders) || predictedOrders <= 0 || maxOrders <= 0) {
        return CROWD_LEVELS.QUIET;
    }
    const ratio = predictedOrders / maxOrders;
    if (ratio >= 0.7) {
        return CROWD_LEVELS.BUSY;
    }
    if (ratio >= 0.35) {
        return CROWD_LEVELS.NORMAL;
    }
    return CROWD_LEVELS.QUIET;
}

function normalizeCrowdLevel(rawLevel, predictedOrders, maxOrders) {
    if (typeof rawLevel === 'string') {
        const lower = rawLevel.trim().toLowerCase();
        if (VALID_CROWD_LEVELS.includes(lower)) {
            return lower;
        }
    }
    return classifyCrowdLevel(predictedOrders, maxOrders);
}

/**
 * Membangun indeks pencarian menu (UUID, menu_code, slug, nama) untuk validasi output AI.
 */
function buildMenuCatalogIndex(menus) {
    const byId = new Map();
    const byCode = new Map();
    const bySlug = new Map();
    const byName = new Map();

    for (const menu of menus) {
        if (menu.id) {
            byId.set(String(menu.id).toLowerCase(), menu);
        }
        if (menu.menu_code) {
            byCode.set(String(menu.menu_code).trim().toUpperCase(), menu);
        }
        if (menu.slug) {
            bySlug.set(String(menu.slug).trim().toLowerCase(), menu);
        }
        if (menu.name) {
            byName.set(String(menu.name).trim().toLowerCase(), menu);
        }
    }

    return { byId, byCode, bySlug, byName };
}

function findMenuInIndex(index, rawItem) {
    if (!rawItem || typeof rawItem !== 'object') {
        return null;
    }

    const idCandidate = rawItem.menu_id || rawItem.id;
    if (typeof idCandidate === 'string' && idCandidate.trim()) {
        const found = index.byId.get(idCandidate.trim().toLowerCase());
        if (found) return found;
    }

    if (typeof rawItem.menu_code === 'string' && rawItem.menu_code.trim()) {
        const found = index.byCode.get(rawItem.menu_code.trim().toUpperCase());
        if (found) return found;
    }

    if (typeof rawItem.slug === 'string' && rawItem.slug.trim()) {
        const found = index.bySlug.get(rawItem.slug.trim().toLowerCase());
        if (found) return found;
    }

    const nameCandidate = rawItem.menu_name || rawItem.name;
    if (typeof nameCandidate === 'string' && nameCandidate.trim()) {
        const found = index.byName.get(nameCandidate.trim().toLowerCase());
        if (found) return found;
    }

    return null;
}

async function validateOptionalTable(tableId) {
    if (!tableId) {
        return null;
    }

    const res = await pool.query('SELECT id, is_active FROM tables WHERE id = $1 LIMIT 1', [
        tableId,
    ]);
    if (res.rows.length === 0) {
        throw new AppError('Meja tidak ditemukan.', 404);
    }
    if (!res.rows[0].is_active) {
        throw new AppError('Meja sedang tidak aktif.', 400);
    }
    return res.rows[0].id;
}

function normalizeRecommendedItems(rawItems, availableMenuIndex) {
    const mergedMap = new Map();

    for (const rawItem of rawItems || []) {
        const menu = findMenuInIndex(availableMenuIndex, rawItem);
        if (!menu || !menu.is_available) {
            continue;
        }

        const parsedQty = Number(rawItem.quantity);
        const quantity =
            Number.isFinite(parsedQty) && parsedQty >= 1
                ? Math.min(Math.trunc(parsedQty), 100)
                : 1;
        const unitPrice = Number(menu.price);
        const rawReason = typeof rawItem.reason === 'string' ? rawItem.reason.trim() : '';

        const existing = mergedMap.get(menu.id);
        if (existing) {
            existing.quantity = Math.min(existing.quantity + quantity, 100);
            existing.subtotal = existing.unit_price * existing.quantity;
            if (!existing.reason && rawReason) {
                existing.reason = rawReason;
            }
            continue;
        }

        mergedMap.set(menu.id, {
            menu_id: menu.id,
            menu_name: menu.name,
            category: menu.category,
            unit_price: unitPrice,
            quantity,
            subtotal: unitPrice * quantity,
            reason: rawReason || 'Rekomendasi Asisten Menu AI',
        });
    }

    const items = Array.from(mergedMap.values());
    const estimatedTotal = items.reduce((sum, item) => sum + item.subtotal, 0);

    return { items, estimatedTotal };
}

function filterCandidateMenus(availableMenus, { prompt = '', preferences = [], excluded = [] }) {
    const excludedTerms = excluded.map((term) => term.toLowerCase());
    const lowerPrompt = prompt.toLowerCase();
    const avoidSpicy =
        excludedTerms.some((term) => term.includes('pedas') || term.includes('sambal')) ||
        /(tidak|gak|nggak|tanpa|anti)\s+pedas/.test(lowerPrompt);

    const filtered = availableMenus.filter((menu) => {
        if (avoidSpicy && menu.spicy_level === 'Pedas') {
            return false;
        }
        const haystack = `${menu.name} ${menu.category} ${menu.description || ''}`.toLowerCase();
        for (const term of excludedTerms) {
            if (term === 'pedas') continue;
            if (haystack.includes(term)) {
                return false;
            }
        }
        return true;
    });

    const poolMenus = filtered.length > 0 ? filtered : availableMenus;
    const prefTerms = preferences.map((term) => term.toLowerCase());
    const prefersWarm =
        prefTerms.some((t) => t.includes('hangat') || t.includes('wedang')) ||
        lowerPrompt.includes('hangat');
    const prefersHeavy =
        prefTerms.some((t) => t.includes('kenyang') || t.includes('berat')) ||
        lowerPrompt.includes('kenyang');

    // Beri skor preferensi tanpa menggeser jauh urutan popularitas DB
    return [...poolMenus].sort((a, b) => {
        let scoreA = a.sold_count;
        let scoreB = b.sold_count;
        if (prefersWarm) {
            if (a.category === 'Wedang/Minuman' || a.category === 'Kopi') scoreA += 500;
            if (b.category === 'Wedang/Minuman' || b.category === 'Kopi') scoreB += 500;
        }
        if (prefersHeavy) {
            if (a.portion_weight === 'Berat') scoreA += 500;
            if (b.portion_weight === 'Berat') scoreB += 500;
        }
        if (scoreB !== scoreA) {
            return scoreB - scoreA;
        }
        return a.price - b.price;
    });
}

function createFallbackItem(menu, quantity, reason) {
    const unitPrice = Number(menu.price);
    return {
        menu_id: menu.id,
        menu_name: menu.name,
        category: menu.category,
        unit_price: unitPrice,
        quantity,
        subtotal: unitPrice * quantity,
        reason,
    };
}

function buildAssistantFallback({ availableMenus, input, fallbackReason }) {
    const opener =
        FALLBACK_REASON_OPENERS[fallbackReason] || FALLBACK_REASON_OPENERS.ai_unavailable;

    if (!Array.isArray(availableMenus) || availableMenus.length === 0) {
        return {
            reply: `${opener} Saat ini belum ada menu tersedia yang dapat direkomendasikan.`,
            recommended_items: [],
            estimated_total: 0,
        };
    }

    const candidates = filterCandidateMenus(availableMenus, input);
    const peopleCount = input.people || 1;
    const budget = typeof input.budget === 'number' ? input.budget : null;

    const mainDish =
        candidates.find((m) => m.category === 'Makanan' && m.portion_weight === 'Berat') ||
        candidates.find((m) => m.category === 'Makanan') ||
        null;
    const beverage = candidates.find((m) => DRINK_CATEGORIES.has(m.category)) || null;
    const snack = candidates.find((m) => m.category === 'Snack') || null;

    const selected = [];
    if (mainDish) {
        selected.push(
            createFallbackItem(mainDish, peopleCount, 'Menu makanan terlaris yang tersedia'),
        );
    }
    if (beverage) {
        selected.push(
            createFallbackItem(beverage, peopleCount, 'Menu minuman terlaris yang tersedia'),
        );
    }
    if (snack && (peopleCount >= 2 || selected.length === 0)) {
        selected.push(createFallbackItem(snack, 1, 'Camilan pelengkap terlaris'));
    }

    if (selected.length === 0) {
        selected.push(createFallbackItem(candidates[0], 1, 'Menu terlaris yang tersedia'));
    }

    let finalItems = selected;
    if (budget !== null) {
        const calcTotal = (list) => list.reduce((sum, item) => sum + item.subtotal, 0);

        // Jika melebihi anggaran, turunkan porsi atau pilih menu termurah yang muat anggaran
        if (calcTotal(finalItems) > budget) {
            const withoutSnack = finalItems.filter((item) => item.category !== 'Snack');
            if (withoutSnack.length > 0) {
                finalItems = withoutSnack;
            }
        }
        if (calcTotal(finalItems) > budget) {
            finalItems = finalItems.map((item) => ({
                ...item,
                quantity: 1,
                subtotal: item.unit_price,
            }));
        }
        if (calcTotal(finalItems) > budget) {
            const affordable = [...candidates]
                .filter((m) => m.price <= budget)
                .sort((a, b) => b.sold_count - a.sold_count);
            if (affordable.length > 0) {
                const chosen = affordable[0];
                const qty = Math.min(peopleCount, Math.max(1, Math.floor(budget / chosen.price)));
                finalItems = [
                    createFallbackItem(chosen, qty, 'Menu terlaris yang sesuai anggaran'),
                ];
            } else {
                finalItems = [];
            }
        }
    }

    const estimatedTotal = finalItems.reduce((sum, item) => sum + item.subtotal, 0);
    if (finalItems.length === 0) {
        return {
            reply: `${opener} Belum ada menu tersedia yang sesuai dengan anggaran ${formatRupiah(budget)}.`,
            recommended_items: [],
            estimated_total: 0,
        };
    }

    const summaryList = finalItems.map((item) => `${item.menu_name} x${item.quantity}`).join(', ');
    return {
        reply: `${opener} Sebagai gantinya, berikut rekomendasi paket menu terlaris yang tersedia saat ini (estimasi total ${formatRupiah(estimatedTotal)}): ${summaryList}.`,
        recommended_items: finalItems,
        estimated_total: estimatedTotal,
    };
}

async function saveAssistantHistory(entry) {
    const result = await pool.query(
        `INSERT INTO assistant_history (
            table_id,
            prompt,
            people,
            budget,
            preferences,
            excluded,
            reply,
            recommended_items,
            estimated_total,
            is_fallback,
            is_off_topic,
            latency_ms
         )
         VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7, $8::jsonb, $9, $10, $11, $12)
         RETURNING id, created_at`,
        [
            entry.table_id ?? null,
            entry.prompt,
            entry.people ?? null,
            entry.budget ?? null,
            JSON.stringify(entry.preferences || []),
            JSON.stringify(entry.excluded || []),
            entry.reply,
            JSON.stringify(entry.recommended_items || []),
            entry.estimated_total,
            Boolean(entry.is_fallback),
            Boolean(entry.is_off_topic),
            entry.latency_ms,
        ],
    );

    return result.rows[0];
}

/**
 * Memproses konsultasi Asisten Menu AI dengan validasi menu DB,
 * penyimpanan assistant_history, dan fallback otomatis ke menu terlaris DB.
 */
async function consultAssistant(input) {
    const startedAt = Date.now();
    const tableId = await validateOptionalTable(input.table_id);
    const { menus: availableMenus } = await menuService.listMenus({ is_available: true });
    const availableIndex = buildMenuCatalogIndex(availableMenus);

    const gatewayPayload = {
        menus: availableMenus.slice(0, 500).map(formatMenuForAiService),
        prompt: input.prompt,
        people: input.people ?? null,
        budget: input.budget ?? null,
        table_id: tableId,
        preferences: input.preferences || [],
        excluded: input.excluded || [],
    };

    let reply = '';
    let recommendedItems = [];
    let estimatedTotal = 0;
    let isFallback = false;
    let fallbackReason = null;
    let isOffTopic = false;

    try {
        const aiResult = await aiGateway.requestAssistant(gatewayPayload);
        isOffTopic = Boolean(aiResult.is_off_topic);

        if (isOffTopic) {
            reply =
                aiResult.reply ||
                'Maaf, aku hanya bisa membantu memberikan rekomendasi menu dan paket makanan di Wedanguwuh BUNGADI.';
        } else {
            const normalized = normalizeRecommendedItems(
                aiResult.recommended_items,
                availableIndex,
            );
            recommendedItems = normalized.items;
            estimatedTotal = normalized.estimatedTotal;

            if (aiResult.is_fallback) {
                isFallback = true;
                fallbackReason = normalizeFallbackReason(aiResult.fallback_reason);
                if (recommendedItems.length === 0) {
                    const fallback = buildAssistantFallback({
                        availableMenus,
                        input,
                        fallbackReason,
                    });
                    reply = aiResult.reply || fallback.reply;
                    recommendedItems = fallback.recommended_items;
                    estimatedTotal = fallback.estimated_total;
                } else {
                    reply =
                        aiResult.reply ||
                        `${FALLBACK_REASON_OPENERS[fallbackReason] || FALLBACK_REASON_OPENERS.ai_unavailable} Berikut rekomendasi menu yang tersedia saat ini.`;
                }
            } else if (aiResult.recommended_items.length > 0 && recommendedItems.length === 0) {
                // FastAPI merekomendasikan menu yang semuanya tidak tersedia/tidak valid di DB
                isFallback = true;
                fallbackReason = AI_FALLBACK_REASONS.UNAVAILABLE;
                const fallback = buildAssistantFallback({
                    availableMenus,
                    input,
                    fallbackReason,
                });
                reply = fallback.reply;
                recommendedItems = fallback.recommended_items;
                estimatedTotal = fallback.estimated_total;
            } else {
                reply =
                    aiResult.reply ||
                    'Berikut rekomendasi menu yang sesuai dengan kebutuhan Anda.';
            }
        }
    } catch (err) {
        isFallback = true;
        fallbackReason = normalizeFallbackReason(err.fallbackReason);
        const fallback = buildAssistantFallback({
            availableMenus,
            input,
            fallbackReason,
        });
        reply = fallback.reply;
        recommendedItems = fallback.recommended_items;
        estimatedTotal = fallback.estimated_total;
    }

    const latencyMs = Math.max(0, Date.now() - startedAt);
    const saved = await saveAssistantHistory({
        table_id: tableId,
        prompt: input.prompt,
        people: input.people,
        budget: input.budget,
        preferences: input.preferences,
        excluded: input.excluded,
        reply,
        recommended_items: recommendedItems,
        estimated_total: estimatedTotal,
        is_fallback: isFallback,
        is_off_topic: isOffTopic,
        latency_ms: latencyMs,
    });

    return {
        history_id: saved.id,
        reply,
        recommended_items: recommendedItems,
        estimated_total: estimatedTotal,
        is_fallback: isFallback,
        fallback_reason: isFallback ? fallbackReason : null,
        is_off_topic: isOffTopic,
        latency_ms: latencyMs,
    };
}

async function getHistoricalSpanMonths() {
    try {
        const res = await pool.query(
            `SELECT EXTRACT(EPOCH FROM (MAX(created_at) - MIN(created_at))) / 2592000.0 AS span_months
             FROM orders
             WHERE order_status = $1`,
            [ORDER_STATUSES.SELESAI],
        );
        const rawSpan = Number(res.rows[0]?.span_months);
        if (Number.isFinite(rawSpan) && rawSpan > 1) {
            return rawSpan;
        }
        return 1;
    } catch {
        return 1;
    }
}

/**
 * Mengambil prediksi menu paling laris dari FastAPI dengan fallback berbasis DB.
 */
async function getTopMenusPrediction({
    horizon = AI_HORIZONS.ONE_MONTH,
    limit = DEFAULT_PREDICTION_LIMIT,
} = {}) {
    const { menus: allMenus } = await menuService.listMenus();
    const menuIndex = buildMenuCatalogIndex(allMenus);
    const multiplier = HORIZON_MONTH_MULTIPLIER[horizon] || 1;

    let isFallback = false;
    let fallbackReason = null;
    let predictions = [];

    try {
        const upstream = await aiGateway.getTopMenusPrediction({
            horizon,
            limit,
            menus: allMenus.slice(0, 500).map(formatMenuForAiService),
        });
        const seenMenuIds = new Set();

        for (const item of upstream.predictions || []) {
            const menu = findMenuInIndex(menuIndex, item);
            if (!menu || seenMenuIds.has(menu.id)) {
                continue;
            }
            seenMenuIds.add(menu.id);

            const predictedQty = roundMetric(item.predicted_qty ?? item.qty ?? item.predicted_sales ?? 0);

            let confidence = null;
            if (item.confidence !== null && item.confidence !== undefined) {
                const rawConf = Number(item.confidence);
                if (Number.isFinite(rawConf)) {
                    confidence = Number(Math.min(1, Math.max(0, rawConf)).toFixed(2));
                }
            }

            predictions.push({
                menu_id: menu.id,
                menu_name: menu.name,
                category: menu.category,
                predicted_qty: predictedQty,
                confidence,
            });

            if (predictions.length >= limit) {
                break;
            }
        }

        if (upstream.is_fallback) {
            isFallback = true;
            fallbackReason = normalizeFallbackReason(upstream.fallback_reason);
        } else if (predictions.length === 0) {
            isFallback = true;
            fallbackReason = AI_FALLBACK_REASONS.UNAVAILABLE;
        }
    } catch (err) {
        isFallback = true;
        fallbackReason = normalizeFallbackReason(err.fallbackReason);
    }

    if (isFallback && predictions.length === 0) {
        const spanMonths = await getHistoricalSpanMonths();
        predictions = allMenus.slice(0, limit).map((menu, index) => ({
            menu_id: menu.id,
            menu_name: menu.name,
            category: menu.category,
            predicted_qty:
                menu.sold_count > 0
                    ? Math.max(1, Math.round((menu.sold_count / spanMonths) * multiplier))
                    : 0,
            confidence: Number(Math.max(0.45, 0.75 - index * 0.03).toFixed(2)),
        }));
    }

    return {
        horizon,
        note: PREDICTION_NOTE,
        is_fallback: isFallback,
        fallback_reason: isFallback ? fallbackReason : null,
        predictions,
    };
}

function normalizeHourlyPredictions(rawHourly) {
    const hourMap = new Map();
    for (const item of rawHourly || []) {
        const hour = Number(item?.hour);
        if (!Number.isInteger(hour) || hour < 0 || hour > 23) {
            continue;
        }
        hourMap.set(hour, {
            predicted_orders: roundMetric(item.predicted_orders ?? item.orders ?? 0),
            crowd_level: item.crowd_level,
        });
    }

    const maxOrders = Array.from(hourMap.values()).reduce(
        (max, entry) => Math.max(max, entry.predicted_orders),
        0,
    );

    return Array.from({ length: 24 }, (_, hour) => {
        const entry = hourMap.get(hour);
        const predictedOrders = entry?.predicted_orders ?? 0;
        return {
            hour,
            label: formatHourLabel(hour),
            predicted_orders: predictedOrders,
            crowd_level: normalizeCrowdLevel(entry?.crowd_level, predictedOrders, maxOrders),
        };
    });
}

function normalizeDailyPredictions(rawDaily) {
    const dayMap = new Map();
    const dayNameLookup = new Map(
        Object.entries(DAY_NAMES_ID).map(([dow, name]) => [name.toLowerCase(), Number(dow)]),
    );

    for (const item of rawDaily || []) {
        let dayOfWeek = Number(item?.day_of_week);
        if (!Number.isInteger(dayOfWeek) || dayOfWeek < 0 || dayOfWeek > 6) {
            if (typeof item?.day_name === 'string') {
                const resolved = dayNameLookup.get(item.day_name.trim().toLowerCase());
                if (resolved !== undefined) {
                    dayOfWeek = resolved;
                }
            }
        }
        if (!Number.isInteger(dayOfWeek) || dayOfWeek < 0 || dayOfWeek > 6) {
            continue;
        }

        dayMap.set(dayOfWeek, {
            predicted_orders: roundMetric(item.predicted_orders ?? item.orders ?? 0),
            crowd_level: item.crowd_level,
        });
    }

    const maxOrders = Array.from(dayMap.values()).reduce(
        (max, entry) => Math.max(max, entry.predicted_orders),
        0,
    );

    return WEEK_DAY_ORDER.map((dayOfWeek) => {
        const entry = dayMap.get(dayOfWeek);
        const predictedOrders = entry?.predicted_orders ?? 0;
        return {
            day_of_week: dayOfWeek,
            day_name: DAY_NAMES_ID[dayOfWeek],
            predicted_orders: predictedOrders,
            crowd_level: normalizeCrowdLevel(entry?.crowd_level, predictedOrders, maxOrders),
        };
    });
}

/**
 * Mengambil prediksi jam & hari ramai dari FastAPI dengan fallback berbasis pola historis WIB.
 */
async function getBusyHoursPrediction({ horizon = AI_HORIZONS.ONE_MONTH } = {}) {
    const multiplier = HORIZON_MONTH_MULTIPLIER[horizon] || 1;
    let isFallback = false;
    let fallbackReason = null;
    let predictionsHourly = [];
    let predictionsDaily = [];

    try {
        const upstream = await aiGateway.getBusyHoursPrediction({ horizon });
        const hasHourly = Array.isArray(upstream.predictions_hourly) && upstream.predictions_hourly.length > 0;
        const hasDaily = Array.isArray(upstream.predictions_daily) && upstream.predictions_daily.length > 0;

        if (!hasHourly && !hasDaily) {
            isFallback = true;
            fallbackReason = AI_FALLBACK_REASONS.UNAVAILABLE;
        } else {
            predictionsHourly = normalizeHourlyPredictions(upstream.predictions_hourly);
            predictionsDaily = normalizeDailyPredictions(upstream.predictions_daily);
            if (upstream.is_fallback) {
                isFallback = true;
                fallbackReason = normalizeFallbackReason(upstream.fallback_reason);
            }
        }
    } catch (err) {
        isFallback = true;
        fallbackReason = normalizeFallbackReason(err.fallbackReason);
    }

    if (isFallback && predictionsHourly.length === 0 && predictionsDaily.length === 0) {
        const [busyStats, spanMonths] = await Promise.all([
            analyticsService.getBusyHours({ period: 'all' }),
            getHistoricalSpanMonths(),
        ]);

        const scaleOrders = (orders) =>
            orders > 0 ? Math.max(1, Math.round((orders / spanMonths) * multiplier)) : 0;

        const maxHour = busyStats.hourly.reduce(
            (max, item) => Math.max(max, scaleOrders(item.orders)),
            0,
        );
        predictionsHourly = busyStats.hourly.map((item) => {
            const predictedOrders = scaleOrders(item.orders);
            return {
                hour: item.hour,
                label: item.label,
                predicted_orders: predictedOrders,
                crowd_level: classifyCrowdLevel(predictedOrders, maxHour),
            };
        });

        const maxDay = busyStats.daily.reduce(
            (max, item) => Math.max(max, scaleOrders(item.orders)),
            0,
        );
        predictionsDaily = busyStats.daily.map((item) => {
            const predictedOrders = scaleOrders(item.orders);
            return {
                day_of_week: item.day_of_week,
                day_name: item.day_name,
                predicted_orders: predictedOrders,
                crowd_level: classifyCrowdLevel(predictedOrders, maxDay),
            };
        });
    }

    return {
        horizon,
        note: PREDICTION_NOTE,
        is_fallback: isFallback,
        fallback_reason: isFallback ? fallbackReason : null,
        predictions_hourly: predictionsHourly,
        predictions_daily: predictionsDaily,
    };
}

function formatHistoryRow(row) {
    return {
        id: row.id,
        table_id: row.table_id ?? null,
        table_code: row.table_code ?? null,
        table_name: row.table_name ?? null,
        prompt: row.prompt,
        people: row.people !== null && row.people !== undefined ? Number(row.people) : null,
        budget: row.budget !== null && row.budget !== undefined ? Number(row.budget) : null,
        preferences: Array.isArray(row.preferences) ? row.preferences : [],
        excluded: Array.isArray(row.excluded) ? row.excluded : [],
        reply: row.reply,
        recommended_items: Array.isArray(row.recommended_items) ? row.recommended_items : [],
        estimated_total: Number(row.estimated_total ?? 0),
        is_fallback: Boolean(row.is_fallback),
        is_off_topic: Boolean(row.is_off_topic),
        latency_ms:
            row.latency_ms !== null && row.latency_ms !== undefined
                ? Number(row.latency_ms)
                : null,
        created_at: toIsoOrNull(row.created_at),
    };
}

/**
 * Mengambil riwayat konsultasi Asisten Menu AI beserta metrik fallback dan pagination.
 */
async function getAssistantHistory({
    page = DEFAULT_HISTORY_PAGE,
    limit = DEFAULT_HISTORY_LIMIT,
    is_fallback: isFallbackFilter,
} = {}) {
    const conditions = [];
    const filterValues = [];

    if (typeof isFallbackFilter === 'boolean') {
        filterValues.push(isFallbackFilter);
        conditions.push(`ah.is_fallback = $${filterValues.length}`);
    }

    const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const offset = (page - 1) * limit;
    const listValues = [...filterValues, limit, offset];
    const limitPlaceholder = `$${filterValues.length + 1}`;
    const offsetPlaceholder = `$${filterValues.length + 2}`;

    const [summaryRes, countRes, listRes] = await Promise.all([
        pool.query(
            `SELECT
                COUNT(*)::int AS total_requests,
                COUNT(*) FILTER (WHERE is_fallback = true)::int AS fallback_count
             FROM assistant_history`,
        ),
        pool.query(
            `SELECT COUNT(*)::int AS total FROM assistant_history ah ${whereSql}`,
            filterValues,
        ),
        pool.query(
            `SELECT
                ah.id,
                ah.table_id,
                t.code AS table_code,
                t.name AS table_name,
                ah.prompt,
                ah.people,
                ah.budget,
                ah.preferences,
                ah.excluded,
                ah.reply,
                ah.recommended_items,
                ah.estimated_total,
                ah.is_fallback,
                ah.is_off_topic,
                ah.latency_ms,
                ah.created_at
             FROM assistant_history ah
             LEFT JOIN tables t ON t.id = ah.table_id
             ${whereSql}
             ORDER BY ah.created_at DESC, ah.id DESC
             LIMIT ${limitPlaceholder} OFFSET ${offsetPlaceholder}`,
            listValues,
        ),
    ]);

    const summaryRow = summaryRes.rows[0] || {};
    const totalRequests = Number(summaryRow.total_requests ?? 0);
    const fallbackCount = Number(summaryRow.fallback_count ?? 0);
    const fallbackRate =
        totalRequests > 0 ? Number((fallbackCount / totalRequests).toFixed(4)) : 0;

    const total = Number(countRes.rows[0]?.total ?? 0);
    const totalPages = total > 0 ? Math.ceil(total / limit) : 0;

    return {
        summary: {
            total_requests: totalRequests,
            fallback_count: fallbackCount,
            fallback_rate: fallbackRate,
        },
        items: listRes.rows.map(formatHistoryRow),
        pagination: {
            page,
            limit,
            total,
            total_pages: totalPages,
        },
    };
}

module.exports = {
    consultAssistant,
    getTopMenusPrediction,
    getBusyHoursPrediction,
    getAssistantHistory,
};
