const express = require('express');
const compression = require('compression');
const app = express();

// --- NEW SECURITY REQUIREMENTS ---
const helmet = require('helmet');
const crypto = require('crypto');

// 1. Disable the X-Powered-By header (fixes "Server software exposed")
app.disable('x-powered-by');

// 2. Generate a unique nonce for inline scripts on each request
app.use((req, res, next) => {
    res.locals.nonce = crypto.randomBytes(16).toString('base64');
    next();
});

// 3. Apply Helmet Security Headers
app.use(helmet({
    contentSecurityPolicy: {
        directives: {
            defaultSrc: ["'self'"],
            scriptSrc: [
                "'self'",
                (req, res) => `'nonce-${res.locals.nonce}'`,
                "https://cdn.jsdelivr.net",
                "https://challenges.cloudflare.com" // <-- ADD THIS FOR TURNSTILE
            ],
            styleSrc: [
                "'self'",
                "'unsafe-inline'", 
                "https://cdn.jsdelivr.net"
            ],
            imgSrc: [
                "'self'",
                "data:",
                "https://www.gmbuildcounts.com",
                "https://www.cadillac.com",  
                "https://www.chevrolet.com", 
                "https://www.gmc.com"        
            ],
            connectSrc: [
                "'self'",
                "https://cdn.jsdelivr.net",
                "https://challenges.cloudflare.com"
            ],
            fontSrc: ["'self'", "https://cdn.jsdelivr.net"],
            workerSrc: ["'self'", "blob:", "https://cdn.jsdelivr.net"],
            objectSrc: ["'none'"],
            formAction: ["'self'"],
            frameAncestors: ["'self'"], 
            frameSrc: [
                "'self'",
                "https://challenges.cloudflare.com" // <-- ADD THIS FOR TURNSTILE
            ],  
            upgradeInsecureRequests: [],
        },
    },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    hsts: { maxAge: 31536000, includeSubDomains: true, preload: false },
    frameguard: { action: 'sameorigin' }
}));
// --- END SECURITY REQUIREMENTS ---

// 4. Set Permissions-Policy (Feature Policy replacement)
app.use((req, res, next) => {
    res.setHeader('Permissions-Policy', 'geolocation=(), camera=(), microphone=()');
    next();
});

const http = require('http');
const axios = require('axios');
const TurndownService = require('turndown');
const turndownService = new TurndownService();
const fs = require('fs');
const path = require('path');
const nodemailer = require('nodemailer');
const basicAuth = require('express-basic-auth');
const { rateLimit, ipKeyGenerator } = require('express-rate-limit');

const getClientIp = (req) => {
    const cfIp = req.headers['cf-connecting-ip'];
    if (cfIp) return String(cfIp).trim();
    const xff = req.headers['x-forwarded-for'];
    if (xff) return String(xff).split(',')[0].trim();
    return req.ip || 'unknown';
};
const getClientIpKey = (req) => String(ipKeyGenerator(getClientIp(req)));

const contactLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    max: 3,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: getClientIpKey,
    handler: (req, res) => {
        res.status(429).render('pages/contact', {
            error: 'Too many messages sent from this connection. Please wait an hour before trying again.',
            pagePath: '/contact',
            canonicalPath: '/contact'
        });
    }
});

let _mailTransporter = null;
const getMailTransporter = () => {
    if (!_mailTransporter) {
        _mailTransporter = nodemailer.createTransport({
            host: 'smtp.mail.me.com',
            port: 587,
            secure: false, // MUST be false for port 587
            pool: true,
            auth: {
                user: 'hussainks92@icloud.com',
                pass: process.env.SMTP_PASS
            }
        });
    }
    return _mailTransporter;
};

const verifyTurnstile = async (token, remoteip) => {
    const params = new URLSearchParams();
    params.append('secret', process.env.TURNSTILE_SECRET_KEY || '');
    params.append('response', String(token || ''));
    if (remoteip) params.append('remoteip', remoteip);
    const res = await axios.post(
        'https://challenges.cloudflare.com/turnstile/v0/siteverify',
        params,
        { timeout: 10000 }
    );
    return Boolean(res.data && res.data.success);
};

// --- Discord Alerts ---
const RATELIMIT_ALERT_COOLDOWN_MS = 15 * 60 * 1000;
const RATELIMIT_ALERT_MAX_KEYS = 2000;
const rateLimitAlertState = new Map();

const sanitizeDiscordField = (value, maxLen = 200) => {
    const cleaned = String(value ?? '')
        .replace(/`/g, "'")
        .replace(/[\r\n\t]+/g, ' ')
        .trim()
        .slice(0, maxLen);
    return cleaned || 'Unknown';
};

const sendDiscordAlert = async (type, payload) => {
    const webhookUrl = process.env.DISCORD_RATELIMIT_URL;
    if (!webhookUrl) return;

    let content = '';
    if (type === 'ratelimit') {
        const safeIp = sanitizeDiscordField(payload.ip, 64);
        const safeIpKey = payload.ipKey ? sanitizeDiscordField(payload.ipKey, 64) : '';
        const safePath = sanitizeDiscordField(payload.path, 300);
        const safeUa = sanitizeDiscordField(payload.userAgent, 300);
        const lines = [
            '🚨 **Inhuman Search Pace Detected** 🚨',
            `**IP:** \`${safeIp}\``
        ];
        if (safeIpKey && safeIpKey !== safeIp) {
            lines.push(`**Subnet:** \`${safeIpKey}\``);
        }
        lines.push(`**Path:** \`${safePath}\``);
        lines.push(`**User-Agent:** \`${safeUa}\``);
        if (Number(payload.suppressed) > 0) {
            lines.push(`**Suppressed:** ${Number(payload.suppressed)} prior blocked request(s)`);
        }
        content = lines.join('\n');
    } else if (type === 'image') {
        content = `⚠️ **ImageGen Blocked** ⚠️\n**VIN:** \`${payload.vin}\`\n**Model:** ${payload.model}\n**Missing:** ${payload.missing}`;
    } else if (type === 'honeypot') {
        const safeIp = sanitizeDiscordField(payload.rawIp || payload.ip, 64);
        const safeMethod = sanitizeDiscordField(payload.method, 16);
        const safePath = sanitizeDiscordField(payload.path, 300);
        const safeUa = sanitizeDiscordField(payload.userAgent, 300);
        content = `🍯 **Honeypot Triggered** 🍯\n**IP:** \`${safeIp}\`\n**Path:** \`${safeMethod} ${safePath}\`\n**User-Agent:** \`${safeUa}\``;
    }
    if (!content) return;

    try {
        await axios.post(webhookUrl, { content, allowed_mentions: { parse: [] } }, { timeout: 5000 });
    } catch (err) {
        console.error("Discord webhook failed:", err.message);
    }
};

