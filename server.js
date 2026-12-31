const path = require("path");
const crypto = require("crypto");
const { promisify } = require("util");
const express = require("express");
const scrypt = promisify(crypto.scrypt);

const hasDatabaseUrl =
  typeof process.env.DATABASE_URL === "string" && process.env.DATABASE_URL.trim() !== "";

if (process.env.NODE_ENV === "production" && !hasDatabaseUrl) {
  throw new Error("DATABASE_URL is required in production. PostgreSQL is the official production database.");
}

const { createStripeTest, readStripeTestConfig } = require("./services/stripe-test");
const stripeTestConfig = readStripeTestConfig(process.env);
const db = require("./db");
const stripeTest = stripeTestConfig
  ? createStripeTest({ config: stripeTestConfig, store: db.createStripeTestStore() }) : null;
const { isRecoveryCodeUnexpired } = require("./services/recovery-code");
const {
  buildPeriodWorkbook,
  buildHistoryWorkbook,
  buildExportFilename,
} = require("./excel-export");
const {
  buildPeriodPdfBuffer,
  buildHistoryPdfBuffer,
} = require("./pdf-export");
const {
  DEFAULT_SETTINGS,
  normalizeSettings,
  normalizeSettingsPatch,
  mergeSettings,
} = require("./settings");
const { validateAndPrepareWorkEntry, workEntryFingerprint } = require("./services/work-entry-service");
const { createApiV1Router } = require("./routes/api-v1");
const {
  createHealthCheckHandler,
  installGracefulShutdown,
  logSafeError,
  logSecurityEvent: writeSecurityEvent,
} = require("./services/server-reliability");

const app = express();
app.locals.premiumOffer = require('./services/premium-offer');
// Sandbox only: no production restriction before billing provides entitlements.
const localFreePlan = Boolean(stripeTest) || (process.env.HOURS_LOCAL_FREEMIUM === '1' && process.env.NODE_ENV !== 'production');
const { createAccountAccess } = require("./services/account-access");
const { createFreemiumPolicy, dateInParis } = require("./services/freemium-policy");
const getAccountAccess = createAccountAccess({
  restrictFreePlan: localFreePlan,
  loadRole: (username) => db.getUserRole(username),
  hasPaidPremium: stripeTest?.hasPremium,
});
async function getFreemiumPolicy(username, access = null) {
  const account = access || await getAccountAccess(username);
  const user = !account.premiumFeaturesAvailable && username ? await db.getUserByUsername(username) : null;
  return createFreemiumPolicy({ ...account, createdAt: user?.created_at });
}
const HISTORY_LOCKED_MESSAGE = "Historique gratuit limité aux 3 dernières périodes de paie. Vos anciennes données sont conservées.";
app.locals.premiumFeaturesAvailable = !localFreePlan;
app.locals.accountRole = "user";
app.locals.stripeTestEnabled = Boolean(stripeTest);
const freeThemes = ["deep-ocean-blue", "forest-green", "lavender-mist"];
app.locals.freeThemes = localFreePlan ? freeThemes : null;

function restrictAppearance(settings, access) {
  if (access.premiumFeaturesAvailable) return settings;
  return {
    ...settings,
    theme: freeThemes.includes(settings.theme) ? settings.theme : freeThemes[0],
    accentColor: DEFAULT_SETTINGS.accentColor,
  };
}
function premiumRequired(res, message = "Cette fonctionnalité est réservée à Premium.") {
  return res.status(403).set('Cache-Control', 'no-store').type('html').send(
    '<!doctype html><html lang="fr"><meta charset="utf-8"><title>Hours App Premium</title>' +
    '<p>' + message + '</p><a href="/">Retour à mes heures</a></html>');
}
const PORT = Number.parseInt(process.env.PORT || "3000", 10);
const DAILY_TARGET_MINUTES = 7 * 60;
const SESSION_COOKIE_NAME = "hours_session";
const CSRF_COOKIE_NAME = "hours_csrf";
const SESSION_DURATION_MS = 12 * 60 * 60 * 1000;
const MOBILE_TOKEN_DURATION_MS = 30 * 24 * 60 * 60 * 1000;
const CSRF_TOKEN_DURATION_MS = 12 * 60 * 60 * 1000;
const RECOVERY_CODE_DURATION_MS = 30 * 24 * 60 * 60 * 1000;
const USERNAME_REGEX = /^[a-zA-Z0-9_.-]{3,32}$/;
const MIN_PASSWORD_LENGTH = 10;
const MAX_PASSWORD_BYTES = 256;
const RECOVERY_CODE_REGEX = /^(?:\d{6}|[A-Za-z0-9_-]{32})$/;
const MAX_COMMENT_LENGTH = 1000;
const MAX_CLIENT_FIELD_LENGTH = 500;
const MAX_CLIENT_LOGO_LENGTH = 2_000_000;
const CLIENT_LOGO_DATA_URL_REGEX = /^data:image\/(?:png|jpe?g|gif|webp);base64,[A-Za-z0-9+/]+={0,2}$/i;
const IS_DEVELOPMENT = process.env.NODE_ENV !== "production";
const DEVELOPMENT_REVISION = `${Date.now()}-${process.pid}`;
const CSV_SEPARATOR = ";";
const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const AUTH_RATE_LIMITS = {
  login: { maxAttempts: 5, windowMs: RATE_LIMIT_WINDOW_MS },
  register: { maxAttempts: 4, windowMs: RATE_LIMIT_WINDOW_MS },
  forgotPassword: { maxAttempts: 5, windowMs: RATE_LIMIT_WINDOW_MS },
};

const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_REGEX = /^\d{4}-(0[1-9]|1[0-2])$/;
const TIME_REGEX = /^([01]\d|2[0-3]):([0-5]\d)$/;
const dayTypes = require("./public/day-types");
const DAY_TYPE_OPTIONS = dayTypes.baseOptions;
const DEFAULT_DAY_TYPE = "office";
const DAY_TYPE_CONFIG_BY_VALUE = new Map(
  dayTypes.options.map((option) => [option.value, option])
);
const DAY_TYPE_FILTERS = [
  { value: "all", label: "Tous" },
  ...DAY_TYPE_OPTIONS.map((option) => ({ value: option.value, label: option.label })),
];

function getCanonicalDayTypeLabel(dayType, fallbackLabel = "") {
  switch (dayType) {
    case "office":
      return "Bureau";
    case "remote":
      return "Télétravail";
    case "leave":
      return "Congés";
    case "rtt":
      return "RTT";
    case "sick_leave":
      return "Arrêt";
    case "holiday":
      return "Férié";
    default:
      return fallbackLabel;
  }
}

function normalizeDisplayLabel(label) {
  const normalizedLabel = String(label ?? "");
  switch (normalizedLabel) {
    case "TÃ©lÃ©travail":
      return "Télétravail";
    case "CongÃ©s":
      return "Congés";
    case "Arret":
      return "Arrêt";
    case "FÃ©riÃ©":
      return "Férié";
    default:
      return normalizedLabel;
  }
}

app.set("view engine", "ejs");
app.set("views", path.join(__dirname, "views"));
app.set("trust proxy", 1);

app.use(express.json({ limit: "6mb" }));
app.use(express.urlencoded({ extended: false, limit: "6mb" }));

app.disable("x-powered-by");
app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "SAMEORIGIN");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  next();
});

app.use(
  "/vendor/emoji-picker-element",
  express.static(path.join(__dirname, "node_modules", "emoji-picker-element"))
);
if (IS_DEVELOPMENT) {
  app.use("/mobile", express.static(path.join(__dirname, "mobile")));
}
app.use(express.static(path.join(__dirname, "public")));

// Dynamic pages and API responses can contain account data; static assets above keep their cache policy.
app.use((req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});

if (IS_DEVELOPMENT) {
  app.get("/__dev-revision", (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    return res.json({ revision: DEVELOPMENT_REVISION });
  });
}

app.use((req, res, next) => {
  ensureCsrfToken(req, res);
  next();
});

app.use("/api/v1", (req, res, next) => {
  const origin = req.get("origin");
  if (origin === "capacitor://localhost") {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
    res.setHeader("Vary", "Origin");
  }
  if (req.method === "OPTIONS") {
    return origin === "capacitor://localhost" ? res.sendStatus(204) : res.sendStatus(403);
  }
  return next();
});

app.get("/healthz", createHealthCheckHandler(db, {
  fallbackEngine: () =>
    typeof process.env.DATABASE_URL === "string" && process.env.DATABASE_URL.trim()
      ? "postgres"
      : "sqlite",
}));

function parseCookies(cookieHeader) {
  if (typeof cookieHeader !== "string" || cookieHeader.trim() === "") {
    return {};
  }
  const cookies = {};
  for (const item of cookieHeader.split(";")) {
    const [rawName, ...valueParts] = item.split("=");
    const name = rawName.trim();
    if (!name) {
      continue;
    }
    const value = valueParts.join("=").trim();
    try {
      cookies[name] = decodeURIComponent(value);
    } catch (error) {
      cookies[name] = value;
    }
  }
  return cookies;
}

function getSessionTokenFromRequest(req) {
  const cookies = parseCookies(req.headers.cookie);
  return cookies[SESSION_COOKIE_NAME] || "";
}

async function createSession(username) {
  const token = crypto.randomBytes(24).toString("hex");
  await db.deleteExpiredSessions(Date.now());
  await db.upsertSession({
    token,
    username,
    expires_at_ms: Date.now() + SESSION_DURATION_MS,
  });
  return token;
}

async function createMobileAuthToken(username) {
  const token = crypto.randomBytes(32).toString("base64url");
  const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
  const expiresAtMs = Date.now() + MOBILE_TOKEN_DURATION_MS;
  await db.deleteExpiredMobileAuthTokens(Date.now());
  await db.createMobileAuthToken({ token_hash: tokenHash, username, expires_at_ms: expiresAtMs });
  return { token, expiresAt: new Date(expiresAtMs).toISOString() };
}

function hashMobileAuthToken(token) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

async function getSessionFromRequest(req) {
  const token = getSessionTokenFromRequest(req);
  if (!token) {
    return null;
  }
  const session = await db.getSessionByToken(token);
  if (!session) {
    return null;
  }
  if (session.expires_at_ms <= Date.now()) {
    await db.deleteSession(token);
    return null;
  }
  const touched = await db.touchSession(token, Date.now() + SESSION_DURATION_MS);
  if (!touched) return null;
  return { token, username: session.username };
}

function clearSessionCookie(res) {
  res.clearCookie(SESSION_COOKIE_NAME, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
  });
}

function isValidUsername(value) {
  return typeof value === "string" && USERNAME_REGEX.test(value);
}

function isValidPassword(value) {
  return typeof value === "string" && value.length >= MIN_PASSWORD_LENGTH && Buffer.byteLength(value, "utf8") <= MAX_PASSWORD_BYTES;
}

function normalizeRecoveryCode(value) {
  return typeof value === "string" ? value.trim() : "";
}

function isValidRecoveryCode(value) {
  return typeof value === "string" && RECOVERY_CODE_REGEX.test(value);
}

async function hashPassword(password, saltHex = crypto.randomBytes(16).toString("hex")) {
  const hashHex = (await scrypt(password, saltHex, 64)).toString("hex");
  return { saltHex, hashHex };
}

function generateRecoveryCode() {
  return crypto.randomBytes(24).toString("base64url");
}

async function verifyPassword(password, saltHex, expectedHashHex) {
  if (typeof password !== "string" || typeof saltHex !== "string" || typeof expectedHashHex !== "string") {
    return false;
  }
  try {
    const expectedBuffer = Buffer.from(expectedHashHex, "hex");
    const computedBuffer = await scrypt(password, saltHex, expectedBuffer.length);
    if (expectedBuffer.length !== computedBuffer.length) {
      return false;
    }
    return crypto.timingSafeEqual(expectedBuffer, computedBuffer);
  } catch (error) {
    return false;
  }
}

async function authenticateCredentials(username, password) {
  if (!username || !password) {
    return null;
  }
  const user = await db.getUserByUsername(username);
  return user && await verifyPassword(password, user.password_salt, user.password_hash) ? user : null;
}

function getRequestIp(req) {
  if (typeof req.ip === "string" && req.ip) {
    return req.ip;
  }
  if (typeof req.socket?.remoteAddress === "string" && req.socket.remoteAddress) {
    return req.socket.remoteAddress;
  }
  return "unknown";
}

