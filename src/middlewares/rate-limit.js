const AppError = require('../utils/app-error');
const {
    DEFAULT_ASSISTANT_RATE_LIMIT_WINDOW_MS,
    DEFAULT_ASSISTANT_RATE_LIMIT_MAX,
} = require('../constants/ai');

function parsePositiveInt(value, fallback) {
    const parsed = Number.parseInt(value, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/**
 * Membuat middleware rate limiter in-memory berbasis sliding window per IP klien.
 */
function createRateLimiter({
    windowMs = DEFAULT_ASSISTANT_RATE_LIMIT_WINDOW_MS,
    max = DEFAULT_ASSISTANT_RATE_LIMIT_MAX,
    windowMsEnvKey,
    maxEnvKey,
    message = 'Terlalu banyak permintaan. Silakan coba beberapa saat lagi.',
    keyGenerator = (req) => req.ip || req.socket?.remoteAddress || 'unknown',
} = {}) {
    const buckets = new Map();

    function pruneStaleBuckets(now, activeWindowMs) {
        if (buckets.size <= 500) {
            return;
        }
        for (const [key, timestamps] of buckets.entries()) {
            const valid = timestamps.filter((ts) => now - ts < activeWindowMs);
            if (valid.length === 0) {
                buckets.delete(key);
            } else {
                buckets.set(key, valid);
            }
        }
    }

    function middleware(req, res, next) {
        const now = Date.now();
        const activeWindowMs = windowMsEnvKey
            ? parsePositiveInt(process.env[windowMsEnvKey], windowMs)
            : windowMs;
        const activeMax = maxEnvKey ? parsePositiveInt(process.env[maxEnvKey], max) : max;

        pruneStaleBuckets(now, activeWindowMs);

        const clientKey = String(keyGenerator(req) || 'unknown');
        const history = (buckets.get(clientKey) || []).filter((ts) => now - ts < activeWindowMs);

        if (history.length >= activeMax) {
            const oldestInWindow = history[0];
            const retryAfterSeconds = Math.max(
                1,
                Math.ceil((oldestInWindow + activeWindowMs - now) / 1000),
            );
            buckets.set(clientKey, history);
            res.set('Retry-After', String(retryAfterSeconds));
            res.set('X-RateLimit-Limit', String(activeMax));
            res.set('X-RateLimit-Remaining', '0');
            return next(new AppError(message, 429));
        }

        history.push(now);
        buckets.set(clientKey, history);

        res.set('X-RateLimit-Limit', String(activeMax));
        res.set('X-RateLimit-Remaining', String(Math.max(0, activeMax - history.length)));

        return next();
    }

    middleware.reset = () => {
        buckets.clear();
    };

    return middleware;
}

const assistantRateLimiter = createRateLimiter({
    windowMs: DEFAULT_ASSISTANT_RATE_LIMIT_WINDOW_MS,
    max: DEFAULT_ASSISTANT_RATE_LIMIT_MAX,
    windowMsEnvKey: 'AI_ASSISTANT_RATE_LIMIT_WINDOW_MS',
    maxEnvKey: 'AI_ASSISTANT_RATE_LIMIT_MAX',
    message: 'Permintaan ke Asisten Menu AI terlalu sering. Silakan tunggu sebentar sebelum mencoba lagi.',
});

module.exports = {
    createRateLimiter,
    assistantRateLimiter,
};