const sendRateLimitDiscordAlert = (limiterName, req) => {
    const ip = getClientIp(req);
    const ipKey = getClientIpKey(req);
    const bucketKey = `${limiterName}:${ipKey}`;
    const now = Date.now();
    const entry = rateLimitAlertState.get(bucketKey);

    if (entry && now - entry.lastSent < RATELIMIT_ALERT_COOLDOWN_MS) {
        entry.suppressed += 1;
        return;
    }

    const suppressed = entry ? entry.suppressed : 0;
    if (entry) {
        rateLimitAlertState.delete(bucketKey);
    }
    for (const [key, state] of rateLimitAlertState) {
        if (now - state.lastSent >= RATELIMIT_ALERT_COOLDOWN_MS) {
            rateLimitAlertState.delete(key);
        }
    }
    while (rateLimitAlertState.size >= RATELIMIT_ALERT_MAX_KEYS) {
        rateLimitAlertState.delete(rateLimitAlertState.keys().next().value);
    }
    rateLimitAlertState.set(bucketKey, { lastSent: now, suppressed: 0 });

    sendDiscordAlert('ratelimit', {
        ip,
        ipKey,
        path: req.originalUrl,
        userAgent: req.headers['user-agent'] || 'Unknown',
        suppressed
    });
};
const notifyHoneypotTriggered = async (payload) => {
    if (process.env.DISCORD_RATELIMIT_URL) {
        await sendDiscordAlert('honeypot', payload);
        return;
    }

    if (process.env.SMTP_PASS) {
        try {
            await getMailTransporter().sendMail({
                from: '"GM Build Counts Security" <contact@gmbuildcounts.com>',
                to: 'contact@gmbuildcounts.com',
                subject: `🍯 Honeypot Alert: Bot trapped from ${payload.rawIp || payload.ip}`,
                text: `Honeypot Trap Triggered!\n\n` +
                      `IP: ${payload.rawIp || payload.ip}\n` +
                      `Path: ${payload.method} ${payload.path}\n` +
                      `User-Agent: ${payload.userAgent}\n` +
                      `Referer: ${payload.referer}\n` +
                      `Trap Field Value: ${payload.honeypotValue}\n` +
                      `Timestamp: ${new Date().toISOString()}`
            });
        } catch (mailErr) {
            console.error('Honeypot email alert error:', mailErr.message);
        }
    }
};

const authLimiter = rateLimit({
    windowMs: 5 * 60 * 1000,
    max: 3,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: getClientIpKey,
    handler: (req, res) => {
        res.status(429).send(`
            <!DOCTYPE html>
            <html lang="en">
            <head>
                <meta charset="UTF-8">
                <meta name="viewport" content="width=device-width, initial-scale=1.0">
                <meta http-equiv="refresh" content="4;url=/" />
                <title>Too Many Requests</title>
                <style>
                    body { background-color: #1e1e1e; color: #d4d4d4; font-family: sans-serif; display: flex; justify-content: center; align-items: center; height: 100vh; margin: 0; text-align: center; }
                    .box { background: #2b2b2b; padding: 40px; border-radius: 8px; border: 1px solid #444; box-shadow: 0 4px 10px rgba(0,0,0,0.5); }
                    a { color: #0d6efd; text-decoration: none; }
                    a:hover { text-decoration: underline; }
                </style>
            </head>
            <body>
                <div class="box">
                    <h2 style="color: #ff4c4c;">Too Many Attempts</h2>
                    <p>Too many login attempts from this IP.<br>Please try again after 5 minutes.</p>
                    <p style="font-size: 0.9em; color: #888;">Redirecting home in a few seconds...</p>
                    <a href="/">Click here to return home now</a>
                </div>
            </body>
            </html>
        `);
    }
});

const renderRateLimitPage = (req, res) => {
    const ip = getClientIp(req);
    const rayId = req.headers['cf-ray'] || (crypto.randomBytes(8).toString('hex') + '-ORD');
    const host = req.headers.host || 'www.gmbuildcounts.com';
    const timestamp = new Date().toISOString().replace('T', ' ').substring(0, 19);

    res.status(429).render('pages/errors/429', {
        rayId,
        clientIp: ip,
        host,
        timestamp,
        nonce: res.locals.nonce || '',
        pagePath: req.path || '/search',
        canonicalPath: req.originalUrl || '/search'
    });
};

const searchLimiter = rateLimit({
    windowMs: 5 * 60 * 1000, // 5 minutes
    max: 25,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: getClientIpKey,
    handler: (req, res) => {
        sendRateLimitDiscordAlert('search', req);
        renderRateLimitPage(req, res);
    }
});

const apiLimiter = rateLimit({
    windowMs: 60 * 1000, // 1 minute window
    max: 5, // Limit each IP to 5 queries per minute
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: getClientIpKey,
    handler: (req, res) => {
        sendRateLimitDiscordAlert('ai-query', req);
        res.status(429).json({
            error: 'Rate limit exceeded: Maximum 5 queries per minute allowed. Please wait a moment and try again.'
        });
    }
});

const imageReportLimiter = rateLimit({
    windowMs: 10 * 60 * 1000,
    max: 10,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: getClientIpKey
});
const reportedMissingVins = new Set();

// --- Turnstile Session Verification for /query (validate once per user session) ---
const TURNSTILE_COOKIE_NAME = 'cf_query_verified';
const TURNSTILE_SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
const TURNSTILE_HMAC_SECRET = process.env.TURNSTILE_SECRET_KEY || process.env.ADMIN_PASS
    ? crypto.createHash('sha256').update(String(process.env.TURNSTILE_SECRET_KEY || process.env.ADMIN_PASS)).digest()
    : crypto.randomBytes(32);

function getCookieValue(req, name) {
    const rawCookie = req.headers.cookie;
    if (!rawCookie) return null;
    for (const part of rawCookie.split(';')) {
        const idx = part.indexOf('=');
        if (idx === -1) continue;
        const k = part.slice(0, idx).trim();
        if (k === name) {
            return decodeURIComponent(part.slice(idx + 1).trim());
        }
    }
    return null;
}

function isTurnstileQueryVerified(req) {
    try {
        const token = getCookieValue(req, TURNSTILE_COOKIE_NAME);
        if (!token) return false;
        const parts = token.split('.');
        if (parts.length !== 3) return false;
        const [ipHash, expStr, sig] = parts;
        const exp = Number(expStr);
        if (!Number.isFinite(exp) || Date.now() > exp) return false;

        const expectedIpHash = crypto
            .createHmac('sha256', TURNSTILE_HMAC_SECRET)
            .update(getClientIpKey(req))
            .digest('hex')
            .slice(0, 24);
        if (ipHash !== expectedIpHash) return false;

        const payload = `${ipHash}.${expStr}`;
        const expectedSig = crypto
            .createHmac('sha256', TURNSTILE_HMAC_SECRET)
            .update(payload)
            .digest('hex');

        const sigBuf = Buffer.from(sig, 'hex');
        const expBuf = Buffer.from(expectedSig, 'hex');
        if (sigBuf.length !== expBuf.length) return false;
        return crypto.timingSafeEqual(sigBuf, expBuf);
    } catch {
        return false;
    }
}

function setTurnstileQueryCookie(req, res) {
    const exp = Date.now() + TURNSTILE_SESSION_TTL_MS;
    const ipHash = crypto
        .createHmac('sha256', TURNSTILE_HMAC_SECRET)
        .update(getClientIpKey(req))
        .digest('hex')
        .slice(0, 24);
    const payload = `${ipHash}.${exp}`;
    const sig = crypto
        .createHmac('sha256', TURNSTILE_HMAC_SECRET)
        .update(payload)
        .digest('hex');
    const isSecure = req.secure || req.headers['x-forwarded-proto'] === 'https';

    res.cookie(TURNSTILE_COOKIE_NAME, `${payload}.${sig}`, {
        maxAge: TURNSTILE_SESSION_TTL_MS,
        httpOnly: true,
        sameSite: 'strict',
        secure: Boolean(isSecure),
        path: '/'
    });
}

// --- Security Middleware to block direct API access ---
const blockDirectApiAccess = (req, res, next) => {
    // Check if the request is an AJAX call or comes from the same site
    const isAjax = req.headers['x-requested-with'] === 'XMLHttpRequest';
    const isSameOrigin = req.headers['sec-fetch-site'] === 'same-origin';
    
    if (isAjax || isSameOrigin) {
        next(); // Allow access
    } else {
        res.status(403).json({ error: 'Forbidden: Direct API access is restricted.' });
    }
};