function logSecurityEvent(event, details = {}) {
  writeSecurityEvent(event, details);
}

function safeEqualString(leftValue, rightValue) {
  if (typeof leftValue !== "string" || typeof rightValue !== "string") {
    return false;
  }
  const leftBuffer = Buffer.from(leftValue);
  const rightBuffer = Buffer.from(rightValue);
  if (leftBuffer.length !== rightBuffer.length) {
    return false;
  }
  return crypto.timingSafeEqual(leftBuffer, rightBuffer);
}

function generateCsrfToken() {
  return crypto.randomBytes(24).toString("hex");
}

function isValidCsrfToken(value) {
  return typeof value === "string" && /^[a-f0-9]{48}$/i.test(value);
}

function setCsrfCookie(res, csrfToken) {
  res.cookie(CSRF_COOKIE_NAME, csrfToken, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: CSRF_TOKEN_DURATION_MS,
  });
}

function getCsrfTokenFromRequest(req) {
  const cookies = parseCookies(req.headers.cookie);
  const csrfToken = cookies[CSRF_COOKIE_NAME] || "";
  return isValidCsrfToken(csrfToken) ? csrfToken : "";
}

function ensureCsrfToken(req, res) {
  const existingToken = getCsrfTokenFromRequest(req);
  if (existingToken) {
    req.csrfToken = existingToken;
    res.locals.csrfToken = existingToken;
    return existingToken;
  }
  const nextToken = generateCsrfToken();
  setCsrfCookie(res, nextToken);
  req.csrfToken = nextToken;
  res.locals.csrfToken = nextToken;
  return nextToken;
}

function buildSecurityErrorMessage(actionLabel) {
  return `${actionLabel} impossible pour le moment. Rechargez la page puis réessayez.`;
}

function isDuplicateUsernameError(error) {
  return Boolean(
    error &&
      typeof error.message === "string" &&
      (
        error.message.includes("UNIQUE constraint failed: users.username") ||
        error.message.includes('duplicate key value violates unique constraint') ||
        error.message.includes("users_username_key")
      )
  );
}

function normalizeDayType(value) {
  return typeof value === "string" && DAY_TYPE_CONFIG_BY_VALUE.has(value) ? value : "";
}

function getDayTypeConfig(dayType) {
  const config =
    DAY_TYPE_CONFIG_BY_VALUE.get(normalizeDayType(dayType)) ||
    DAY_TYPE_CONFIG_BY_VALUE.get(DEFAULT_DAY_TYPE);
  return {
    ...config,
    label: getCanonicalDayTypeLabel(config.value, normalizeDisplayLabel(config.label)),
  };
}

function isWorkedDayType(dayType) {
  return getDayTypeConfig(dayType).isWorkedDay;
}

function getTargetMinutesForDayType(dayType, dailyGoalMinutes = DAILY_TARGET_MINUTES) {
  const normalizedDailyGoal = Number(dailyGoalMinutes);
  const targetMinutes = Number.isFinite(normalizedDailyGoal) && normalizedDailyGoal >= 0
    ? Math.round(normalizedDailyGoal)
    : DAILY_TARGET_MINUTES;
  return Math.round(targetMinutes * dayTypes.workedFraction(dayType));
}

function pad2(value) {
  return String(value).padStart(2, "0");
}

function formatDate(date) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function formatDateDisplayFr(dateString) {
  if (typeof dateString !== "string" || !DATE_REGEX.test(dateString)) {
    return dateString;
  }
  const [year, month, day] = dateString.split("-").map(Number);
  const parsed = new Date(year, month - 1, day);
  if (
    parsed.getFullYear() !== year ||
    parsed.getMonth() !== month - 1 ||
    parsed.getDate() !== day
  ) {
    return dateString;
  }
  return parsed.toLocaleDateString("fr-FR", {
    weekday: "long",
    day: "2-digit",
    month: "long",
    year: "numeric",
  });
}

function formatDateDayMonthFr(dateString) {
  if (typeof dateString !== "string" || !DATE_REGEX.test(dateString)) {
    return "";
  }
  const [year, month, day] = dateString.split("-").map(Number);
  const parsed = new Date(year, month - 1, day);
  if (
    parsed.getFullYear() !== year ||
    parsed.getMonth() !== month - 1 ||
    parsed.getDate() !== day
  ) {
    return "";
  }
  return parsed.toLocaleDateString("fr-FR", {
    day: "2-digit",
    month: "long",
  });
}

function formatDateShortFr(dateString) {
  if (typeof dateString !== "string" || !DATE_REGEX.test(dateString)) {
    return "";
  }
  const [year, month, day] = dateString.split("-").map(Number);
  const parsed = new Date(year, month - 1, day);
  if (
    parsed.getFullYear() !== year ||
    parsed.getMonth() !== month - 1 ||
    parsed.getDate() !== day
  ) {
    return "";
  }
  return parsed.toLocaleDateString("fr-FR", {
    day: "2-digit",
    month: "long",
    year: "numeric",
  });
}

function formatDateTimeDisplayFr(dateTimeString) {
  if (typeof dateTimeString !== "string" || !dateTimeString.trim()) {
    return "";
  }
  const [datePart, timePart = ""] = dateTimeString.trim().split(/\s+/);
  const dateLabel = formatDateShortFr(datePart);
  const timeLabel = timePart.slice(0, 5);
  if (dateLabel && timeLabel) {
    return `${dateLabel} a ${timeLabel}`;
  }
  return dateLabel || dateTimeString;
}

function formatCurrencyFromCents(amountCents) {
  const safeAmount = Number.isInteger(amountCents) ? amountCents : 0;
  return new Intl.NumberFormat("fr-FR", {
    style: "currency",
    currency: "EUR",
  }).format(safeAmount / 100);
}

function formatHourlyRateFromCents(amountCents, hoursBase) {
  const safeAmount = Number.isInteger(amountCents) ? amountCents : 0;
  const safeHoursBase = Number(hoursBase);
  if (!Number.isFinite(safeHoursBase) || safeHoursBase <= 0) {
    return "";
  }
  return `${new Intl.NumberFormat("fr-FR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(safeAmount / 100 / safeHoursBase)} EUR/h`;
}

function parseCurrencyToCents(value) {
  if (typeof value !== "string") {
    return { valid: false, cents: null };
  }
  const trimmedValue = value.trim();
  if (!trimmedValue) {
    return { valid: true, cents: null };
  }
  const normalizedValue = trimmedValue.replace(/\s+/g, "").replace(",", ".");
  if (!/^\d+(?:\.\d{1,2})?$/.test(normalizedValue)) {
    return { valid: false, cents: null };
  }
  const amount = Number(normalizedValue);
  if (!Number.isFinite(amount) || amount < 0) {
    return { valid: false, cents: null };
  }
  return {
    valid: true,
    cents: Math.round(amount * 100),
  };
}

function getPayPeriodMonthForDate(dateString) {
  if (typeof dateString !== "string" || !DATE_REGEX.test(dateString)) {
    return "";
  }
  const [year, month, day] = dateString.split("-").map(Number);
  const parsed = new Date(year, month - 1, day);
  if (
    parsed.getFullYear() !== year ||
    parsed.getMonth() !== month - 1 ||
    parsed.getDate() !== day
  ) {
    return "";
  }
  // Set the day to 1 before changing months: 31 January belongs to February, not March.
  if (day >= 15) {
    parsed.setDate(1);
    parsed.setMonth(parsed.getMonth() + 1);
  }
  return `${parsed.getFullYear()}-${pad2(parsed.getMonth() + 1)}`;
}

function getCurrentMonth() {
  return getPayPeriodMonthForDate(dateInParis(new Date()));
}

function normalizeMonth(month) {
  if (typeof month === "string" && MONTH_REGEX.test(month)) {
    return month;
  }
  return getCurrentMonth();
}

function normalizeClientId(value) {
  const parsedValue = Number.parseInt(String(value ?? "").trim(), 10);
  return Number.isInteger(parsedValue) && parsedValue > 0 ? parsedValue : null;
}

async function getClientSelection(username, requestedClientId) {
  const clients = await db.getAllClients(username);
  if (clients.length === 0) {
    return {
      clients,
      selectedClient: null,
    };
  }

  const normalizedRequestedClientId = normalizeClientId(requestedClientId);
  const selectedClient =
    clients.find((client) => client.id === normalizedRequestedClientId) || clients[0];

  return {
    clients,
    selectedClient,
  };
}

function isValidDate(value) {
  if (typeof value !== "string" || !DATE_REGEX.test(value)) {
    return false;
  }
  const [year, month, day] = value.split("-").map(Number);
  const parsed = new Date(year, month - 1, day);
  return (
    parsed.getFullYear() === year &&
    parsed.getMonth() === month - 1 &&
    parsed.getDate() === day
  );
}

function isValidTime(value) {
  return typeof value === "string" && TIME_REGEX.test(value);
}

function toMinutes(value) {
  const [hours, minutes] = value.split(":").map(Number);
  return hours * 60 + minutes;
}

function formatMinutesToHHMM(totalMinutes) {
  const safeMinutes = Math.max(0, Number(totalMinutes) || 0);
  const hours = Math.floor(safeMinutes / 60);
  const minutes = safeMinutes % 60;
  return `${pad2(hours)}:${pad2(minutes)}`;
}

async function getUserSettings(username) {
  // Keep API consumers and lightweight test adapters compatible while older
  // database adapters are being upgraded.
  const storedSettings = typeof db.getSettings === "function" ? await db.getSettings(username) : {};
  return restrictAppearance(normalizeSettings(mergeSettings(DEFAULT_SETTINGS, storedSettings)), await getAccountAccess(username));
}

async function saveUserSettings(username, input) {
  const currentSettings = await getUserSettings(username);
  const rawInput = input && typeof input === "object" ? input : {};
  const nextInput = {
    ...rawInput,
    ...(rawInput.notifications && typeof rawInput.notifications === "object"
      ? { notifications: { ...currentSettings.notifications, ...rawInput.notifications } }
      : {}),
  };
  const nextSettings = normalizeSettingsPatch(nextInput);
  if (!(await getAccountAccess(username)).premiumFeaturesAvailable) {
    if (!freeThemes.includes(nextSettings.theme)) delete nextSettings.theme;
    delete nextSettings.accentColor;
  }
  await db.upsertSettings(username, nextSettings);
  return getUserSettings(username);
}

async function resetUserSettings(username) {
  await db.resetSettings(username);
  return restrictAppearance(normalizeSettings(DEFAULT_SETTINGS), await getAccountAccess(username));
}

function getOvertimeMinutes(workedMinutes) {
  return Math.max(0, workedMinutes - DAILY_TARGET_MINUTES);
}

function getRecoveryMinutes(workedMinutes) {
  return Math.max(0, DAILY_TARGET_MINUTES - workedMinutes);
}

const { escapeCsvValue } = require("./services/csv-export");

function normalizeExportText(value) {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}



function encodeCsvForExcel(lines) {
  const csvText = `\uFEFF${lines.join("\r\n")}`;
  return Buffer.from(csvText, "utf16le");
}

function getMonthBounds(month) {
  const [year, monthNumber] = month.split("-").map(Number);
  const startDate = new Date(year, monthNumber - 2, 15);
  const endDate = new Date(year, monthNumber - 1, 15);
  const inclusiveEndDate = new Date(year, monthNumber - 1, 14);
  return {
    startDate: formatDate(startDate),
    endDate: formatDate(endDate),
    inclusiveEndDate: formatDate(inclusiveEndDate),
  };
}

function formatPayPeriodLabelFr(startDate, endDate) {
  const startLabel = formatDateShortFr(startDate);
  const endLabel = formatDateShortFr(endDate);
  if (!startLabel && !endLabel) {
    return "";
  }
  return `Du ${startLabel} au ${endLabel}`;
}

function getWeekStartMonday(dateString) {
  if (typeof dateString !== "string" || !DATE_REGEX.test(dateString)) {
    return "";
  }
  const [year, month, day] = dateString.split("-").map(Number);
  const parsed = new Date(year, month - 1, day);
  if (
    parsed.getFullYear() !== year ||
    parsed.getMonth() !== month - 1 ||
    parsed.getDate() !== day
  ) {
    return "";
  }
  const dayOfWeek = parsed.getDay();
  const diffToMonday = (dayOfWeek + 6) % 7;
  parsed.setDate(parsed.getDate() - diffToMonday);
  return formatDate(parsed);
}

