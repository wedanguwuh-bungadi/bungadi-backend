const {
    AI_FALLBACK_REASONS,
    DEFAULT_AI_TIMEOUT_MS,
} = require('../constants/ai');

class AiGatewayError extends Error {
    constructor(message, fallbackReason = AI_FALLBACK_REASONS.UNAVAILABLE, statusCode = 502) {
        super(message);
        this.name = 'AiGatewayError';
        this.fallbackReason = fallbackReason;
        this.statusCode = statusCode;
    }
}

function getAiConfig() {
    const baseUrl = String(process.env.AI_SERVICE_URL || '')
        .trim()
        .replace(/\/+$/, '');
    const parsedTimeout = Number.parseInt(process.env.AI_TIMEOUT_MS, 10);
    const timeoutMs =
        Number.isFinite(parsedTimeout) && parsedTimeout > 0
            ? parsedTimeout
            : DEFAULT_AI_TIMEOUT_MS;
    const apiKey = String(process.env.AI_SERVICE_API_KEY || '').trim();

    return {
        baseUrl,
        timeoutMs,
        apiKey,
    };
}

function unwrapPayload(json) {
    if (!json || typeof json !== 'object' || Array.isArray(json)) {
        return null;
    }
    if (json.data && typeof json.data === 'object' && !Array.isArray(json.data)) {
        return json.data;
    }
    return json;
}

function isTimeoutError(err) {
    if (!err) {
        return false;
    }
    const name = String(err.name || '');
    const code = String(err.code || err.cause?.code || '');
    return (
        name === 'TimeoutError' ||
        name === 'AbortError' ||
        code === 'ETIMEDOUT' ||
        code === 'UND_ERR_HEADERS_TIMEOUT' ||
        code === 'UND_ERR_BODY_TIMEOUT'
    );
}

function isRateLimitMessage(text) {
    const lower = String(text || '').toLowerCase();
    return (
        lower.includes('rate_limited') ||
        lower.includes('rate limit') ||
        lower.includes('quota') ||
        lower.includes('too many requests')
    );
}

async function requestJson(path, { method = 'GET', body } = {}) {
    const { baseUrl, timeoutMs, apiKey } = aiGateway.getAiConfig();
    if (!baseUrl) {
        throw new AiGatewayError(
            'AI_SERVICE_URL belum diatur di server.',
            AI_FALLBACK_REASONS.UNAVAILABLE,
            503,
        );
    }

    const headers = {
        Accept: 'application/json',
    };
    if (apiKey) {
        headers['X-API-Key'] = apiKey;
    }

    const init = {
        method,
        headers,
        signal: AbortSignal.timeout(timeoutMs),
    };

    if (body !== undefined) {
        headers['Content-Type'] = 'application/json';
        init.body = JSON.stringify(body);
    }

    let response;
    try {
        response = await fetch(`${baseUrl}${path}`, init);
    } catch (err) {
        if (isTimeoutError(err)) {
            throw new AiGatewayError(
                'Permintaan ke layanan AI melewati batas waktu.',
                AI_FALLBACK_REASONS.TIMEOUT,
                504,
            );
        }
        throw new AiGatewayError(
            `Gagal menghubungi layanan AI: ${err.message}`,
            AI_FALLBACK_REASONS.UNAVAILABLE,
            502,
        );
    }

    let parsedBody = null;
    try {
        const rawText = await response.text();
        if (rawText) {
            parsedBody = JSON.parse(rawText);
        }
    } catch {
        parsedBody = null;
    }

    if (!response.ok) {
        const upstreamMsg = parsedBody?.message || parsedBody?.detail || '';
        if (response.status === 429 || isRateLimitMessage(upstreamMsg)) {
            throw new AiGatewayError(
                'Layanan AI sedang mencapai batas permintaan.',
                AI_FALLBACK_REASONS.RATE_LIMITED,
                429,
            );
        }
        if (response.status === 408 || response.status === 504) {
            throw new AiGatewayError(
                'Layanan AI timeout.',
                AI_FALLBACK_REASONS.TIMEOUT,
                response.status,
            );
        }
        throw new AiGatewayError(
            `Layanan AI mengembalikan status ${response.status}.`,
            AI_FALLBACK_REASONS.UNAVAILABLE,
            response.status,
        );
    }

    const payload = unwrapPayload(parsedBody);
    if (!payload) {
        throw new AiGatewayError(
            'Format respons layanan AI tidak valid.',
            AI_FALLBACK_REASONS.UNAVAILABLE,
            502,
        );
    }

    return payload;
}

/**
 * Mengirim permintaan rekomendasi paket menu ke endpoint FastAPI Asisten Menu.
 */
async function requestAssistant(payload) {
    const data = await requestJson('/assistant', {
        method: 'POST',
        body: payload,
    });

    const items = Array.isArray(data.recommended_items)
        ? data.recommended_items
        : Array.isArray(data.items)
          ? data.items
          : [];

    return {
        reply: typeof data.reply === 'string' ? data.reply.trim() : '',
        recommended_items: items,
        is_off_topic: Boolean(data.is_off_topic),
        is_fallback: Boolean(data.is_fallback),
        fallback_reason: typeof data.fallback_reason === 'string' ? data.fallback_reason : null,
    };
}

/**
 * Mengambil prediksi menu paling laris dari FastAPI sesuai horizon (1m/3m).
 */
async function getTopMenusPrediction({ horizon, limit }) {
    const params = new URLSearchParams({
        horizon: String(horizon),
        limit: String(limit),
    });
    const data = await requestJson(`/predictions/top-menus?${params.toString()}`);

    const predictions = Array.isArray(data.predictions)
        ? data.predictions
        : Array.isArray(data.items)
          ? data.items
          : [];

    return {
        horizon: typeof data.horizon === 'string' ? data.horizon : horizon,
        predictions,
    };
}

/**
 * Mengambil prediksi jam & hari ramai ke depan dari FastAPI sesuai horizon (1m/3m).
 */
async function getBusyHoursPrediction({ horizon }) {
    const params = new URLSearchParams({
        horizon: String(horizon),
    });
    const data = await requestJson(`/predictions/busy-hours?${params.toString()}`);

    return {
        horizon: typeof data.horizon === 'string' ? data.horizon : horizon,
        predictions_hourly: Array.isArray(data.predictions_hourly) ? data.predictions_hourly : [],
        predictions_daily: Array.isArray(data.predictions_daily) ? data.predictions_daily : [],
    };
}

const aiGateway = {
    AiGatewayError,
    getAiConfig,
    requestAssistant,
    getTopMenusPrediction,
    getBusyHoursPrediction,
};

module.exports = aiGateway;