const adminUsers = (process.env.ADMIN_USER && process.env.ADMIN_PASS)
    ? { [process.env.ADMIN_USER]: process.env.ADMIN_PASS }
    : {};
const requireAdmin = basicAuth({
    users: adminUsers,
    challenge: true,
    unauthorizedResponse: (req) => {
        return `
            <!DOCTYPE html>
            <html lang="en">
            <head>
                <meta charset="UTF-8">
                <meta name="viewport" content="width=device-width, initial-scale=1.0">
                <meta http-equiv="refresh" content="3;url=/" />
                <title>Unauthorized</title>
                <style>
                    body { background-color: #1e1e1e; color: #d4d4d4; font-family: sans-serif; display: flex; justify-content: center; align-items: center; height: 100vh; margin: 0; text-align: center; }
                    .box { background: #2b2b2b; padding: 40px; border-radius: 8px; border: 1px solid #444; box-shadow: 0 4px 10px rgba(0,0,0,0.5); }
                    a { color: #0d6efd; text-decoration: none; }
                    a:hover { text-decoration: underline; }
                </style>
            </head>
            <body>
                <div class="box">
                    <h2 style="color: #ff4c4c;">Unauthorized Access</h2>
                    <p>You do not have permission to view this page.</p>
                    <p style="font-size: 0.9em; color: #888;">Redirecting home in 3 seconds...</p>
                    <a href="/">Click here to return home now</a>
                </div>
            </body>
            </html>
        `;
    }
});

const modules = require('./views/partials/modules.js');

const headerImagesDir = path.join(__dirname, 'public', 'img', 'header');
const rpoWheelsDir = path.join(__dirname, 'public', 'img', 'rpos');

const baseURL = 'http://backend:5000';

// Axios instance with default timeout and dedicated HTTP agent
// Disable keep-alive for local Docker backend calls to prevent stale-socket
// ECONNRESET / "socket hang up" races between Node's agent and Gunicorn.
const backendHttpAgent = new http.Agent({ keepAlive: false });
const axiosInstance = axios.create({
    timeout: 240000,
    httpAgent: backendHttpAgent
});

const RETRYABLE_AXIOS_CODES = new Set(['ECONNRESET', 'EPIPE']);
const formatBackendError = (err) => {
    if (!err) return 'Unknown error';
    const status = err.response?.status ? `HTTP ${err.response.status}` : null;
    const code = err.code || null;
    return [code, status, err.message].filter(Boolean).join(' - ');
};
const logBackendError = (label, req, err) => {
    const safeUrl = String(req?.originalUrl || '').replace(/[\r\n]/g, '');
    console.error('%s (%s): %s', label, safeUrl, formatBackendError(err));
};

// API Request Caching with canonical keys, in-flight deduplication, and transient socket retry
const apiCache = new Map();
const apiInFlight = new Map();
const API_CACHE_TTL_MS = 5 * 60 * 1000;
const API_CACHE_MAX_SIZE = 1000;
const originalGet = axiosInstance.get;
const buildCacheKey = (url, params) => {
    if (!params || typeof params !== 'object') return url;
    const sorted = Object.keys(params).sort().reduce((acc, k) => {
        const rawVal = params[k];
        if (rawVal === undefined || rawVal === null || rawVal === '') return acc;

        if (k === 'page') {
            const pageNum = Number(rawVal);
            if (!Number.isNaN(pageNum) && pageNum <= 1) return acc;
        }

        if (k === 'rpo') {
            const rpos = Array.from(new Set(
                (Array.isArray(rawVal) ? rawVal : [rawVal])
                    .flatMap(v => String(v).split(','))
                    .map(s => s.trim())
                    .filter(Boolean)
            )).sort();
            if (rpos.length) acc[k] = rpos.join(',');
            return acc;
        }

        if (Array.isArray(rawVal)) {
            const items = Array.from(new Set(
                rawVal.map(v => String(v).trim()).filter(Boolean)
            )).sort();
            if (items.length) acc[k] = items;
            return acc;
        }

        acc[k] = rawVal;
        return acc;
    }, {});
    return Object.keys(sorted).length ? url + '?' + JSON.stringify(sorted) : url;
};
axiosInstance.get = async (url, config) => {
    const key = buildCacheKey(url, config?.params);
    const cached = apiCache.get(key);
    if (cached && Date.now() - cached.timestamp < API_CACHE_TTL_MS) {
        return { data: cached.data };
    }
    if (apiInFlight.has(key)) {
        return apiInFlight.get(key);
    }
    const fetchPromise = (async () => {
        let response;
        try {
            response = await originalGet.call(axiosInstance, url, config);
        } catch (err) {
            const isTransientReset =
                !err.response &&
                (RETRYABLE_AXIOS_CODES.has(err.code) || /socket hang up/i.test(err.message || ''));
            if (!isTransientReset) throw err;
            response = await originalGet.call(axiosInstance, url, config);
        }
        if (apiCache.size >= API_CACHE_MAX_SIZE) {
            apiCache.delete(apiCache.keys().next().value);
        }
        apiCache.set(key, { timestamp: Date.now(), data: response.data });
        return { data: response.data };
    })().finally(() => {
        apiInFlight.delete(key);
    });
    apiInFlight.set(key, fetchPromise);
    return fetchPromise;
};

// App Configuration
app.use(compression());
app.set('trust proxy', 1);

// Serve static media/CSS/PDFs before body parsers and honeypot checks for fast delivery
app.use(express.static('public', {
    maxAge: '1d',
    etag: true,
    setHeaders: (res, filePath) => {
        if (/\.(webp|png|jpe?g|svg|woff2?|ico)$/i.test(filePath)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        } else if (/\.(css|js)$/i.test(filePath)) {
            res.setHeader(
                'Cache-Control',
                res.req?.query?.v
                    ? 'public, max-age=31536000, immutable'
                    : 'public, max-age=604800, stale-while-revalidate=86400'
            );
        } else if (filePath.endsWith('.pdf')) {
            res.setHeader('Content-Type', 'application/pdf');
            res.setHeader('Content-Disposition', 'inline');
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        }
    }
}));

app.use(express.urlencoded({ extended: true, limit: '32kb' }));
app.use(express.json({ limit: '32kb' }));

// Honeypot Bot Detection Middleware (zero latency for real users)
app.use((req, res, next) => {
    const hpValue = (req.body && req.body.website_hp) || (req.query && req.query.website_hp);
    if (hpValue) {
        const ip = getClientIp(req);
        const userAgent = req.get('user-agent') || 'Unknown';
        const referer = req.get('referer') || 'None';
        const reqPath = req.originalUrl;
        const method = req.method;

        // Fire notification in the background (asynchronous, non-blocking)
        notifyHoneypotTriggered({
            ip: typeof ipKeyGenerator === 'function' ? ipKeyGenerator(ip) : ip,
            rawIp: ip,
            path: reqPath,
            method,
            userAgent,
            referer,
            honeypotValue: String(hpValue).slice(0, 100)
        }).catch(err => console.error('Honeypot notification error:', err.message));

        // Fake a success for /contact so bots believe the submission succeeded and don't retry
        if (req.path === '/contact') {
            return res.render('pages/contact', {
                success: true,
                pagePath: '/contact',
                canonicalPath: '/contact'
            });
        }

        if (req.path === '/ai-query') {
            return res.status(200).json({ generated_sql: '', results: [], turnstileVerified: true });
        }

        // For GET forms or other paths, safely redirect home or return 200
        if (req.method === 'GET') {
            return res.redirect('/');
        }
        return res.status(200).json({ success: true });
    }
    next();
});
app.set('view engine', 'ejs');
// Agent Content Negotiation Middleware
app.use((req, res, next) => {
    const originalRender = res.render;
    
    res.render = function (view, options, callback) {
        originalRender.call(this, view, options, (err, html) => {
            if (err) {
                if (callback) return callback(err);
                return next(err);
            }
            
            // Ensure caches distinguish HTML vs Markdown agent responses
            res.vary('Accept');

            // If the agent specifically requests markdown over html
            if (req.accepts(['html', 'text/markdown']) === 'text/markdown') {
                res.set('Content-Type', 'text/markdown');
                // Convert the rendered HTML template to Markdown
                const markdown = turndownService.turndown(html);
                if (callback) return callback(null, markdown);
                return res.send(markdown);
            }
            
            // Default to standard HTML for standard web browsers
            if (callback) return callback(null, html);
            res.send(html);
        });
    };
    next();
});