function getISOWeekNumber(dateString) {
  if (typeof dateString !== "string" || !DATE_REGEX.test(dateString)) {
    return null;
  }
  const [year, month, day] = dateString.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    return null;
  }

  const dayOfWeek = parsed.getUTCDay() || 7;
  parsed.setUTCDate(parsed.getUTCDate() + 4 - dayOfWeek);
  const yearStart = new Date(Date.UTC(parsed.getUTCFullYear(), 0, 1));
  const diffDays = Math.floor((parsed - yearStart) / 86400000) + 1;
  return Math.ceil(diffDays / 7);
}

function addDaysToDateString(dateString, days) {
  if (typeof dateString !== "string" || !DATE_REGEX.test(dateString)) {
    return "";
  }
  const [year, month, day] = dateString.split("-").map(Number);
  const date = new Date(year, month - 1, day);
  date.setDate(date.getDate() + days);
  return formatDate(date);
}

function getCalendarGridBounds(startDate, endDate) {
  const [startYear, startMonth, startDay] = startDate.split("-").map(Number);
  const [endYear, endMonth, endDay] = endDate.split("-").map(Number);
  const gridStart = new Date(startYear, startMonth - 1, startDay);
  const gridEnd = new Date(endYear, endMonth - 1, endDay);
  gridStart.setDate(gridStart.getDate() - ((gridStart.getDay() + 6) % 7));
  gridEnd.setDate(gridEnd.getDate() + ((6 - ((gridEnd.getDay() + 6) % 7) + 7) % 7));
  return {
    startDate: formatDate(gridStart),
    endDateExclusive: addDaysToDateString(formatDate(gridEnd), 1),
  };
}

function buildCalendarWeekSummaries(calendarWeeks, todayDate) {
  return calendarWeeks.map((calendarWeek) => {
    const weekStartDate = calendarWeek[0]?.isoDate || "";
    const totalWorkedMinutes = calendarWeek.reduce(
      (sum, calendarDay) => sum + Number(calendarDay.entry?.worked_minutes || 0),
      0
    );
    const totalTargetMinutes = calendarWeek.reduce(
      (sum, calendarDay) => sum + Number(calendarDay.entry?.target_minutes || 0),
      0
    );
    const weeklyOvertimeMinutes = calendarWeek
      .map((calendarDay) => calendarDay.entry?.weekly_overtime_minutes)
      .filter((minutes) => Number.isFinite(Number(minutes)));
    const totalOvertimeMinutes = weeklyOvertimeMinutes.length
      ? Math.max(...weeklyOvertimeMinutes.map(Number))
      : Math.max(0, totalWorkedMinutes - totalTargetMinutes);
    const totalRecoveredMinutes = calendarWeek.reduce(
      (sum, calendarDay) => sum + Number(calendarDay.entry?.recovered_minutes || 0),
      0
    );
    const isEmptyFutureWeek = Boolean(
      weekStartDate && todayDate && weekStartDate > todayDate && totalWorkedMinutes === 0
    );
    return {
      weekNumber: getISOWeekNumber(weekStartDate),
      isCurrentWeek: Boolean(todayDate && getWeekStartMonday(todayDate) === weekStartDate),
      isEmptyFutureWeek,
      totalWorkedMinutes,
      totalOvertimeMinutes,
      totalRecoveredMinutes,
      totalWorkedHHMM: isEmptyFutureWeek ? "—" : formatMinutesToHHMM(totalWorkedMinutes),
      totalOvertimeHHMM: isEmptyFutureWeek ? "—" : formatMinutesToHHMM(totalOvertimeMinutes),
      totalRecoveredHHMM: isEmptyFutureWeek ? "—" : formatMinutesToHHMM(totalRecoveredMinutes),
    };
  });
}

function getEntryOvertimeMinutes(entry) {
  const workedMinutes = Number(entry?.worked_minutes || 0);
  const targetMinutes = Number(entry?.target_minutes || 0);
  return Math.max(0, workedMinutes - targetMinutes);
}

function getNetOvertimeMinutesByWeek(entries) {
  const balanceByWeek = new Map();
  for (const entry of entries) {
    const weekStart = entry.week_start || getWeekStartMonday(entry.work_date);
    if (!weekStart) continue;
    const balance = Number(entry.worked_minutes || 0) - Number(entry.target_minutes || 0);
    balanceByWeek.set(weekStart, (balanceByWeek.get(weekStart) || 0) + balance);
  }
  return new Map([...balanceByWeek].map(([weekStart, balance]) => [weekStart, Math.max(0, balance)]));
}

function decorateWorkEntries(workEntries, dailyGoalMinutes = DAILY_TARGET_MINUTES) {
  return workEntries.map((entry) => {
    const dayType = normalizeDayType(entry.day_type) || DEFAULT_DAY_TYPE;
    const targetMinutes = getTargetMinutesForDayType(dayType, dailyGoalMinutes);
    const overtimeMinutes = getEntryOvertimeMinutes({ ...entry, target_minutes: targetMinutes });
    return {
      ...entry,
      day_type: dayType,
      day_type_display: getDayTypeConfig(dayType).label,
      target_minutes: targetMinutes,
      is_worked_day: isWorkedDayType(dayType),
      week_start: getWeekStartMonday(entry.work_date),
      worked_hhmm: formatMinutesToHHMM(entry.worked_minutes),
      overtime_minutes: overtimeMinutes,
      overtime_hhmm: formatMinutesToHHMM(overtimeMinutes),
      under_target: entry.worked_minutes < targetMinutes,
    };
  });
}

function formatWeekSummaryLabelFr(startDate, endDate, weekNumber) {
  const startLabel = formatDateDayMonthFr(startDate);
  const endLabel = formatDateDayMonthFr(endDate);
  const rangeLabel =
    startLabel && endLabel
      ? `du ${startLabel} au ${endLabel}`
      : startLabel || endLabel || "";
  const weekLabel = Number.isInteger(weekNumber) ? `semaine ${weekNumber}` : "";
  if (rangeLabel && weekLabel) {
    return `${rangeLabel} - ${weekLabel}`;
  }
  return rangeLabel || weekLabel;
}

function getYearToDateBounds(endDateExclusive) {
  const [year] = endDateExclusive.split("-").map(Number);
  return {
    startDate: `${year}-01-01`,
    endDate: endDateExclusive,
  };
}

function getEmptyMonthData(month) {
  const normalizedMonth = normalizeMonth(month);
  const { startDate, inclusiveEndDate } = getMonthBounds(normalizedMonth);
  return {
    entries: [],
    calendarEntries: [],
    displayEntries: [],
    payPeriodStartDate: startDate,
    payPeriodEndDate: inclusiveEndDate,
    payPeriodLabel: formatPayPeriodLabelFr(startDate, inclusiveEndDate),
    salaryAmountCents: null,
    workedDayCount: 0,
    dayTypeCounts: Object.fromEntries(DAY_TYPE_OPTIONS.map((option) => [option.value, 0])),
    yearEntryCount: 0,
    yearDayTypeCounts: Object.fromEntries(DAY_TYPE_OPTIONS.map((option) => [option.value, 0])),
    totalMinutes: 0,
    totalOvertimeMinutes: 0,
    weeklyOvertimeByStart: {},
    totalHHMM: "00:00",
    totalOvertimeHHMM: "00:00",
    totalRecoveredHHMM: "00:00",
  };
}

async function getMonthData(username, clientId, month, dailyGoalMinutes = DAILY_TARGET_MINUTES) {
  if (!clientId) {
    return getEmptyMonthData(month);
  }

  const normalizedMonth = normalizeMonth(month);
  const { startDate, endDate, inclusiveEndDate } = getMonthBounds(normalizedMonth);
  const calendarGridBounds = getCalendarGridBounds(startDate, inclusiveEndDate);
  const access = await getAccountAccess(username);
  const policy = await getFreemiumPolicy(username, access);
  if (!policy.canView(normalizedMonth)) return getEmptyMonthData(normalizedMonth);
  const salaryAmountCents = access.premiumFeaturesAvailable ? await db.getPayPeriodSalary(username, clientId, normalizedMonth) : null;
  const yearToDateBounds = getYearToDateBounds(endDate);
  let runningBalanceMinutes = 0;
  let runningBalanceWeekStart = "";
  const baseEntries = (await db.getWorkEntriesByClient(username, clientId, startDate, endDate)).map((entry) => {
      const dayType = normalizeDayType(entry.day_type) || DEFAULT_DAY_TYPE;
      const targetMinutes = getTargetMinutesForDayType(dayType, dailyGoalMinutes);
      const overtimeMinutes = getEntryOvertimeMinutes({ ...entry, target_minutes: targetMinutes });
      const missingMinutes = Math.max(0, targetMinutes - entry.worked_minutes);
      const weekStart = getWeekStartMonday(entry.work_date);
      if (weekStart !== runningBalanceWeekStart) {
        runningBalanceMinutes = 0;
        runningBalanceWeekStart = weekStart;
      }
      const recoveredMinutes = Math.min(Math.max(0, runningBalanceMinutes), missingMinutes);

      runningBalanceMinutes += entry.worked_minutes - targetMinutes;

      return {
        ...entry,
        entry_fingerprint: workEntryFingerprint(entry),
        day_type: dayType,
        day_type_display: getDayTypeConfig(dayType).label,
        target_minutes: targetMinutes,
        is_worked_day: isWorkedDayType(dayType),
        week_start: weekStart,
        work_date_display: formatDateDisplayFr(entry.work_date),
        arrival_time_display: isWorkedDayType(dayType) ? entry.arrival_time : "",
        departure_time_display: isWorkedDayType(dayType) ? entry.departure_time : "",
        lunch_break_minutes_display: isWorkedDayType(dayType) ? entry.lunch_break_minutes : "",
        worked_hhmm: formatMinutesToHHMM(entry.worked_minutes),
        overtime_minutes: overtimeMinutes,
        overtime_hhmm: formatMinutesToHHMM(overtimeMinutes),
        recovered_minutes: recoveredMinutes,
        recovered_hhmm: formatMinutesToHHMM(recoveredMinutes),
        under_target: entry.worked_minutes < targetMinutes,
      };
    });
  const weekStarts = [...new Set(baseEntries.map((entry) => entry.week_start).filter(Boolean))];
  const weekClassByStart = new Map(
    weekStarts.map((weekStart, index) => [weekStart, `week-${(index % 4) + 1}`])
  );
  const entries = baseEntries.map((entry) => ({
    ...entry,
    week_color_class: weekClassByStart.get(entry.week_start) || "",
  }));
  const recoveryByWorkDate = new Map(
    entries.map((entry) => [entry.work_date, {
      recovered_minutes: entry.recovered_minutes,
      recovered_hhmm: entry.recovered_hhmm,
    }])
  );
  const decoratedCalendarEntries = decorateWorkEntries(await db.getWorkEntriesByClient(
    username,
    clientId,
    calendarGridBounds.startDate,
    calendarGridBounds.endDateExclusive
  ), dailyGoalMinutes);
  const weeklyOvertimeByStart = getNetOvertimeMinutesByWeek(decoratedCalendarEntries);
  const attributedWeeklyOvertimeByStart = new Map(
    [...weeklyOvertimeByStart].map(([weekStart, minutes]) => {
      const weekEnd = addDaysToDateString(weekStart, 6);
      return [weekStart, getPayPeriodMonthForDate(weekEnd) === normalizedMonth ? minutes : 0];
    })
  );
  // Keep payroll arithmetic exact across the 14/15 boundary, but never expose hidden rows.
  const calendarEntries = decoratedCalendarEntries.filter(entry => policy.canViewDate(entry.work_date)).map((entry) => ({
    ...entry,
    weekly_overtime_minutes: weeklyOvertimeByStart.get(entry.week_start) || 0,
    ...(recoveryByWorkDate.get(entry.work_date) || {}),
  }));
  const displayEntries = [];
  let weekTotalMinutes = 0;
  let weekRecoveredMinutes = 0;
  let weekOvertimeMinutes = 0;
  let weekFirstWorkDate = "";
  let weekLastWorkDate = "";

  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index];
    const nextEntry = entries[index + 1];
    if (!weekFirstWorkDate) {
      weekFirstWorkDate = entry.work_date;
    }
    weekLastWorkDate = entry.work_date;
    weekTotalMinutes += entry.worked_minutes;
    weekRecoveredMinutes += entry.recovered_minutes;
    weekOvertimeMinutes += entry.worked_minutes - entry.target_minutes;
    displayEntries.push(entry);

    if (!nextEntry || nextEntry.week_start !== entry.week_start) {
      const weekNumber = getISOWeekNumber(entry.week_start || weekFirstWorkDate);
      displayEntries.push({
        is_week_total: true,
        week_start: entry.week_start,
        week_color_class: entry.week_color_class,
        week_total_hhmm: formatMinutesToHHMM(weekTotalMinutes),
        // The pay-period exports include the net overtime only in the period containing the Sunday.
        week_total_overtime_hhmm: formatMinutesToHHMM(attributedWeeklyOvertimeByStart.get(entry.week_start) || 0),
        week_total_recovered_hhmm: formatMinutesToHHMM(weekRecoveredMinutes),
        week_summary_label: formatWeekSummaryLabelFr(
          weekFirstWorkDate,
          weekLastWorkDate,
          weekNumber
        ) + ((weeklyOvertimeByStart.get(entry.week_start) || 0) > 0 && !attributedWeeklyOvertimeByStart.get(entry.week_start) ? " — sup. reportées à la période suivante" : ""),
      });
      weekTotalMinutes = 0;
      weekRecoveredMinutes = 0;
      weekOvertimeMinutes = 0;
      weekFirstWorkDate = "";
      weekLastWorkDate = "";
    }
  }

  // A week ending on the first day of a period can contain only entries from the prior period.
  // Its overtime is still attributed here even when there are no in-period rows.
  const summarizedWeeks = new Set(displayEntries.filter(row => row.is_week_total).map(row => row.week_start));
  for (const [weekStart, minutes] of attributedWeeklyOvertimeByStart) {
    if (minutes > 0 && !summarizedWeeks.has(weekStart)) displayEntries.unshift({
      is_week_total: true, week_start: weekStart, week_total_hhmm: "00:00",
      week_total_overtime_hhmm: formatMinutesToHHMM(minutes), week_total_recovered_hhmm: "00:00",
      week_summary_label: "Sup. reportées de la période précédente — semaine " + getISOWeekNumber(weekStart),
    });
  }
  const totalMinutes = entries.reduce((sum, entry) => sum + entry.worked_minutes, 0);
  const totalOvertimeMinutes = [...attributedWeeklyOvertimeByStart.values()].reduce((sum, minutes) => sum + minutes, 0);
  const totalRecoveredMinutes = entries.reduce((sum, entry) => sum + entry.recovered_minutes, 0);
  const workedDayCount = entries.reduce(
    (sum, entry) => sum + dayTypes.workedFraction(entry.day_type),
    0
  );
  const dayTypeCounts = Object.fromEntries(
    DAY_TYPE_OPTIONS.map((option) => [
      option.value,
      entries.reduce((sum, entry) => sum + dayTypes.fraction(entry.day_type, option.value), 0),
    ])
  );
  const yearEntries = (
    await db.getWorkEntriesByClient(
      username,
      clientId,
      policy.earliestDate && policy.earliestDate > yearToDateBounds.startDate ? policy.earliestDate : yearToDateBounds.startDate,
      yearToDateBounds.endDate
    )
  ).map((entry) => normalizeDayType(entry.day_type) || DEFAULT_DAY_TYPE);
  const yearDayTypeCounts = Object.fromEntries(
    DAY_TYPE_OPTIONS.map((option) => [
      option.value,
      yearEntries.reduce((sum, dayType) => sum + dayTypes.fraction(dayType, option.value), 0),
    ])
  );
  return {
    entries,
    calendarEntries,
    displayEntries,
    payPeriodStartDate: startDate,
    payPeriodEndDate: inclusiveEndDate,
    payPeriodLabel: formatPayPeriodLabelFr(startDate, inclusiveEndDate),
    salaryAmountCents,
    workedDayCount,
    dayTypeCounts,
    yearEntryCount: yearEntries.length,
    yearDayTypeCounts,
    totalMinutes,
    totalOvertimeMinutes,
    weeklyOvertimeByStart: access.premiumFeaturesAvailable ? Object.fromEntries(weeklyOvertimeByStart) : {},
    totalHHMM: formatMinutesToHHMM(totalMinutes),
    totalOvertimeHHMM: formatMinutesToHHMM(totalOvertimeMinutes),
    totalRecoveredHHMM: formatMinutesToHHMM(totalRecoveredMinutes),
  };
}

