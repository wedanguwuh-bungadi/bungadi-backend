const fs = require('fs');
const http = require('http');
const https = require('https');
const tls = require('tls');
const { LETS_ENCRYPT_YR_INTERMEDIATES } = require('./ai-ca-certs');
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

let cachedHttpsAgent = null;
let cachedCaCertPath = null;

function getHttpsAgent(caCertPath) {
    const normalizedPath = caCertPath || '';
    if (cachedHttpsAgent && cachedCaCertPath === normalizedPath) {
        return cachedHttpsAgent;
    }

    const extraCerts = [...LETS_ENCRYPT_YR_INTERMEDIATES];
    if (normalizedPath) {
        extraCerts.push(fs.readFileSync(normalizedPath, 'utf8'));
    }

    cachedHttpsAgent = new https.Agent({
        ca: [...tls.rootCertificates, ...extraCerts],
        rejectUnauthorized: true,
        keepAlive: false,
    });
    cachedCaCertPath = normalizedPath;
    return cachedHttpsAgent;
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
    const caCertPath = String(process.env.AI_CA_CERT_PATH || '').trim();

    return {
        baseUrl,
        timeoutMs,
        apiKey,
        caCertPath,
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

function sendHttpRequest(targetUrl, { method, headers, body, timeoutMs, caCertPath }) {
    return new Promise((resolve, reject) => {
        const isHttps = targetUrl.protocol === 'https:';
        const transport = isHttps ? https : http;
        const signal = AbortSignal.timeout(timeoutMs);

        const options = {
            method,
            headers,
            signal,
            agent: isHttps ? getHttpsAgent(caCertPath) : false,
        };

        const req = transport.request(targetUrl, options, (res) => {
            const chunks = [];
            res.on('data', (chunk) => chunks.push(chunk));
            res.on('end', () => {
                resolve({
                    status: res.statusCode || 500,
                    rawText: Buffer.concat(chunks).toString('utf8'),
                });
            });
            res.on('error', reject);
        });

        req.on('error', reject);

        if (body !== undefined) {
            req.write(body);
        }
        req.end();
    });
}

async function requestJson(path, { method = 'GET', body } = {}) {
    const { baseUrl, timeoutMs, apiKey, caCertPath } = aiGateway.getAiConfig();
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

    let serializedBody;
    if (body !== undefined) {
        serializedBody = JSON.stringify(body);
        headers['Content-Type'] = 'application/json';
        headers['Content-Length'] = Buffer.byteLength(serializedBody, 'utf8');
    }

    let response;
    try {
        const targetUrl = new URL(`${baseUrl}${path}`);
        response = await sendHttpRequest(targetUrl, {
            method,
            headers,
            body: serializedBody,
            timeoutMs,
            caCertPath,
        });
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
        if (response.rawText) {
            parsedBody = JSON.parse(response.rawText);
        }
    } catch {
        parsedBody = null;
    }

    if (response.status < 200 || response.status >= 300) {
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
    const data = await requestJson('/internal/ai/assistant', {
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
 * Mengambil prediksi menu paling laris dari FastAPI sesuai horizon (1m/3m) beserta katalog menu DB.
 */
async function getTopMenusPrediction({ horizon, limit, menus = [] }) {
    const params = new URLSearchParams({
        horizon: String(horizon),
        limit: String(limit),
    });
    const data = await requestJson(`/internal/ai/predictions/top-menus?${params.toString()}`, {
        method: 'POST',
        body: { menus },
    });

    const predictions = Array.isArray(data.predictions)
        ? data.predictions
        : Array.isArray(data.items)
          ? data.items
          : [];

    return {
        horizon: typeof data.horizon === 'string' ? data.horizon : horizon,
        is_fallback: Boolean(data.is_fallback),
        fallback_reason: typeof data.fallback_reason === 'string' ? data.fallback_reason : null,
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
    const data = await requestJson(`/internal/ai/predictions/busy-hours?${params.toString()}`);

    return {
        horizon: typeof data.horizon === 'string' ? data.horizon : horizon,
        is_fallback: Boolean(data.is_fallback),
        fallback_reason: typeof data.fallback_reason === 'string' ? data.fallback_reason : null,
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