let maintenanceMode = false; // Toggle this to true to lock the site

// --- Helper Functions ---

function getHeaderImages() {
    try {
        const files = fs.readdirSync(headerImagesDir);
        return files.filter(file => /\.(webp)$/i.test(file)).map(file => `/img/header/${file}`);
    } catch (err) {
        console.error('Error reading header images:', err);
        return [];
    }
}

// --- Helper to get hierarchical RPO image candidate keys ---
function getRpoImageCandidates(modelUpper, vehicleTrim, rpoCode, options = [], modelYear = null) {
    if (rpoCode === 'WOX') rpoCode = 'HMR';
    const candidates = [];
    const prefixKey = modelUpper.replace(/ /g, '').toUpperCase();
    
    if (modelUpper.startsWith('CORVETTE')) {
        let subPrefix = 'CORVETTE-STINGRAY';
        
        if (modelUpper.includes('ZR1X') || (options.includes('LS9') && (vehicleTrim.includes('ZR1X') || modelUpper.includes('X')))) {
            subPrefix = 'CORVETTE-ZR1X';
        } else if (modelUpper.includes('ZR1') || options.includes('LS9')) {
            subPrefix = 'CORVETTE-ZR1';
        } else if (modelUpper.includes('Z06') || options.includes('LT6')) {
            subPrefix = 'CORVETTE-Z06';
        } else if (modelUpper.includes('GRAND SPORT X') || (options.includes('LS6') && (vehicleTrim.includes('GSX') || modelUpper.includes('X')))) {
            subPrefix = 'CORVETTE-GRAND_SPORT_X';
        } else if (modelUpper.includes('GRAND SPORT') || options.includes('LS6')) {
            subPrefix = 'CORVETTE-GRAND_SPORT';
        } else if (modelUpper.includes('E-RAY') || options.includes('HP1')) {
            subPrefix = 'CORVETTE-E-RAY';
        }

        const is2019 = String(modelYear) === '2019' || modelUpper.includes('2019');
        if (is2019) {
            candidates.push(`CORVETTE-2019-${rpoCode}`);
        }

        candidates.push(`${subPrefix}-${rpoCode}`);

        // Submodel fallbacks
          if (subPrefix === 'CORVETTE-GRAND_SPORT_X') {
              candidates.push(`CORVETTE-GRAND_SPORT-${rpoCode}`);
          } else if (subPrefix === 'CORVETTE-ZR1X') {
              candidates.push(`CORVETTE-ZR1-${rpoCode}`);
              candidates.push(`CORVETTE-Z06-${rpoCode}`);
          }

          if (subPrefix !== 'CORVETTE-STINGRAY') {
              candidates.push(`CORVETTE-STINGRAY-${rpoCode}`);
          }

        // Base Corvette shared folder (/img/rpos/corvette/RPO.webp)
        candidates.push(`CORVETTE-${rpoCode}`);

    } else if (modelUpper === 'CAMARO') {
        candidates.push(`CAMARO-${rpoCode}`);

    } else if (modelUpper.startsWith('CT4')) {
        if (vehicleTrim.startsWith('V-SERIES') || modelUpper.includes('V')) {
            candidates.push(`CT4V-${rpoCode}`);
        }
        candidates.push(`CT4-${rpoCode}`);

    } else if (modelUpper.startsWith('CT5')) {
        if (vehicleTrim.startsWith('V-SERIES') || modelUpper.includes('V')) {
            candidates.push(`CT5V-${rpoCode}`);
        }
        candidates.push(`CT5-${rpoCode}`);

    } else if (modelUpper.startsWith('CT6')) {
        if (vehicleTrim.startsWith('V-SERIES') || modelUpper.includes('V')) {
            candidates.push(`CT6V-${rpoCode}`);
        }
        candidates.push(`CT6-${rpoCode}`);

    } else if (modelUpper.includes('ESCALADE IQ')) {
        candidates.push(`ESCALADEIQ-${rpoCode}`);
        candidates.push(`ESCALADE-IQ-${rpoCode}`);
        candidates.push(`ESCALADE-${rpoCode}`);

    } else if (modelUpper.startsWith('ESCALADE')) {
        candidates.push(`ESCALADE-${rpoCode}`);

    } else if (modelUpper === 'HUMMER EV SUV') {
        candidates.push(`HUMMERSUV-${rpoCode}`);
        candidates.push(`HUMMER-${rpoCode}`);

    } else if (modelUpper === 'HUMMER EV PICKUP') {
        candidates.push(`HUMMER-${rpoCode}`);

    } else if (modelUpper === 'SIERRA EV') {
        candidates.push(`SIERRAEV-${rpoCode}`);
        candidates.push(`SIERRA-EV-${rpoCode}`);

    } else if (modelUpper === 'SILVERADO EV') {
        candidates.push(`SILVERADOEV-${rpoCode}`);
        candidates.push(`SILVERADO-EV-${rpoCode}`);

    } else {
        candidates.push(`${modelUpper.replace(/ /g, '-')}-${rpoCode}`);
        candidates.push(`${modelUpper.replace(/ /g, '')}-${rpoCode}`);
    }

    candidates.push(rpoCode);

    return candidates;
}