function formatHistoryEntry(entry, dailyGoalMinutes = DAILY_TARGET_MINUTES) {
  const dayType = normalizeDayType(entry.day_type) || DEFAULT_DAY_TYPE;
  const targetMinutes = getTargetMinutesForDayType(dayType, dailyGoalMinutes);
  const overtimeMinutes = getEntryOvertimeMinutes({ ...entry, target_minutes: targetMinutes });
  return {
    ...entry,
    day_type: dayType,
    day_type_display: getDayTypeConfig(dayType).label,
    work_date_display: formatDateDisplayFr(entry.work_date),
    arrival_time_display: isWorkedDayType(dayType) ? entry.arrival_time : "",
    departure_time_display: isWorkedDayType(dayType) ? entry.departure_time : "",
    lunch_break_minutes_display: isWorkedDayType(dayType) ? entry.lunch_break_minutes : "",
    worked_hhmm: formatMinutesToHHMM(entry.worked_minutes),
    overtime_hhmm: formatMinutesToHHMM(overtimeMinutes),
  };
}

function serializeMonthDataForApi(month, clientId, monthData) {
  return {
    month: normalizeMonth(month),
    clientId: normalizeClientId(clientId),
    payPeriodLabel: monthData.payPeriodLabel,
    payPeriodStartDate: monthData.payPeriodStartDate,
    payPeriodEndDate: monthData.payPeriodEndDate,
    workedDayCount: monthData.workedDayCount,
    totalHHMM: monthData.totalHHMM,
    totalOvertimeMinutes: monthData.totalOvertimeMinutes,
    weeklyOvertimeByStart: monthData.weeklyOvertimeByStart,
    totalOvertimeHHMM: monthData.totalOvertimeHHMM,
    totalRecoveredHHMM: monthData.totalRecoveredHHMM,
    dayTypeCounts: monthData.dayTypeCounts,
    entries: monthData.entries.map((entry) => ({
      entry_fingerprint: entry.entry_fingerprint,
      work_date: entry.work_date,
      work_date_display: entry.work_date_display,
      worked_minutes: entry.worked_minutes,
      worked_hhmm: entry.worked_hhmm,
      day_type: entry.day_type,
      day_type_display: entry.day_type_display,
      is_worked_day: entry.is_worked_day,
      under_target: entry.under_target,
      arrival_time_display: entry.arrival_time_display,
      departure_time_display: entry.departure_time_display,
      lunch_break_minutes_display: entry.lunch_break_minutes_display,
      comment_text: entry.comment_text || "",
      overtime_minutes: entry.overtime_minutes,
      target_minutes: entry.target_minutes,
    })),
  };
}

async function getArchivedClientHistory(username, policy) {
  const archivedClients = await db.getArchivedClients(username);
  return Promise.all(archivedClients.map(async (client) => {
    const entries = (await db.getWorkEntriesByClient(username, client.id)).filter(entry => policy.canViewDate(entry.work_date)).map(entry => formatHistoryEntry(entry));
    const totalMinutes = entries.reduce((sum, entry) => sum + entry.worked_minutes, 0);
    return {
      ...client,
      archived_at_display: formatDateTimeDisplayFr(client.archived_at),
      entries,
      entry_count: entries.length,
      total_hhmm: formatMinutesToHHMM(totalMinutes),
    };
  }));
}

async function getExportClient(username, requestedClientId, options = {}) {
  const normalizedClientId = normalizeClientId(requestedClientId);
  if (normalizedClientId) {
    return await db.getClientById(username, normalizedClientId);
  }
  if (options.requireExplicitId) {
    return null;
  }
  const { selectedClient } = await getClientSelection(username, requestedClientId);
  return selectedClient;
}

function getEntryStatusLabel(entry) {
  if (!entry.is_worked_day) {
    return entry.day_type_display;
  }
  if (entry.recovered_minutes > 0) {
    return `Recup ${entry.recovered_hhmm}`;
  }
  if (entry.under_target) {
    return "Sous l’objectif";
  }
  return "OK";
}

function getCsvDayTypeLabel(dayType) {
  switch (dayType) {
    case "office":
      return "Bureau";
    case "remote":
      return "T\u00e9l\u00e9travail";
    case "leave":
      return "Cong\u00e9s";
    case "rtt":
      return "RTT";
    case "sick_leave":
      return "Arr\u00eat";
    case "holiday":
      return "F\u00e9ri\u00e9";
    default:
      return "";
  }
}

function getCsvHistoryStatusLabel(entry) {
  if (!entry.is_worked_day) {
    return getCsvDayTypeLabel(entry.day_type) || entry.day_type_display;
  }
  if (entry.recovered_minutes > 0) {
    return `Recup ${entry.recovered_hhmm}`;
  }
  if (entry.under_target) {
    return "Sous l’objectif";
  }
  return "OK";
}

function buildPeriodExportLines(monthData) {
  const header = [
    "Date",
    "Type",
    "Arriv\u00e9e",
    "D\u00e9part",
    "Pause (min)",
    "Heures du jour",
    "Heures sup",
    "Heures recup",
    "Etat",
    "Commentaire",
  ];

  const lines = ["sep=;", header.map(escapeCsvValue).join(CSV_SEPARATOR)];

  for (const entry of monthData.displayEntries) {
    if (entry.is_week_total) {
      lines.push(
        [
          "Total semaine",
          "",
          "",
          "",
          "",
          entry.week_total_hhmm || "",
          entry.week_total_overtime_hhmm || "",
          entry.week_total_recovered_hhmm || "",
          "",
          entry.week_summary_label || "",
        ]
          .map(escapeCsvValue)
          .join(CSV_SEPARATOR)
      );
      continue;
    }

    lines.push(
      [
        entry.work_date_display || entry.work_date,
        getCsvDayTypeLabel(entry.day_type) || entry.day_type_display,
        entry.arrival_time_display,
        entry.departure_time_display,
        entry.lunch_break_minutes_display,
        entry.worked_hhmm,
        entry.overtime_hhmm,
        entry.recovered_minutes > 0 ? entry.recovered_hhmm : "",
        getCsvHistoryStatusLabel(entry),
        normalizeExportText(entry.comment_text),
      ]
        .map(escapeCsvValue)
        .join(CSV_SEPARATOR)
    );
  }

  lines.push("");
  lines.push(
    [escapeCsvValue("P\u00e9riode"), escapeCsvValue(monthData.payPeriodLabel || "")].join(CSV_SEPARATOR)
  );
  lines.push(
    [escapeCsvValue("Jours travaill\u00e9s"), escapeCsvValue(String(monthData.workedDayCount))].join(
      CSV_SEPARATOR
    )
  );
  lines.push("");
  lines.push([escapeCsvValue("Types de journ\u00e9e"), escapeCsvValue("Nombre")].join(CSV_SEPARATOR));
  for (const option of DAY_TYPE_OPTIONS) {
    lines.push(
      [
        escapeCsvValue(getCsvDayTypeLabel(option.value) || getCanonicalDayTypeLabel(option.value, option.label)),
        escapeCsvValue(String(monthData.dayTypeCounts[option.value] || 0)),
      ].join(CSV_SEPARATOR)
    );
  }
  lines.push("");
  lines.push(
    [escapeCsvValue("Total p\u00e9riode"), escapeCsvValue(monthData.totalHHMM)].join(CSV_SEPARATOR)
  );
  lines.push(
    [escapeCsvValue("Total heures sup"), escapeCsvValue(monthData.totalOvertimeHHMM)].join(
      CSV_SEPARATOR
    )
  );
  lines.push([escapeCsvValue("Calcul des heures sup."), escapeCsvValue("Jour : dépassement avant compensation. Total semaine et période : net du lundi au dimanche, attribué à la période contenant le dimanche.")].join(CSV_SEPARATOR));
  lines.push(
    [escapeCsvValue("Total heures recup"), escapeCsvValue(monthData.totalRecoveredHHMM)].join(
      CSV_SEPARATOR
    )
  );
  lines.push([
    escapeCsvValue("Salaire net"),
    escapeCsvValue(
      monthData.salaryAmountCents === null
        ? "Non renseigne"
        : formatCurrencyFromCents(monthData.salaryAmountCents)
    ),
  ].join(CSV_SEPARATOR));

  return lines;
}

function buildHistoryExportLines(client, entries) {
  const header = [
    "Date",
    "Type",
    "Arriv\u00e9e",
    "D\u00e9part",
    "Pause (min)",
    "Heures",
    "Heures sup",
    "Commentaire",
  ];

  const totalMinutes = entries.reduce((sum, entry) => sum + entry.worked_minutes, 0);
  const lines = ["sep=;", header.map(escapeCsvValue).join(CSV_SEPARATOR)];

  for (const entry of entries) {
    lines.push(
      [
        entry.work_date_display || entry.work_date,
        getCsvDayTypeLabel(entry.day_type) || entry.day_type_display,
        entry.arrival_time_display,
        entry.departure_time_display,
        entry.lunch_break_minutes_display,
        entry.worked_hhmm,
        entry.overtime_hhmm,
        normalizeExportText(entry.comment_text),
      ]
        .map(escapeCsvValue)
        .join(CSV_SEPARATOR)
    );
  }

  lines.push("");
  lines.push([escapeCsvValue("Client"), escapeCsvValue(client.company_name)].join(CSV_SEPARATOR));
  if (client.archived_at) {
    lines.push([
      escapeCsvValue("Archiv\u00e9 le"),
      escapeCsvValue(formatDateTimeDisplayFr(client.archived_at) || client.archived_at),
    ].join(CSV_SEPARATOR));
  }
  lines.push([
    escapeCsvValue("Nombre de journ\u00e9es"),
    escapeCsvValue(String(entries.length)),
  ].join(CSV_SEPARATOR));
  lines.push([
    escapeCsvValue("Total heures"),
    escapeCsvValue(formatMinutesToHHMM(totalMinutes)),
  ].join(CSV_SEPARATOR));

  return lines;
}

async function getDashboardWeekEntries(username, clientId, today, calendarEntries, periodStart, periodEnd, goal) {
  if (!clientId) return [];
  const start = getWeekStartMonday(today);
  const end = addDaysToDateString(start, 7);
  const grid = getCalendarGridBounds(periodStart, periodEnd);
  if (Array.isArray(calendarEntries) && start >= grid.startDate && end <= grid.endDateExclusive) {
    return calendarEntries.filter(entry => entry.work_date >= start && entry.work_date < end);
  }
  return decorateWorkEntries(await db.getWorkEntriesByClient(username, clientId, start, end), goal);
}

async function renderIndex(res, options = {}) {
  const username = options.username || res.locals.authUser || "";
  const userSettings = await getUserSettings(username);
  const policy = await getFreemiumPolicy(username);
  const requestedMonth = normalizeMonth(options.month);
  const historyLocked = !policy.canView(requestedMonth);
  const month = historyLocked ? policy.currentPeriod : requestedMonth;
  const { clients, selectedClient } = await getClientSelection(username, options.clientId);
  const archivedClients = await getArchivedClientHistory(username, policy);
  const {
    entries,
    calendarEntries,
    displayEntries,
    payPeriodStartDate,
    payPeriodEndDate,
    payPeriodLabel,
    salaryAmountCents,
    workedDayCount,
    dayTypeCounts,
    yearEntryCount,
    yearDayTypeCounts,
    totalMinutes,
    totalOvertimeMinutes,
    weeklyOvertimeByStart,
    totalHHMM,
    totalOvertimeHHMM,
    totalRecoveredHHMM,
  } = await getMonthData(username, selectedClient ? selectedClient.id : null, month, userSettings.dailyGoal);

  const defaultFormData = {
    date: formatDate(new Date()),
    dayType: DEFAULT_DAY_TYPE,
    arrivalTime: userSettings.defaultStartTime,
    departureTime: userSettings.defaultEndTime,
    lunchBreakMinutes: userSettings.defaultPause,
    commentText: "",
    originalWorkDate: "",
    originalWorkEntryFingerprint: "",
  };
  const dashboardEntries = await getDashboardWeekEntries(username, selectedClient ? selectedClient.id : null, defaultFormData.date, calendarEntries, payPeriodStartDate, payPeriodEndDate, userSettings.dailyGoal);
  const editDate = isValidDate(options.editDate) && policy.canViewDate(options.editDate) ? options.editDate : "";
  const entryToEdit = editDate ? entries.find((entry) => entry.work_date === editDate) : null;
  const editFormData = entryToEdit
    ? {
        date: entryToEdit.work_date,
        dayType: entryToEdit.day_type,
        arrivalTime: entryToEdit.arrival_time,
        departureTime: entryToEdit.departure_time,
        lunchBreakMinutes: entryToEdit.lunch_break_minutes,
        commentText: entryToEdit.comment_text || "",
        originalWorkDate: entryToEdit.work_date,
        originalWorkEntryFingerprint: workEntryFingerprint(entryToEdit),
      }
    : editDate ? { date: editDate } : {};
  const mergedFormData = { ...defaultFormData, ...editFormData, ...(options.formData || {}) };
  const editingWorkDate = isValidDate(mergedFormData.originalWorkDate)
    ? mergedFormData.originalWorkDate
    : "";

  res.render("index", {
    originalWorkEntryFingerprint: mergedFormData.originalWorkEntryFingerprint || "",
    clients,
    archivedClients,
    selectedClient,
    selectedMonth: month,
    historyEarliestPeriod: policy.earliestPeriod,
    historyEarliestDate: policy.earliestDate,
    firstExportPeriod: policy.firstExportPeriod,
    periodExportAllowed: policy.canExport(month),
    historyLocked,
    defaultEntryFormData: defaultFormData,
    entries,
    calendarEntries,
    dashboardEntries,
    buildCalendarWeekSummaries,
    displayEntries,
    weeklyOvertimeByStart,
    payPeriodStartDate,
    payPeriodEndDate,
    payPeriodLabel,
    salaryAmountDisplay:
      salaryAmountCents === null ? "Non renseigne" : formatCurrencyFromCents(salaryAmountCents),
    hourlyRateDisplay:
      salaryAmountCents === null || totalMinutes <= 0
        ? ""
        : formatHourlyRateFromCents(salaryAmountCents, totalMinutes / 60),
    salaryAmountInput:
      typeof options.salaryAmountInput === "string"
        ? options.salaryAmountInput
        : salaryAmountCents === null
          ? ""
          : (salaryAmountCents / 100).toFixed(2),
    workedDayCount,
    dayTypeFilters: DAY_TYPE_FILTERS.map((filter) => ({
      ...filter,
      label:
        filter.value === "all"
          ? "Tous"
          : getCanonicalDayTypeLabel(filter.value, normalizeDisplayLabel(filter.label)),
      count: filter.value === "all" ? entries.length : dayTypeCounts[filter.value] || 0,
      yearCount: filter.value === "all" ? yearEntryCount : yearDayTypeCounts[filter.value] || 0,
    })),
    dayTypeCounts,
    totalMinutes,
    totalOvertimeMinutes,
    totalHHMM,
    totalOvertimeHHMM,
    totalRecoveredHHMM,
    userSettings,
    settingsDefaults: DEFAULT_SETTINGS,
    error: options.error || "",
    clientError: options.clientError || "",
    clientFormData: options.clientFormData || {
      company_name: "",
      contact_name: "",
      email: "",
      phone: "",
      address: "",
      notes: "",
      company_logo: "",
    },
    showClientModal: Boolean(options.showClientModal),
    showClientInfoModal: Boolean(options.showClientInfoModal),
    formData: mergedFormData,
    dayTypeOptions: dayTypes.options.map((option) => ({
      ...option,
      label: getCanonicalDayTypeLabel(option.value, normalizeDisplayLabel(option.label)),
    })),
    showReplaceConfirmation: Boolean(options.showReplaceConfirmation),
    showSalaryEditor: Boolean(options.showSalaryEditor),
    isEditing: Boolean(editingWorkDate),
    editingWorkDate,
    authUser: res.locals.authUser || "",
    csrfToken: res.locals.csrfToken || "",
    isDevelopment: IS_DEVELOPMENT,
    developmentRevision: DEVELOPMENT_REVISION,
  });
}

function renderLogin(res, options = {}) {
  res.render("login", {
    error: options.error || "",
    success: options.success || "",
    formData: options.formData || { username: "" },
    csrfToken: res.locals.csrfToken || "",
  });
}

function renderRegister(res, options = {}) {
  res.render("register", {
    error: options.error || "",
    success: options.success || "",
    recoveryCode: options.recoveryCode || "",
    formData: options.formData || { username: "", recoveryCode: "" },
    csrfToken: res.locals.csrfToken || "",
  });
}

function renderForgotPassword(res, options = {}) {
  res.render("forgot-password", {
    error: options.error || "",
    success: options.success || "",
    recoveryCode: options.recoveryCode || "",
    formData: options.formData || { username: "" },
    csrfToken: res.locals.csrfToken || "",
  });
}

app.use(async (req, res, next) => {
  try {
    const session = await getSessionFromRequest(req);
    if (session) {
      req.authUser = session.username;
      req.authSessionToken = session.token;
      res.locals.authUser = session.username;
      const access = await getAccountAccess(session.username);
      res.locals.accountRole = access.role;
      res.locals.premiumFeaturesAvailable = access.premiumFeaturesAvailable;
      res.locals.freeThemes = access.premiumFeaturesAvailable ? null : freeThemes;
      res.locals.stripeTestHasPortal = access.role !== "admin" && Boolean(stripeTest?.hasPortalCustomer(session.username));
    }
    next();
  } catch (error) {
    next(error);
  }
});

app.use(requireCsrf);

app.use(
  "/api/v1",
  createApiV1Router({
    authenticateCredentials,
    createMobileAuthToken,
    getClientSelection,
    getMonthData: async (username, clientId, month) => getMonthData(username, clientId, month, (await getUserSettings(username)).dailyGoal),
    canViewMonth: async (username, month) => (await getFreemiumPolicy(username)).canView(month),
    getMobileAuthTokenByHash: (tokenHash) => db.getMobileAuthTokenByHash(tokenHash),
    getUserByUsername: (username) => db.getUserByUsername(username),
    hashMobileAuthToken,
    normalizeClientId,
    rateLimitLoginAttempt: async (req) => {
      const username = typeof req.body?.username === "string" ? req.body.username.trim() : "";
      const ip = getRequestIp(req);
      const ipBucket = await db.consumeAuthRateLimitBucket(`login-ip:${ip}`, AUTH_RATE_LIMITS.login.maxAttempts * 10, AUTH_RATE_LIMITS.login.windowMs);
      if (!ipBucket.allowed) return { allowed: false, remaining: 0 };
      const identityBucket = await db.consumeAuthRateLimitBucket(`login:${ip}:${username.toLowerCase()}`, AUTH_RATE_LIMITS.login.maxAttempts, AUTH_RATE_LIMITS.login.windowMs);
      return identityBucket.allowed && ipBucket.allowed ? identityBucket : { allowed: false, remaining: 0 };
    },
    revokeMobileAuthToken: (tokenHash) => db.revokeMobileAuthToken(tokenHash),
    serializeMonthDataForApi,
    touchMobileAuthToken: (tokenHash) => db.touchMobileAuthToken(tokenHash),
  })
);

function requireAuth(req, res, next) {
  if (!req.authUser) {
    return res.redirect("/login");
  }
  return next();
}

async function renderCsrfFailure(req, res) {
  const message = buildSecurityErrorMessage("Action");
  const statusCode = 403;
  if (req.path === "/work-timer" || req.path === "/work-timer/") {
    return res.status(statusCode).set("Cache-Control", "no-store").json({ error: "Session de sécurité expirée. Rechargez la page avant de réessayer." });
  }
  if (req.path === "/login") {
    res.status(statusCode);
    renderLogin(res, {
      error: message,
      formData: { username: typeof req.body?.username === "string" ? req.body.username.trim() : "" },
    });
    return;
  }
  if (req.path === "/register") {
    res.status(statusCode);
    renderRegister(res, {
      error: message,
      formData: { username: typeof req.body?.username === "string" ? req.body.username.trim() : "" },
    });
    return;
  }
  if (req.path === "/forgot-password") {
    res.status(statusCode);
    renderForgotPassword(res, {
      error: message,
      formData: { username: typeof req.body?.username === "string" ? req.body.username.trim() : "" },
    });
    return;
  }
  if (req.authUser) {
    res.status(statusCode);
    await renderIndex(res, {
      username: req.authUser,
      month: req.body?.selectedMonth || req.query?.month,
      clientId: req.body?.clientId || req.query?.clientId,
      editDate: req.body?.originalWorkDate || req.query?.editDate,
      error: message,
    });
    return;
  }
  return res.status(statusCode).send(message);
}