function getLocalImageRPOs() {
    const localRpoImages = {};
    try {
        function scanDirectory(currentPath, prefix = '', urlBase = '/img/rpos/') {
            if (!fs.existsSync(currentPath)) return;
            const entries = fs.readdirSync(currentPath, { withFileTypes: true });
            entries.forEach(entry => {
                if (entry.isDirectory()) {
                    scanDirectory(path.join(currentPath, entry.name), prefix ? `${prefix}/${entry.name}` : entry.name, urlBase);
                } else if (/\.(webp|png|jpe?g)$/i.test(entry.name)) {
                    const rpoCode = path.parse(entry.name).name.toUpperCase();
                    const imagePath = `${urlBase}${prefix ? prefix + '/' : ''}${entry.name}`;
                    
                    if (prefix) {
                        const formattedPrefix = prefix.replace(/\//g, '-').toUpperCase();
                        if (!localRpoImages[`${formattedPrefix}-${rpoCode}`]) {
                            localRpoImages[`${formattedPrefix}-${rpoCode}`] = imagePath;
                        }
                        if (!localRpoImages[rpoCode]) {
                            localRpoImages[rpoCode] = imagePath;
                        }
                    } else if (!localRpoImages[rpoCode]) {
                        localRpoImages[rpoCode] = imagePath;
                    }
                }
            });
        }
        scanDirectory(rpoWheelsDir, '', '/img/rpos/');
        scanDirectory(path.join(__dirname, 'public', 'img', 'extColors'), '', '/img/extColors/');
        
    } catch (error) {
        console.warn(`Warning: Could not read RPO image directories: ${error.message}`);
    }
    return localRpoImages;
}

function formatCurrency(number) {
    if (number === null || number === undefined) return 'N/A';
    return number.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

// Initial Data Caching (stored once on app.locals to avoid per-request copying)
const cachedHeaderImages = getHeaderImages();
const localRpoImageMap = getLocalImageRPOs();
let cachedCurrentYear = new Date().getFullYear();
let nextYearRolloverMs = new Date(cachedCurrentYear + 1, 0, 1).getTime();

function syncCurrentYear() {
    const now = Date.now();
    if (now >= nextYearRolloverMs) {
        cachedCurrentYear = new Date(now).getFullYear();
        nextYearRolloverMs = new Date(cachedCurrentYear + 1, 0, 1).getTime();
        app.locals.currentYear = cachedCurrentYear;
    }
    return cachedCurrentYear;
}

Object.assign(app.locals, modules, {
    headerImages: cachedHeaderImages,
    localRpoImageMap,
    getRpoImageCandidates,
    formatCurrency,
    currentYear: cachedCurrentYear
});

// --- GLOBAL MIDDLEWARE ---
app.use((req, res, next) => {
    syncCurrentYear();
    if (maintenanceMode && req.path !== '/maintenance' && !req.path.startsWith('/css') && !req.path.startsWith('/img')) {
        return res.redirect('/maintenance');
    }
    if (!maintenanceMode && req.path === '/maintenance') {
        return res.redirect('/');
    }

    res.locals.req = req;
    res.locals.currentHeaderImage = cachedHeaderImages[Math.floor(Math.random() * cachedHeaderImages.length)];
    next();
});

const VEHICLES_SINGLE_PARAMS = [
    'vin', 'year', 'body', 'trim', 'engine', 'trans', 'drivetrain',
    'color', 'country', 'date', 'order', 'page', 'state',
    'city', 'dealer', 'dealer_id', 'dealer_name'
];
const FULL_VIN_REGEX = /^[A-Z0-9]{17}$/;
const PARTIAL_VIN_REGEX = /^[A-Z0-9]{3,16}$/;
const DAILY_STATS_PARAMS = ['category', 'model', 'date', 'modelYear', 'trim', 'orderType'];
const CALENDAR_ACTIVITY_PARAMS = ['year', 'model', 'category', 'orderType'];
const STATS_BACKEND_PARAMS = ['category', 'year', 'model', 'body', 'trim', 'engine', 'trans', 'drivetrain'];

const pickFirstString = (rawVal) => {
    if (typeof rawVal === 'string') return rawVal.trim();
    if (Array.isArray(rawVal)) {
        for (const item of rawVal) {
            if (typeof item === 'string') {
                const trimmed = item.trim();
                if (trimmed) return trimmed;
            }
        }
    }
    return '';
};

const pickStringParams = (query, allowedKeys) => {
    const out = {};
    for (const key of allowedKeys) {
        const val = pickFirstString(query?.[key]);
        if (val) out[key] = val;
    }
    return out;
};

const isValidDateParam = (value) => {
    const s = typeof value === 'string' ? value.trim() : '';
    if (/^\d{4}$/.test(s)) {
        const y = Number(s);
        return y >= 1900 && y <= 2100;
    }
    if (/^\d{4}-\d{2}$/.test(s)) {
        const y = Number(s.slice(0, 4));
        const m = Number(s.slice(5, 7));
        return y >= 1900 && y <= 2100 && m >= 1 && m <= 12;
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
        const y = Number(s.slice(0, 4));
        const m = Number(s.slice(5, 7));
        const d = Number(s.slice(8, 10));
        if (y < 1900 || y > 2100 || m < 1 || m > 12) return false;
        const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
        return d >= 1 && d <= daysInMonth;
    }
    return false;
};

// --- ROUTES ---

// 2. Render the Contact Page
app.get('/contact', (req, res) => {
    res.render('pages/contact', {
        pagePath: '/contact',
        canonicalPath: '/contact'
    });
});

// Render the Terms of Use Page
app.get('/terms', (req, res) => {
    res.render('pages/terms', {
        pagePath: '/terms',
        canonicalPath: '/terms'
    });
});

app.get(['/terms-of-use', '/terms-of-service', '/tos'], (req, res) => {
    res.redirect(301, '/terms');
});

// 3. Handle the Form Submission
app.post('/contact', contactLimiter, async (req, res) => {
    const { name, email, message, 'cf-turnstile-response': turnstileToken } = req.body;

    const trimmedName = typeof name === 'string' ? name.trim() : '';
    const trimmedEmail = typeof email === 'string' ? email.trim() : '';
    const trimmedMessage = typeof message === 'string' ? message.trim() : '';
    const formData = { name: trimmedName, email: trimmedEmail, message: trimmedMessage };

    const genericValidationError = 'Please provide a valid name, email address, and message.';

    // --- A. Validate Text Limits, Formats, and Gibberish (Unified Message) ---
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    const excessiveRepetition = /(.)\1{5,}/i;
    const emailUser = trimmedEmail.split('@')[0];
    const uniqueChars = new Set(trimmedMessage.toLowerCase().replace(/\s/g, '')).size;
    const words = trimmedMessage.split(/\s+/);
    const hasRunOnSpam = words.some(w => w.length > 60 && !w.startsWith('http://') && !w.startsWith('https://'));

    const invalidFields = [];
    if (!trimmedName || trimmedName.length > 80 || excessiveRepetition.test(trimmedName)) {
        invalidFields.push('name');
    }
    if (!trimmedEmail || trimmedEmail.length > 100 || !emailRegex.test(trimmedEmail) || excessiveRepetition.test(emailUser)) {
        invalidFields.push('email');
    }
    if (!trimmedMessage || trimmedMessage.length > 1000 || /(.)\1{7,}/i.test(trimmedMessage) ||
        (trimmedMessage.length > 30 && uniqueChars < 5) ||
        (trimmedMessage.length > 60 && hasRunOnSpam)) {
        invalidFields.push('message');
    }

    if (invalidFields.length > 0) {
        return res.render('pages/contact', { 
            error: genericValidationError,
            invalidFields,
            formData,
            pagePath: '/contact',
            canonicalPath: '/contact'
        });
    }

    // --- B. Verify Cloudflare Turnstile ---
    if (!turnstileToken) {
        return res.render('pages/contact', { 
            error: 'Please complete the bot check.',
            formData,
            pagePath: '/contact',
            canonicalPath: '/contact'
        });
    }

    try {
        const verified = await verifyTurnstile(turnstileToken, getClientIp(req));
        if (!verified) {
            return res.render('pages/contact', {
                error: 'Bot verification failed. Please try again.',
                formData,
                pagePath: '/contact',
                canonicalPath: '/contact'
            });
        }
    } catch (err) {
        console.error('Turnstile verification error:', err);
        return res.render('pages/contact', {
            error: 'Security service unavailable. Try again later.',
            formData,
            pagePath: '/contact',
            canonicalPath: '/contact'
        });
    }

    // --- C. Send the Email ---
    try {
        const safeMessageHtml = String(trimmedMessage || '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;')
            .replace(/\n/g, '<br>');

        const mailOptions = {
            from: '"GM Build Counts" <contact@gmbuildcounts.com>',
            to: 'contact@gmbuildcounts.com',
            replyTo: trimmedEmail,
            subject: `New Contact Form Submission from ${trimmedName}`,
            text: `Name: ${trimmedName}\nEmail: ${trimmedEmail}\n\nMessage:\n${trimmedMessage}`,
            html: `<p>${safeMessageHtml}</p>`
        };

        await getMailTransporter().sendMail(mailOptions);

        // Render success state
        res.render('pages/contact', {
            success: true,
            pagePath: '/contact',
            canonicalPath: '/contact'
        });

    } catch (err) {
        console.error('Email sending error:', err);
        res.render('pages/contact', {
            error: 'Failed to send message. Please try again later.',
            formData,
            pagePath: '/contact',
            canonicalPath: '/contact'
        });
    }
});

app.post('/report-missing-image', imageReportLimiter, blockDirectApiAccess, async (req, res) => {
    try {
        const vin = typeof req.body?.vin === 'string' ? req.body.vin.trim().toUpperCase() : '';
        const model = typeof req.body?.model === 'string' ? req.body.model.trim().slice(0, 64) : 'Unknown Model';
        const missing = typeof req.body?.missing === 'string' ? req.body.missing.trim().slice(0, 128) : '';

        if (!/^[A-HJ-NPR-Z0-9]{17}$/.test(vin) || !missing) {
            return res.status(400).json({ error: 'Invalid payload' });
        }

        if (!reportedMissingVins.has(vin)) {
            if (reportedMissingVins.size >= 500) {
                reportedMissingVins.delete(reportedMissingVins.values().next().value);
            }
            reportedMissingVins.add(vin);
            await sendDiscordAlert('image', { vin, model, missing });
        }

        res.status(200).json({ success: true });
    } catch (error) {
        console.error('Error sending Discord image alert:', error.message);
        res.status(500).json({ success: false });
    }
});

app.get('/maintenance', (req, res) => {
    res.render('pages/errors/maintenance', {
        pagePath: '/maintenance',
        canonicalPath: '/maintenance',
        robotsMeta: 'noindex, nofollow'
    });
});

app.get('/', (req, res) => {
    res.render('pages/index', {
        canonicalPath: '/',
        pagePath: '/'
    });
});

app.get('/about', async (req, res) => {
    try {
        const response = await axiosInstance.get(`${baseURL}/about`);
        res.render('pages/about', {
            stats: response.data || {},
            canonicalPath: '/about',
            pagePath: '/about'
        });
    } catch (err) {
        logBackendError('About Route Error', req, err);
        res.status(500).render('pages/errors/500', {
            pagePath: '/about',
            canonicalPath: '/about',
            robotsMeta: 'noindex, nofollow'
        });
    }
});

app.get('/vehicles', async (req, res) => {
    const startTime = performance.now();
    try {
        const backendParams = pickStringParams(req.query, VEHICLES_SINGLE_PARAMS);

        const rawModels = req.query.model || req.query['model[]'];
        const selectedModels = Array.from(new Set(
            (Array.isArray(rawModels) ? rawModels : (rawModels ? [rawModels] : []))
                .map(v => typeof v === 'string' ? v.trim() : '')
                .filter(Boolean)
        )).sort();
        if (selectedModels.length) {
            backendParams.model = selectedModels;
        } else {
            delete backendParams.model;
        }

        const rawRpoList = Array.isArray(req.query.rpo) ? req.query.rpo : (req.query.rpo ? [req.query.rpo] : []);
        const selectedRPO = Array.from(new Set(
            rawRpoList
                .flatMap(v => typeof v === 'string' ? v.split(',') : [])
                .map(s => s.trim())
                .filter(Boolean)
        )).sort();
        if (selectedRPO.length) {
            backendParams.rpo = selectedRPO.join(',');
        } else {
            delete backendParams.rpo;
        }

        if (backendParams.vin) {
            backendParams.vin = backendParams.vin.toUpperCase();
            if (!FULL_VIN_REGEX.test(backendParams.vin) && !PARTIAL_VIN_REGEX.test(backendParams.vin)) {
                return res.status(400).render('pages/errors/400', {
                    errorTitle: 'Invalid VIN',
                    errorMessage: 'Please enter a full 17-character VIN or at least 3 characters for a partial VIN search.',
                    pagePath: '/vehicles',
                    canonicalPath: '/vehicles',
                    robotsMeta: 'noindex, nofollow'
                });
            }
        }

        if (backendParams.date && !isValidDateParam(backendParams.date)) {
            return res.status(400).render('pages/errors/400', {
                pagePath: '/vehicles',
                canonicalPath: '/vehicles',
                robotsMeta: 'noindex, nofollow'
            });
        }

        const limit = 100;
        const page = Math.min(Math.max(1, parseInt(backendParams.page, 10) || 1), 100000);
        if (page > 1) {
            backendParams.page = page;
        } else {
            delete backendParams.page;
        }

        const canonicalParams = new URLSearchParams();
        for (const k of Object.keys(backendParams).sort()) {
            const v = backendParams[k];
            if (Array.isArray(v)) v.forEach(item => canonicalParams.append(k, item));
            else canonicalParams.set(k, String(v));
        }
        const canonicalQs = canonicalParams.toString();
        const canonicalPath = canonicalQs ? `/vehicles?${canonicalQs}` : '/vehicles';

        // Axios 'params' automatically converts backendParams into a URL string
        const response = await axiosInstance.get(`${baseURL}/vehicles`, { params: backendParams });
        const data = response.data;
        const resolvedLimit = Number(data.limit) || limit;

        // Clean up MSRP formatting
        const vehicle_data = Array.isArray(data.data) ? data.data : [];
        vehicle_data.forEach(v => v.msrp = formatCurrency(v.msrp));

        res.render('pages/vehicles', {
            vehicle_data,
            years: data.year,
            bodys: data.body,
            trim: data.trim,
            engine: data.engine,
            trans: data.trans,
            drivetrains: data.drivetrain,
            colors: data.color,
            country: data.country,
            models: data.model,
            currentPage: page,
            totalPages: Math.ceil(data.total / resolvedLimit),
            totalItems: data.total,
            limit: resolvedLimit,
            elapsedTime: ((performance.now() - startTime) / 1000).toFixed(2),
            elapsedMs: (performance.now() - startTime).toFixed(2),
            selectedVin: backendParams.vin || '',
            selectedYear: backendParams.year,
            selectedBody: backendParams.body,
            selectedTrim: backendParams.trim,
            selectedEngine: backendParams.engine,
            selectedTrans: backendParams.trans,
            selectedDrivetrain: backendParams.drivetrain,
            selectedColor: backendParams.color,
            selectedCountry: backendParams.country,
            selectedOrder: backendParams.order,
            selectedDate: backendParams.date,
            selectedRPO,
            selectedModels,
            selectedState: backendParams.state || '',
            selectedCity: backendParams.city || '',
            selectedDealer: backendParams.dealer || '',
            selectedDealerId: backendParams.dealer_id || '',
            selectedDealerName: backendParams.dealer_name || '',
            pagePath: '/vehicles',
            canonicalPath,
            robotsMeta: canonicalQs ? 'noindex, follow' : 'index, follow'
        });
    } catch (error) {
        logBackendError('Vehicles Route Error', req, error);
        if (error.response?.status === 400) {
            return res.status(400).render('pages/errors/400', {
                pagePath: '/vehicles',
                canonicalPath: '/vehicles',
                robotsMeta: 'noindex, nofollow'
            });
        }
        res.status(500).render('pages/errors/500', {
            pagePath: '/vehicles',
            canonicalPath: '/vehicles',
            robotsMeta: 'noindex, nofollow'
        });
    }
});

app.get('/search', searchLimiter, async (req, res) => {
    // 1. Unique variable for the incoming query string
    const vinQuery = pickFirstString(req.query.vin).toUpperCase();
    const isFullVin = FULL_VIN_REGEX.test(vinQuery);
    const isPartialVin = PARTIAL_VIN_REGEX.test(vinQuery);

    if (!isFullVin && !isPartialVin) {
        const isTooShort = vinQuery.length > 0 && vinQuery.length < 3 && /^[A-Z0-9]+$/.test(vinQuery);
        return res.status(400).render('pages/errors/400', {
            errorTitle: 'Invalid VIN',
            errorMessage: isTooShort
                ? 'Please enter a full 17-character VIN or at least 3 characters for a partial VIN search.'
                : 'Please check your VIN for errors. New builds may take some time to appear on the website.',
            pagePath: '/search',
            canonicalPath: '/search',
            robotsMeta: 'noindex, nofollow'
        });
    }

    try {
        // Pass vinQuery to the backend
        const response = await axiosInstance.get(`${baseURL}/search`, { params: { vin: vinQuery } });

        if (isPartialVin) {
            const partialResult = response.data || {};
            if (partialResult.match === 'single' && typeof partialResult.vin === 'string' && FULL_VIN_REGEX.test(partialResult.vin)) {
                return res.redirect(`/search?vin=${encodeURIComponent(partialResult.vin)}`);
            }
            if (partialResult.match === 'multiple') {
                return res.redirect(`/vehicles?vin=${encodeURIComponent(vinQuery)}`);
            }
            return res.status(400).render('pages/errors/400', {
                errorTitle: 'No Matching VIN Found',
                errorMessage: 'Please check your VIN for errors. New builds may take some time to appear on the website.',
                pagePath: '/search',
                canonicalPath: '/search',
                robotsMeta: 'noindex, nofollow'
            });
        }

        const vin_data = response.data;

        if (!Array.isArray(vin_data) || vin_data.length === 0) {
            return res.status(400).render('pages/errors/400', {
                pagePath: '/search',
                canonicalPath: '/search',
                robotsMeta: 'noindex, nofollow'
            });
        }

        // 2. Unique variable for the data object
        const vehicle = vin_data[0]; 
        let verifiedRpoImages = [];

        if (vehicle.rpo_codes && Array.isArray(vehicle.rpo_codes)) {
            const modelUpper = vehicle.model?.toUpperCase() || '';
            const vehicleTrim = vehicle.trim || '';
            
            vehicle.rpo_codes.forEach(rpoCode => {
                const candidates = getRpoImageCandidates(modelUpper, vehicleTrim, rpoCode, vehicle.rpo_codes, vehicle.modelYear || vehicle.year);
                if (candidates.some(key => localRpoImageMap[key])) {
                    verifiedRpoImages.push(rpoCode);
                }
            });
        }

        vin_data.forEach(v => v.msrp = formatCurrency(v.msrp));

        let formattedModel = vehicle.model;
        if (formattedModel === 'CT4' || formattedModel === 'CT5') {
            formattedModel = 'CT4-CT5';
        } else if (formattedModel.startsWith('CORVETTE')) {
            formattedModel = 'CORVETTE';
        } else if (formattedModel.startsWith('HUMMER EV')) {
            formattedModel = 'HUMMER EV';
        } else if (formattedModel === 'ESCALADE ESV') {
            formattedModel = 'ESCALADE';
        }

        const stickerFolders = Array.from(new Set([
            `${formattedModel}_${vehicle.modelYear}`,
            `${vehicle.model}_${vehicle.modelYear}`
        ]));

        let hasSticker = false;
        let resolvedStickerFolder = stickerFolders[0];
        for (const folder of stickerFolders) {
            const baseStickerDir = path.resolve(__dirname, 'public', 'window-stickers', folder);
            const absoluteStickerPath = path.resolve(baseStickerDir, `${vehicle.vin}.pdf`);
            const relativeStickerPath = path.relative(baseStickerDir, absoluteStickerPath);
            if (!relativeStickerPath.startsWith('..') && !path.isAbsolute(relativeStickerPath)) {
                try {
                    await fs.promises.access(absoluteStickerPath);
                    hasSticker = true;
                    resolvedStickerFolder = folder;
                    break;
                } catch (err) {}
            }
        }
        const stickerPath = `/window-stickers/${resolvedStickerFolder}/${vehicle.vin}.pdf`; 

        res.render('pages/search', {
            vin_data,
            hasSticker,
            stickerPath,
            verifiedRpoImages,
            colorMap: modules.colorMap,
            intColor: modules.intColor,
            vinIntColor: modules.vinIntColor,
            vinExtColor: modules.vinExtColor,
            pagePath: '/search',
            canonicalPath: `/search?vin=${vinQuery}`,
            robotsMeta: 'noindex, nofollow'
        });
    } catch (error) {
        // Output the VIN and only the error message to keep the logs clean
        console.error('Search Route Error for VIN [%s]:', vinQuery, error.message);
        if (error.response?.status === 429 || error.status === 429) {
            return renderRateLimitPage(req, res);
        }
        if (error.response?.status >= 500 || !error.response) {
            return res.status(500).render('pages/errors/500', {
                error: 'Internal Server Error',
                pagePath: '/search',
                canonicalPath: '/search',
                robotsMeta: 'noindex, nofollow'
            });
        }
        res.status(400).render('pages/errors/400', {
            pagePath: '/search',
            canonicalPath: '/search',
            robotsMeta: 'noindex, nofollow'
        });
    }
});

app.get('/calendar-activity', blockDirectApiAccess, async (req, res) => {
    try {
        const response = await axiosInstance.get(`${baseURL}/calendar-activity`, {
            params: pickStringParams(req.query, CALENDAR_ACTIVITY_PARAMS)
        });
        res.set('Cache-Control', 'private, max-age=300');
        res.json(response.data);
    } catch (error) {
        logBackendError('Calendar Activity Error', req, error);
        res.status(500).json({ error: 'Failed to fetch calendar activity' });
    }
});

app.get('/daily-stats', blockDirectApiAccess, async (req, res) => {
    try {
        const response = await axiosInstance.get(`${baseURL}/daily-stats`, {
            params: pickStringParams(req.query, DAILY_STATS_PARAMS)
        });
        res.set('Cache-Control', 'private, max-age=300');
        res.json(response.data);
    } catch (error) {
        logBackendError('Daily Stats API Error', req, error);
        res.status(500).json({ error: 'Failed to fetch daily stats' });
    }
});

app.get('/stats', async (req, res) => {
    try {
        const category = pickFirstString(req.query.category) || 'daily';
        const isDashboard = ['daily', 'monthly', 'yearly'].includes(category);

        if (isDashboard) {
            // Fetch Dashboard Data (Daily/Monthly/Yearly)
            const dailyStatsParams = pickStringParams(req.query, DAILY_STATS_PARAMS);
            const [statsResponse, wheelsResponse] = await Promise.all([
                axiosInstance.get(`${baseURL}/daily-stats`, { params: dailyStatsParams }),
                axiosInstance.get(`${baseURL}/wheels`)
            ]);
            
            res.render('pages/stats', {
                category: category,
                stats: statsResponse.data,
                all_models: wheelsResponse.data.model,
                selectedModel: pickFirstString(req.query.model),
                selectedTrim: pickFirstString(req.query.trim),
                selectedModelYear: pickFirstString(req.query.modelYear), // NEW: Capture selected MY
                selectedOrderType: pickFirstString(req.query.orderType) || 'all',
                available_model_years: statsResponse.data.available_model_years || [], // NEW: Pass down the list
                intColor: modules.intColor,
                pagePath: '/stats',
                canonicalPath: '/stats'
            });
        } else {
            // Fetch Rankings/Trends Data (Color/Engine/Production)
            const queryParams = pickStringParams(req.query, STATS_BACKEND_PARAMS);
            if (category === 'interior') queryParams.interiorRPOs = Object.keys(modules.intColor).join(',');
            const response = await axiosInstance.get(`${baseURL}/stats`, { params: queryParams });
            const data = response.data;
            
            const stats_data = Array.isArray(data.stats_data) ? data.stats_data : [];
            stats_data.forEach(item => item.total_count = formatCurrency(item.total_count));

            const canonicalSource = pickStringParams(req.query, [...STATS_BACKEND_PARAMS, 'state', 'city']);
            const statsCanonicalParams = new URLSearchParams();
            for (const k of Object.keys(canonicalSource).sort()) {
                statsCanonicalParams.set(k, canonicalSource[k]);
            }
            const statsCanonicalQs = statsCanonicalParams.toString();
            const statsCanonicalPath = statsCanonicalQs ? `/stats?${statsCanonicalQs}` : '/stats';

            res.render('pages/stats', {
                category: data.category || category,
                stats_data,
                dealers_data: data.dealers_data || [],
                dealer_summary: data.dealer_summary || {},
                year_list: data.year || [],
                model_list: data.model || [],
                body_list: data.body || [],
                trim_list: data.trim || [],
                engine_list: data.engine || [],
                trans_list: data.trans || [],
                drivetrain_list: data.drivetrain || [],
                selectedYear: pickFirstString(req.query.year),
                selectedModel: pickFirstString(req.query.model),
                selectedBody: pickFirstString(req.query.body),
                selectedTrim: pickFirstString(req.query.trim),
                selectedEngine: pickFirstString(req.query.engine),
                selectedTrans: pickFirstString(req.query.trans),
                selectedDrivetrain: pickFirstString(req.query.drivetrain),
                selectedState: pickFirstString(req.query.state),
                selectedCity: pickFirstString(req.query.city),
                intColor: modules.intColor,
                pagePath: '/stats',
                canonicalPath: statsCanonicalPath
            });
        }
    } catch (error) {
        logBackendError('Error in /stats', req, error);
        res.status(500).render('pages/errors/500', {
            error: 'Internal Server Error',
            pagePath: '/stats',
            canonicalPath: '/stats',
            robotsMeta: 'noindex, nofollow'
        });
    }
});

app.get('/rpos', (req, res) => {
    res.render('pages/rpos', { pagePath: '/rpos', canonicalPath: '/rpos' });
});

app.get('/wheels', async (req, res) => {
    try {
        const response = await axiosInstance.get(`${baseURL}/wheels`);
        res.render('pages/wheels', {
            model_list: response.data.model,
            pagePath: '/wheels',
            canonicalPath: '/wheels'
        });
    } catch (error) {
        logBackendError('Error in /wheels', req, error);
        res.status(500).render('pages/errors/500', {
            error: 'Internal Server Error',
            pagePath: '/wheels',
            canonicalPath: '/wheels',
            robotsMeta: 'noindex, nofollow'
        });
    }
});

app.get('/query', (req, res, next) => {
    res.set('X-Robots-Tag', 'noindex, nofollow');
    next();
}, authLimiter, requireAdmin, (req, res) => {
    res.render('pages/query', {
        canonicalPath: '/query',
        pagePath: '/query',
        robotsMeta: 'noindex, nofollow',
        colorMap: modules.colorMap || {},
        vinExtColor: modules.vinExtColor || {},
        turnstileVerified: isTurnstileQueryVerified(req)
    });
});

app.post('/ai-query', apiLimiter, requireAdmin, blockDirectApiAccess, async (req, res) => {
    try {
        const userPrompt = typeof req.body.prompt === 'string' ? req.body.prompt.trim() : '';

        if (!userPrompt) {
            return res.status(400).json({ error: 'Please enter a valid query.' });
        }

        if (userPrompt.length > 200) {
            return res.status(400).json({ error: 'Query is too long (maximum 200 characters).' });
        }

        // Reject obvious keyboard-mash / repeated-char spam before hitting backend
        if (/(.)\1{7,}/i.test(userPrompt) || /^[^\s]{60,}$/.test(userPrompt)) {
            return res.status(400).json({ error: 'Invalid query format.' });
        }

        // Verify Cloudflare Turnstile on the user's first query (subsequent queries in session skip captcha)
        let verifiedSession = isTurnstileQueryVerified(req);
        if (!verifiedSession) {
            const turnstileToken = req.body.turnstileToken || req.body['cf-turnstile-response'];
            if (!turnstileToken) {
                return res.status(403).json({
                    error: 'Please complete the Cloudflare security check before running your first query.',
                    requireTurnstile: true
                });
            }

            const verified = await verifyTurnstile(turnstileToken, getClientIp(req));
            if (!verified) {
                return res.status(403).json({
                    error: 'Security check failed or expired. Please complete the Cloudflare check again.',
                    requireTurnstile: true
                });
            }

            setTurnstileQueryCookie(req, res);
            verifiedSession = true;
        }

        // --- LOGGING LOGIC ---
        const timestamp = new Date().toLocaleString('en-US', { timeZone: 'America/Chicago' }); 
        const sanitizedPromptLog = userPrompt.replace(/[\r\n]+/g, ' ');
        const logEntry = `[${timestamp}] ${sanitizedPromptLog}\n`;
        const logFilePath = path.join(__dirname, 'query_logs.txt');

        fs.appendFile(logFilePath, logEntry, (err) => {
            if (err) console.error("Failed to write to query log:", err);
        });
        // ---------------------

        const response = await axiosInstance.post(`${baseURL}/ai-query`, { 
            prompt: userPrompt 
        });

        res.json({
            ...response.data,
            turnstileVerified: true
        });
    } catch (error) {
        console.error("AI Query Error:", error.response?.data || error.message);
        const statusCode = error.response?.status || 500;
        const backendError = error.response?.data?.error;
        res.status(statusCode).json({
            error: backendError || 'AI query failed',
            details: error.response?.data?.details || 'Unable to process AI query.',
            generated_sql: error.response?.data?.generated_sql,
            turnstileVerified: isTurnstileQueryVerified(req)
        });
    }
});

// app.post('/api/rarity', async (req, res) => {
//     try {
//         const response = await axiosInstance.post(`${baseURL}/api/rarity`, { Options: req.body.Options });
//         res.json(response.data);
//     } catch (error) {
//         res.status(500).json({ error: 'Rarity fetch failed' });
//     }
// });

// --- ERROR HANDLING ---

app.use((req, res) => {
    res.status(404).render('pages/errors/404', {
        pagePath: '/404',
        canonicalPath: req.path || '/404',
        robotsMeta: 'noindex, nofollow'
    });
});

app.use((err, req, res, next) => {
    console.error(err.stack);
    if (err.status === 429 || err.statusCode === 429) {
        return renderRateLimitPage(req, res);
    }
    res.status(500).render('pages/errors/500', {
        error: 'Internal Server Error',
        pagePath: '/500',
        canonicalPath: req.path || '/500',
        robotsMeta: 'noindex, nofollow'
    });
});

const port = 80;
app.listen(port, "0.0.0.0", () => {
    console.log(`Server running on port ${port}`);
});