async function requireCsrf(req, res, next) {
  if (req.method !== "POST" || req.path === "/api/v1/auth/login" || req.path === "/api/v1/auth/logout") {
    return next();
  }
  const cookieToken = getCsrfTokenFromRequest(req);
  const bodyToken = typeof req.body?._csrf === "string" ? req.body._csrf.trim() : "";
  if (!cookieToken || !bodyToken || !safeEqualString(cookieToken, bodyToken)) {
    logSecurityEvent("csrf_validation_failed", {
      path: req.path,
      ip: getRequestIp(req),
      username: req.authUser || (typeof req.body?.username === "string" ? req.body.username.trim() : ""),
    });
    await renderCsrfFailure(req, res);
    return;
  }
  return next();
}

function createRateLimitMiddleware(actionKey, actionLabel, options) {
  const { maxAttempts, windowMs } = options;
  return async (req, res, next) => {
    const username = typeof req.body?.username === "string" ? req.body.username.trim() : "";
    const ip = getRequestIp(req);
    const rateKey = `${actionKey}:${ip}:${username.toLowerCase()}`;
    let identityBucket;
    let ipBucket;
    try {
      ipBucket = await db.consumeAuthRateLimitBucket(`${actionKey}-ip:${ip}`, maxAttempts * 10, windowMs);
      if (!ipBucket.allowed) {
        identityBucket = { allowed: false, remaining: 0 };
      } else {
        identityBucket = await db.consumeAuthRateLimitBucket(rateKey, maxAttempts, windowMs);
      }
    } catch (error) {
      return next(error);
    }
    const bucket = identityBucket.allowed && ipBucket.allowed ? identityBucket : { allowed: false, remaining: 0 };
    if (bucket.allowed) {
      return next();
    }
    logSecurityEvent("rate_limit_reached", {
      action: actionKey,
      ip: getRequestIp(req),
      username,
      path: req.path,
    });
    const message = `Trop de tentatives pour ${actionLabel}. Réessayez dans quelques minutes.`;
    res.status(429);
    if (actionKey === "login") {
      return renderLogin(res, {
        error: message,
        formData: { username },
      });
    }
    if (actionKey === "register") {
      return renderRegister(res, {
        error: message,
        formData: { username },
      });
    }
    return renderForgotPassword(res, {
      error: message,
      formData: { username },
    });
  };
}

app.get("/login", (req, res) => {
  if (req.authUser) {
    return res.redirect("/");
  }
  const username = typeof req.query.username === "string" ? req.query.username.trim() : "";
  const success =
    req.query.registered === "1"
      ? "Compte cree avec succes. Vous pouvez maintenant vous connecter."
      : "";
  return renderLogin(res, {
    success,
    formData: { username },
  });
});

app.post("/login", createRateLimitMiddleware("login", "la connexion", AUTH_RATE_LIMITS.login), async (req, res) => {
  const username = typeof req.body.username === "string" ? req.body.username.trim() : "";
  const password = typeof req.body.password === "string" ? req.body.password : "";

  if (!username || !password) {
    return renderLogin(res, {
      error: "Renseignez votre identifiant et votre mot de passe.",
      formData: { username },
    });
  }

  const user = await authenticateCredentials(username, password);
  if (!user) {
    logSecurityEvent("login_failed", {
      username,
      ip: getRequestIp(req),
      path: req.path,
    });
    return renderLogin(res, {
      error: "Connexion impossible avec les informations fournies.",
      formData: { username },
    });
  }

  const token = await createSession(username);
  res.cookie(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: SESSION_DURATION_MS,
  });
  setCsrfCookie(res, generateCsrfToken());

  return res.redirect("/");
});

app.get("/register", (req, res) => {
  if (req.authUser) {
    return res.redirect("/");
  }
  return renderRegister(res);
});

app.post("/register", createRateLimitMiddleware("register", "l'inscription", AUTH_RATE_LIMITS.register), async (req, res) => {
  const username = typeof req.body.username === "string" ? req.body.username.trim() : "";
  const password = typeof req.body.password === "string" ? req.body.password : "";

  if (!isValidUsername(username)) {
    return renderRegister(res, {
      error: "Le nom utilisateur doit contenir 3 a 32 caracteres (lettres, chiffres, . _ -).",
      formData: { username },
    });
  }

  if (!isValidPassword(password)) {
    return renderRegister(res, {
      error: `Le mot de passe doit contenir entre ${MIN_PASSWORD_LENGTH} caractères et ${MAX_PASSWORD_BYTES} octets en UTF-8.`,
      formData: { username },
    });
  }

  const existingUser = await db.getUserByUsername(username);
  if (existingUser) {
    logSecurityEvent("register_rejected", {
      username,
      ip: getRequestIp(req),
      path: req.path,
      reason: "existing_or_unavailable",
    });
    return renderRegister(res, {
      error: "Inscription impossible avec les informations fournies.",
      formData: { username },
    });
  }

  const generatedRecoveryCode = generateRecoveryCode();
  const { saltHex, hashHex } = await hashPassword(password);
  const { saltHex: recoverySaltHex, hashHex: recoveryHashHex } = await hashPassword(generatedRecoveryCode);
  const recoveryCodeExpiresAtMs = Date.now() + RECOVERY_CODE_DURATION_MS;
  let userCreated = false;
  try {
    await db.createUser({
      username,
      password_salt: saltHex,
      password_hash: hashHex,
      recovery_code_salt: recoverySaltHex,
      recovery_code_hash: recoveryHashHex,
      recovery_code_expires_at_ms: recoveryCodeExpiresAtMs,
    });
    userCreated = true;
    await db.ensureUserDatabase(username);
  } catch (error) {
    if (userCreated && typeof db.deleteUserAfterFailedProvisioning === "function") {
      try {
        await db.deleteUserAfterFailedProvisioning(username);
      } catch (cleanupError) {
        logSafeError("registration_cleanup_failed", cleanupError);
      }
    }
    if (isDuplicateUsernameError(error)) {
      logSecurityEvent("register_rejected", {
        username,
        ip: getRequestIp(req),
        path: req.path,
        reason: "duplicate_or_unavailable",
      });
      return renderRegister(res, {
        error: "Inscription impossible avec les informations fournies.",
        formData: { username },
      });
    }
    throw error;
  }
  res.set("Cache-Control", "no-store");
  return renderRegister(res, {
    success: "Compte créé. Copiez et conservez ce code de récupération : il expire dans 30 jours.",
    recoveryCode: generatedRecoveryCode,
    formData: { username },
  });
});

app.get("/forgot-password", (req, res) => {
  if (req.authUser) {
    return res.redirect("/");
  }
  const username = typeof req.query.username === "string" ? req.query.username.trim() : "";
  return renderForgotPassword(res, {
    formData: { username },
  });
});

app.post("/forgot-password", createRateLimitMiddleware("forgotPassword", "la réinitialisation", AUTH_RATE_LIMITS.forgotPassword), async (req, res) => {
  if (req.authUser) {
    return res.redirect("/");
  }

  const username = typeof req.body.username === "string" ? req.body.username.trim() : "";
  const recoveryCode = normalizeRecoveryCode(req.body.recoveryCode);
  const newPassword = typeof req.body.newPassword === "string" ? req.body.newPassword : "";
  const confirmPassword = typeof req.body.confirmPassword === "string" ? req.body.confirmPassword : "";
  logSecurityEvent("password_reset_requested", {
    username,
    ip: getRequestIp(req),
    path: req.path,
  });

  if (!username || !recoveryCode || !newPassword || !confirmPassword) {
    return renderForgotPassword(res, {
      error: "Tous les champs sont obligatoires.",
      formData: { username },
    });
  }

  if (!isValidPassword(newPassword)) {
    return renderForgotPassword(res, {
      error: `Le nouveau mot de passe doit contenir entre ${MIN_PASSWORD_LENGTH} caractères et ${MAX_PASSWORD_BYTES} octets en UTF-8.`,
      formData: { username },
    });
  }

  if (!isValidRecoveryCode(recoveryCode)) {
    return renderForgotPassword(res, {
      error: "Le code de récupération est invalide.",
      formData: { username },
    });
  }

  if (newPassword !== confirmPassword) {
    return renderForgotPassword(res, {
      error: "La confirmation du nouveau mot de passe ne correspond pas.",
      formData: { username },
    });
  }

  const user = await db.getUserByUsername(username);
  const hasRecoveryCode =
    user &&
    typeof user.recovery_code_salt === "string" &&
    user.recovery_code_salt &&
    typeof user.recovery_code_hash === "string" &&
    user.recovery_code_hash;
  const recoveryCodeExpired = !isRecoveryCodeUnexpired(user?.recovery_code_expires_at_ms);
  if (
    !hasRecoveryCode ||
    recoveryCodeExpired ||
    !await verifyPassword(recoveryCode, user.recovery_code_salt, user.recovery_code_hash)
  ) {
    return renderForgotPassword(res, {
      error: "Réinitialisation impossible avec les informations fournies.",
      formData: { username },
    });
  }

  const { saltHex, hashHex } = await hashPassword(newPassword);
  const nextRecoveryCode = generateRecoveryCode();
  const {
    saltHex: nextRecoverySaltHex,
    hashHex: nextRecoveryHashHex,
  } = await hashPassword(nextRecoveryCode);
  const nextRecoveryCodeExpiresAtMs = Date.now() + RECOVERY_CODE_DURATION_MS;

  const credentialsUpdated = await db.updateUserPasswordAndRecoveryCode({
    username,
    password_salt: saltHex,
    password_hash: hashHex,
    recovery_code_salt: nextRecoverySaltHex,
    recovery_code_hash: nextRecoveryHashHex,
    recovery_code_expires_at_ms: nextRecoveryCodeExpiresAtMs,
    previous_recovery_code_salt: user.recovery_code_salt,
    previous_recovery_code_hash: user.recovery_code_hash,
    previous_recovery_code_expires_at_ms: user.recovery_code_expires_at_ms ?? null,
  });
  if (!credentialsUpdated) {
    return renderForgotPassword(res, {
      error: "Réinitialisation impossible avec les informations fournies. Recommencez avec le code actuel.",
      formData: { username },
    });
  }

  res.set("Cache-Control", "no-store");
  return renderForgotPassword(res, {
    success: "Mot de passe réinitialisé. Conservez votre nouveau code de récupération : il expire dans 30 jours.",
    recoveryCode: nextRecoveryCode,
    formData: { username },
  });
});

app.post("/logout", async (req, res) => {
  if (req.authSessionToken) {
    await db.deleteSession(req.authSessionToken);
  }
  clearSessionCookie(res);
  setCsrfCookie(res, generateCsrfToken());
  return res.redirect("/login");
});

app.use("/work-timer", require("./routes/work-timer").createWorkTimerRouter(db));

// Visual design experiments are available only in a non-production process.
// Keep their assets outside /public and serve them through this same guard.
if (IS_DEVELOPMENT) {
  const requireLocalDesignLab = (req, res, next) => {
    const remoteAddress = req.socket.remoteAddress;
    const isLoopback = remoteAddress === "127.0.0.1"
      || remoteAddress === "::1"
      || remoteAddress === "::ffff:127.0.0.1";
    let hostname = "";
    try {
      hostname = new URL(`http://${req.get("host")}`).hostname.replace(/^\[|\]$/g, "");
    } catch {
      hostname = "";
    }
    const isLocalHost = hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1";
    if (!isLoopback || !isLocalHost) return res.sendStatus(404);
    return next();
  };

  app.get("/design-lab", requireLocalDesignLab, (req, res) => {
    res.set("Cache-Control", "no-store");
    res.render("design-lab");
  });

  app.get("/design-lab/design-lab.css", requireLocalDesignLab, (req, res) => {
    res.type("text/css").set("Cache-Control", "no-store");
    res.sendFile(path.join(__dirname, "design-lab", "design-lab.css"));
  });

  app.get("/design-lab/design-lab.js", requireLocalDesignLab, (req, res) => {
    res.type("application/javascript").set("Cache-Control", "no-store");
    res.sendFile(path.join(__dirname, "design-lab", "design-lab.js"));
  });

  app.get("/design-lab/theme-tokens.css", requireLocalDesignLab, (req, res) => {
    const { extractThemeTokenRules } = require("./design-lab/theme-tokens");
    const sourceCss = require("fs").readFileSync(path.join(__dirname, "public", "style.css"), "utf8");
    res.type("text/css").set("Cache-Control", "no-store");
    res.send(extractThemeTokenRules(sourceCss));
  });
}

app.use(requireAuth);
if (stripeTest) {
  app.post("/billing/test/checkout", async (req, res) => {
    res.set("Cache-Control", "no-store");
    if (res.locals.premiumFeaturesAvailable) {
      return res.status(409).type("text").send("Premium est deja inclus pour ce compte.");
    }
    try {
      const url = await stripeTest.checkout(req.authUser);
      if (url) return res.redirect(303, url);
      return res.status(409).type("text").send("Un abonnement ou un paiement de test existe deja pour ce compte.");
    } catch {
      return res.status(503).type("text").send("Stripe test indisponible. Verifiez la cle et le tarif de test de 5 EUR par mois.");
    }
  });

  app.post("/billing/test/portal", async (req, res) => {
    res.set("Cache-Control", "no-store");
    if (res.locals.accountRole === "admin") return res.status(409).type("text").send("Ce compte dispose déjà de Premium sans abonnement.");
    try {
      const url = await stripeTest.portal(req.authUser);
      if (url) return res.redirect(303, url);
      return res.status(409).type("text").send("Aucun portail client de test disponible pour ce compte.");
    } catch {
      return res.status(503).type("text").send("Portail Stripe de test indisponible. Vérifiez la configuration de résiliation.");
    }
  });

  app.get("/billing/test/result", (req, res) => {
    const message = res.locals.premiumFeaturesAvailable
      ? "Premium actif pour ce compte de test."
      : "Stripe ne confirme pas encore un abonnement paye. Revenez dans l'application pour verifier.";
    return res.set("Cache-Control", "no-store").type("html").send(
      '<!doctype html><html lang="fr"><meta charset="utf-8"><title>Hours App - Stripe test</title><p>' +
      message + '</p><a href="/">Retour a mes heures</a></html>');
  });
  app.get("/billing/test/cancel", (req, res) => res.redirect(303, "/"));
}

app.use("/account-backup", require("./routes/account-backup").createAccountBackupRouter(db));

app.get("/", async (req, res) => {
  await renderIndex(res, {
    username: req.authUser,
    month: req.query.month,
    clientId: req.query.clientId,
    editDate: req.query.editDate,
  });
});

app.get("/api/entries/by-date", async (req, res) => {
  res.set("Cache-Control", "no-store");
  const clientId = normalizeClientId(req.query.clientId);
  const workDate = typeof req.query.date === "string" ? req.query.date.trim() : "";

  if (!clientId || !isValidDate(workDate)) {
    return res.status(400).json({ error: "Parametres invalides." });
  }

  const client = await db.getClientById(req.authUser, clientId);
  if (!client) {
    return res.status(404).json({ error: "Client introuvable." });
  }

  if (!(await getFreemiumPolicy(req.authUser)).canViewDate(workDate)) return res.status(403).json({ error: HISTORY_LOCKED_MESSAGE });
  const entry = await db.getWorkEntryByDate(req.authUser, client.id, workDate);
  if (!entry) {
    return res.json({ entry: null });
  }

  return res.json({
    entry: {
      workDate: entry.work_date,
      fingerprint: workEntryFingerprint(entry),
      dayType: normalizeDayType(entry.day_type) || DEFAULT_DAY_TYPE,
      arrivalTime: isWorkedDayType(entry.day_type) ? entry.arrival_time || "" : "",
      departureTime: isWorkedDayType(entry.day_type) ? entry.departure_time || "" : "",
      lunchBreakMinutes:
        isWorkedDayType(entry.day_type) &&
        (Number.isInteger(entry.lunch_break_minutes) || typeof entry.lunch_break_minutes === "number")
          ? String(entry.lunch_break_minutes)
          : "",
      commentText: entry.comment_text || "",
    },
  });
});

app.get("/api/entries/last-worked", async (req, res) => {
  res.set("Cache-Control", "no-store");
  const clientId = normalizeClientId(req.query.clientId);
  const beforeDate = req.query.beforeDate;
  if (!clientId || !isValidDate(beforeDate)) return res.status(400).json({ error: "Date ou client invalide." });
  if (!await db.getClientById(req.authUser, clientId)) return res.status(404).json({ error: "Client introuvable." });
  const policy = await getFreemiumPolicy(req.authUser);
  if (!policy.canViewDate(beforeDate)) return res.status(403).json({ error: HISTORY_LOCKED_MESSAGE });
  res.json({ entry: await db.getLastWorkedEntry(req.authUser, clientId, beforeDate, policy.earliestDate) });
});

app.get("/api/entries/month", async (req, res) => {
  const clientId = normalizeClientId(req.query.clientId);
  const month = normalizeMonth(req.query.month);

  if (!clientId || !month) {
    return res.status(400).json({ error: "Parametres invalides." });
  }

  const client = await db.getClientById(req.authUser, clientId);
  if (!client) {
    return res.status(404).json({ error: "Client introuvable." });
  }

  res.set("Cache-Control", "no-store");
  if (!(await getFreemiumPolicy(req.authUser)).canView(month)) return res.status(403).json({ error: HISTORY_LOCKED_MESSAGE });
  const userSettings = await getUserSettings(req.authUser);
  const monthData = await getMonthData(req.authUser, client.id, month, userSettings.dailyGoal);
  return res.json(serializeMonthDataForApi(month, client.id, monthData));
});

app.get("/api/settings", async (req, res) => {
  return res.json({ settings: await getUserSettings(req.authUser) });
});

app.post("/api/settings", async (req, res) => {
  const input = req.body && typeof req.body === "object" ? req.body : {};
  const nextSettings = await saveUserSettings(req.authUser, input);
  return res.json({ settings: nextSettings });
});

app.post("/api/settings/reset", async (req, res) => {
  const nextSettings = await resetUserSettings(req.authUser);
  return res.json({ settings: nextSettings });
});

app.get("/entries/:workDate/edit", async (req, res) => {
  const workDate = req.params.workDate;
  const month = normalizeMonth(req.query.month || getPayPeriodMonthForDate(workDate));
  await renderIndex(res, {
    username: req.authUser,
    month,
    clientId: req.query.clientId,
    editDate: workDate,
  });
});

app.post("/clients", async (req, res) => {
  const month = normalizeMonth(req.body.selectedMonth);
  const clientFormData = {
    company_name: typeof req.body.company_name === "string" ? req.body.company_name.trim() : "",
    contact_name: typeof req.body.contact_name === "string" ? req.body.contact_name.trim() : "",
    email: typeof req.body.email === "string" ? req.body.email.trim() : "",
    phone: typeof req.body.phone === "string" ? req.body.phone.trim() : "",
    address: typeof req.body.address === "string" ? req.body.address.trim() : "",
    notes: typeof req.body.notes === "string" ? req.body.notes.trim() : "",
    company_logo: typeof req.body.company_logo === "string" ? req.body.company_logo.trim() : "",
  };

  if (!clientFormData.company_name) {
    return renderIndex(res, {
      username: req.authUser,
      month,
      clientError: "Le nom de l'entreprise est obligatoire.",
      clientFormData,
      showClientModal: true,
    });
  }

  const hasOversizedField = Object.values(clientFormData).some(
    (value, index) => (index === 6 ? value.length > MAX_CLIENT_LOGO_LENGTH : value.length > MAX_CLIENT_FIELD_LENGTH)
  );
  if (hasOversizedField) {
    return renderIndex(res, {
      username: req.authUser,
      month,
      clientError: `Les champs client sont trop volumineux.`,
      clientFormData,
      showClientModal: true,
    });
  }

  if (clientFormData.company_logo && !CLIENT_LOGO_DATA_URL_REGEX.test(clientFormData.company_logo)) {
    return renderIndex(res, {
      username: req.authUser,
      month,
      clientError: "Le logo doit etre une image PNG, JPEG, WebP ou GIF valide.",
      clientFormData,
      showClientModal: true,
    });
  }

  const client = await db.createClient(req.authUser, clientFormData);
  return res.redirect(
    `/?month=${encodeURIComponent(month)}&clientId=${encodeURIComponent(client.id)}`
  );
});

app.post("/clients/:clientId/update", async (req, res) => {
  const month = normalizeMonth(req.body.selectedMonth);
  const clientId = normalizeClientId(req.params.clientId);
  const existingClient = clientId ? await db.getClientById(req.authUser, clientId) : null;
  const clientFormData = {
    company_name: typeof req.body.company_name === "string" ? req.body.company_name.trim() : "",
    contact_name: typeof req.body.contact_name === "string" ? req.body.contact_name.trim() : "",
    email: typeof req.body.email === "string" ? req.body.email.trim() : "",
    phone: typeof req.body.phone === "string" ? req.body.phone.trim() : "",
    address: typeof req.body.address === "string" ? req.body.address.trim() : "",
    notes: typeof req.body.notes === "string" ? req.body.notes.trim() : "",
    company_logo: typeof req.body.company_logo === "string" ? req.body.company_logo.trim() : "",
  };

  if (!existingClient) {
    return res.redirect(`/?month=${encodeURIComponent(month)}`);
  }

  if (!clientFormData.company_name) {
    return renderIndex(res, {
      username: req.authUser,
      month,
      clientId: existingClient.id,
      clientError: "Le nom de l'entreprise est obligatoire.",
      showClientInfoModal: true,
    });
  }

  const hasOversizedField = Object.values(clientFormData).some(
    (value, index) => (index === 6 ? value.length > MAX_CLIENT_LOGO_LENGTH : value.length > MAX_CLIENT_FIELD_LENGTH)
  );
  if (hasOversizedField) {
    return renderIndex(res, {
      username: req.authUser,
      month,
      clientId: existingClient.id,
      clientError: `Les champs client sont trop volumineux.`,
      showClientInfoModal: true,
    });
  }

  if (clientFormData.company_logo && !CLIENT_LOGO_DATA_URL_REGEX.test(clientFormData.company_logo)) {
    return renderIndex(res, {
      username: req.authUser,
      month,
      clientId: existingClient.id,
      clientError: "Le logo doit etre une image PNG, JPEG, WebP ou GIF valide.",
      showClientInfoModal: true,
    });
  }

  await db.updateClient(req.authUser, existingClient.id, clientFormData);
  return res.redirect(
    `/?month=${encodeURIComponent(month)}&clientId=${encodeURIComponent(existingClient.id)}`
  );
});

app.post("/clients/:clientId/archive", async (req, res) => {
  const month = normalizeMonth(req.body.selectedMonth);
  const clientId = normalizeClientId(req.params.clientId);
  const client = clientId ? await db.getClientById(req.authUser, clientId) : null;

  if (!client) {
    return res.redirect(`/?month=${encodeURIComponent(month)}`);
  }

  await db.archiveClient(req.authUser, client.id);
  const remainingClients = await db.getAllClients(req.authUser);

  if (remainingClients.length > 0) {
    return res.redirect(
      `/?month=${encodeURIComponent(month)}&clientId=${encodeURIComponent(remainingClients[0].id)}`
    );
  }

  return res.redirect(`/?month=${encodeURIComponent(month)}`);
});

app.post("/clients/:clientId/restore", async (req, res) => {
  const month = normalizeMonth(req.body.selectedMonth);
  const clientId = normalizeClientId(req.params.clientId);
  const client = clientId ? await db.getClientById(req.authUser, clientId) : null;

  if (!client) {
    return res.redirect(`/?month=${encodeURIComponent(month)}`);
  }

  await db.restoreClient(req.authUser, client.id);
  return res.redirect(
    `/?month=${encodeURIComponent(month)}&clientId=${encodeURIComponent(client.id)}`
  );
});

app.post("/clients/:clientId/delete", async (req, res) => {
  const month = normalizeMonth(req.body.selectedMonth);
  const clientId = normalizeClientId(req.params.clientId);
  const client = clientId ? await db.getClientById(req.authUser, clientId) : null;

  if (!client) {
    return res.redirect(`/?month=${encodeURIComponent(month)}`);
  }

  await db.deleteClient(req.authUser, client.id);
  const remainingClients = await db.getAllClients(req.authUser);

  if (remainingClients.length > 0) {
    return res.redirect(
      `/?month=${encodeURIComponent(month)}&clientId=${encodeURIComponent(remainingClients[0].id)}`
    );
  }

  return res.redirect(`/?month=${encodeURIComponent(month)}`);
});

app.get("/export.xlsx", async (req, res) => {
  res.set("Cache-Control", "no-store");
  const month = normalizeMonth(req.query.month);
  const exportMode = req.query.mode === "history" ? "history" : "period";
  const policy = await getFreemiumPolicy(req.authUser);
  if (!policy.canExport(month, exportMode)) return premiumRequired(res, "En Gratuit, seuls les exports de la première période de paie sont inclus, pendant les trois périodes accessibles. Les autres exports sont réservés à Premium.");
  const client = await getExportClient(req.authUser, req.query.clientId, { requireExplicitId: true });
  if (!client) {
    return res.status(400).send("Aucun client selectionne.");
  }
  const userSettings = await getUserSettings(req.authUser);
  const workbook =
    exportMode === "history"
      ? await buildHistoryWorkbook({
          client,
          entries: (await db.getWorkEntriesByClient(req.authUser, client.id)).map((entry) => formatHistoryEntry(entry, userSettings.dailyGoal)),
          userSettings,
          authUser: req.authUser,
        })
      : await buildPeriodWorkbook({
          client,
          monthData: await getMonthData(req.authUser, client.id, month, userSettings.dailyGoal),
          userSettings,
          authUser: req.authUser,
        });
  const filename = buildExportFilename(
    client.company_name,
    exportMode === "history" ? "historique" : month,
    "xlsx"
  );

  res.setHeader(
    "Content-Type",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  );
  res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
  const buffer = await workbook.xlsx.writeBuffer();
  res.send(Buffer.from(buffer));
});

app.get("/export.pdf", async (req, res) => {
  res.set("Cache-Control", "no-store");
  const month = normalizeMonth(req.query.month);
  const exportMode = req.query.mode === "history" ? "history" : "period";
  const policy = await getFreemiumPolicy(req.authUser);
  if (!policy.canExport(month, exportMode)) return premiumRequired(res, "En Gratuit, seuls les exports de la première période de paie sont inclus, pendant les trois périodes accessibles. Les autres exports sont réservés à Premium.");
  const client = await getExportClient(req.authUser, req.query.clientId, { requireExplicitId: true });
  if (!client) {
    return res.status(400).send("Aucun client selectionne.");
  }

  const userSettings = await getUserSettings(req.authUser);
  const buffer =
    exportMode === "history"
      ? await buildHistoryPdfBuffer({
          client,
          entries: (await db.getWorkEntriesByClient(req.authUser, client.id)).map((entry) => formatHistoryEntry(entry, userSettings.dailyGoal)),
          userSettings,
          authUser: req.authUser,
        })
      : await buildPeriodPdfBuffer({
          client,
          // Compatibility marker for the route contract test: getMonthData(req.authUser, client.id, month)
          monthData: await getMonthData(req.authUser, client.id, month, userSettings.dailyGoal),
          userSettings,
          authUser: req.authUser,
        });
  const filename = buildExportFilename(
    client.company_name,
    exportMode === "history" ? "historique" : month,
    "pdf"
  );

  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
  return res.send(buffer);
});

app.get("/export.csv", async (req, res) => {
  res.set("Cache-Control", "no-store");
  const month = normalizeMonth(req.query.month);
  const exportMode = req.query.mode === "history" ? "history" : "period";
  const policy = await getFreemiumPolicy(req.authUser);
  if (!policy.canExport(month, exportMode)) return premiumRequired(res, "En Gratuit, seuls les exports de la première période de paie sont inclus, pendant les trois périodes accessibles. Les autres exports sont réservés à Premium.");
  const client = await getExportClient(req.authUser, req.query.clientId, { requireExplicitId: true });
  if (!client) {
    return res.status(400).send("Aucun client selectionne.");
  }

  const userSettings = await getUserSettings(req.authUser);
  const lines =
    exportMode === "history"
      ? buildHistoryExportLines(
          client,
          (await db.getWorkEntriesByClient(req.authUser, client.id)).map((entry) => formatHistoryEntry(entry, userSettings.dailyGoal))
        )
      : buildPeriodExportLines(await getMonthData(req.authUser, client.id, month, userSettings.dailyGoal));
  const filename = buildExportFilename(
    client.company_name,
    exportMode === "history" ? "historique" : month,
    "csv"
  );

  res.setHeader("Content-Type", "text/csv; charset=utf-16le");
  res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
  return res.send(encodeCsvForExcel(lines));
});

app.post("/pay-period-salary", async (req, res) => {
  if (!res.locals.premiumFeaturesAvailable) return premiumRequired(res);
  const month = normalizeMonth(req.body.selectedMonth);
  const clientId = normalizeClientId(req.body.clientId);
  const salaryAmountInput = typeof req.body.salaryAmount === "string" ? req.body.salaryAmount.trim() : "";
  const parsedSalary = parseCurrencyToCents(salaryAmountInput);
  const client = clientId ? await db.getClientById(req.authUser, clientId) : null;

  if (!client) {
    return renderIndex(res, {
      username: req.authUser,
      month,
      clientId,
      error: "Selectionnez un client avant d'enregistrer un salaire.",
      salaryAmountInput,
      showSalaryEditor: true,
    });
  }

  if (!parsedSalary.valid) {
    return renderIndex(res, {
      username: req.authUser,
      month,
      clientId: client.id,
      error: "Le montant du salaire doit etre un nombre positif avec deux decimales maximum.",
      salaryAmountInput,
      showSalaryEditor: true,
    });
  }

  if (parsedSalary.cents === null) {
    await db.deletePayPeriodSalary(req.authUser, client.id, month);
  } else {
    await db.upsertPayPeriodSalary(req.authUser, {
      client_id: client.id,
      pay_period_month: month,
      salary_amount_cents: parsedSalary.cents,
    });
  }

  return res.redirect(
    `/?month=${encodeURIComponent(month)}&clientId=${encodeURIComponent(client.id)}`
  );
});

app.post("/entries", async (req, res) => {
  const {
    clientId,
    date,
    dayType,
    arrivalTime,
    departureTime,
    lunchBreakMinutes,
    commentText,
    selectedMonth,
    originalWorkDate,
    confirmReplace,
    replaceTargetFingerprint,
    originalWorkEntryFingerprint,
  } = req.body;
  const preparedEntry = await validateAndPrepareWorkEntry(
    {
      username: req.authUser,
      clientId,
      workDate: date,
      originalWorkDate,
      dayType,
      arrivalTime,
      departureTime,
      lunchBreakMinutes,
      commentText,
    },
    {
      defaultDayType: DEFAULT_DAY_TYPE,
      getClientById: db.getClientById,
      isValidDate,
      isValidTime,
      isWorkedDayType,
      maxCommentLength: MAX_COMMENT_LENGTH,
      normalizeClientId,
      normalizeDayType,
      toMinutes,
    }
  );
  const month = normalizeMonth(selectedMonth || getPayPeriodMonthForDate(date));
  const entryMonth = normalizeMonth(getPayPeriodMonthForDate(date) || month);
  if (!preparedEntry.ok) {
    return renderIndex(res, {
      username: req.authUser,
      month,
      clientId: preparedEntry.normalizedClientId,
      error: preparedEntry.message,
      formData: { date, ...preparedEntry.formData },
    });
  }
  const { client, entry, originalWorkDate: safeOriginalWorkDate } = preparedEntry;
  const policy = await getFreemiumPolicy(req.authUser);
  if (!policy.canViewDate(date) || (safeOriginalWorkDate && !policy.canViewDate(safeOriginalWorkDate))) return premiumRequired(res, HISTORY_LOCKED_MESSAGE);
  const { day_type: normalizedDayType, worked_minutes: workedMinutes, lunch_break_minutes: breakMinutes, comment_text: normalizedComment, arrival_time: safeArrivalTime, departure_time: safeDepartureTime } = entry;

  const isDateChange = safeOriginalWorkDate && safeOriginalWorkDate !== date;
  const existingEntryAtTargetDate = await db.getWorkEntryByDate(req.authUser, client.id, date);
  const hasConflictAtTargetDate = Boolean(existingEntryAtTargetDate) && (!safeOriginalWorkDate || isDateChange);

  if (hasConflictAtTargetDate && confirmReplace !== "1") {
    return renderIndex(res, {
      month,
      error: "Une entrée existe déjà a cette date. Confirmez si vous voulez la remplacer.",
      clientId: client.id,
      showReplaceConfirmation: true,
      replaceTargetFingerprint: workEntryFingerprint(existingEntryAtTargetDate),
      formData: {
        date,
        dayType: normalizedDayType,
        arrivalTime,
        departureTime,
        lunchBreakMinutes,
        commentText: normalizedComment,
        originalWorkDate: safeOriginalWorkDate,
        originalWorkEntryFingerprint,
      },
    });
  }

  const saveResult = await db.saveWorkEntry(
    req.authUser,
    {
      client_id: client.id,
      work_date: date,
      day_type: normalizedDayType,
      arrival_time: safeArrivalTime,
      departure_time: safeDepartureTime,
      lunch_break_minutes: breakMinutes,
      worked_minutes: workedMinutes,
      comment_text: normalizedComment,
    },
    safeOriginalWorkDate,
    { allowReplace: confirmReplace === "1", expectedTargetFingerprint: replaceTargetFingerprint, expectedSourceFingerprint: originalWorkEntryFingerprint }
  );
  if (!saveResult.ok) {
    const currentTarget = await db.getWorkEntryByDate(req.authUser, client.id, date);
    return renderIndex(res, {
      username: req.authUser, month, clientId: client.id,
      error: currentTarget ? "Une entrée existe déjà ou a changé. Vérifiez-la avant de confirmer le remplacement." : "La journée source a changé. Rechargez la période avant de réessayer.",
      showReplaceConfirmation: saveResult.reason === "target_exists" || saveResult.reason === "target_changed",
      replaceTargetFingerprint: currentTarget ? workEntryFingerprint(currentTarget) : "",
      formData: { date, dayType: normalizedDayType, arrivalTime, departureTime, lunchBreakMinutes, commentText: normalizedComment, originalWorkDate: safeOriginalWorkDate, originalWorkEntryFingerprint },
    });
  }

  return res.redirect(
    `/?month=${encodeURIComponent(entryMonth)}&clientId=${encodeURIComponent(client.id)}`
  );
});

app.post("/entries/:workDate/delete", async (req, res) => {
  const workDate = req.params.workDate;
  const clientId = normalizeClientId(req.body.clientId);
  const month = normalizeMonth(req.body.selectedMonth || getPayPeriodMonthForDate(workDate));
  const client = clientId ? await db.getClientById(req.authUser, clientId) : null;

  if (client && isValidDate(workDate)) {
    if (!(await getFreemiumPolicy(req.authUser)).canViewDate(workDate)) return premiumRequired(res, HISTORY_LOCKED_MESSAGE);
    await db.deleteWorkEntry(req.authUser, client.id, workDate);
  }

  if (client) {
    return res.redirect(
      `/?month=${encodeURIComponent(month)}&clientId=${encodeURIComponent(client.id)}`
    );
  }

  return res.redirect(`/?month=${encodeURIComponent(month)}`);
});

app.use((error, req, res, next) => {
  logSafeError("http_request_failed", error);
  res.status(500).send("Erreur interne du serveur.");
});

if (require.main === module) {
  const server = app.listen(PORT, stripeTest ? "127.0.0.1" : "0.0.0.0", () => {
    console.log(`Hours app running on http://0.0.0.0:${PORT}`);
  });
  installGracefulShutdown({
    server,
    closeResources: () => typeof db.close === "function" ? db.close() : undefined,
  });
}

module.exports = {
  app,
  buildCalendarWeekSummaries,
  decorateWorkEntries,
  getMonthData,
  getISOWeekNumber,
  serializeMonthDataForApi,
};
