const SETTING_KEYS = [
  "theme",
  "accentColor",
  "dailyGoal",
  "weeklyGoal",
  "workingDays",
  "defaultPause",
  "defaultStartTime",
  "defaultEndTime",
  "firstDayOfWeek",
  "contractType",
  "profileName",
  "companyName",
  "profileRole",
  "profileEmail",
  "profilePhoto",
  "companyLogo",
  "avatarStyle",
  "compactMode",
  "animations",
  "fontSize",
  "notifications",
  "exportFilenamePattern",
  "exportSignature",
  "onboarding",
];

const DEFAULT_SETTINGS = {
  theme: "light",
  accentColor: "amber",
  dailyGoal: 7 * 60,
  weeklyGoal: 0,
  workingDays: [1, 2, 3, 4, 5],
  defaultPause: 60,
  defaultStartTime: "09:00",
  defaultEndTime: "17:00",
  firstDayOfWeek: "monday",
  contractType: "35h",
  profileName: "",
  companyName: "",
  profileRole: "",
  profileEmail: "",
  profilePhoto: "",
  companyLogo: "",
  avatarStyle: "monogram",
  compactMode: false,
  animations: "subtle",
  fontSize: "comfort",
  notifications: {
    missingEntry: true,
    incompleteEntry: true,
    weeklyRisk: true,
    weeklyOvertime: true,
    weeklyOvertimeThreshold: 120,
    periodEnding: true,
    unsavedDraft: true,
  },
  exportFilenamePattern: "hours_{client}_{month}",
  exportSignature: "",
  onboarding: {
    status: "not_started",
    currentStep: 1,
    completedAt: "",
    skippedAt: "",
  },
};

const THEMES = [
  "light",
  "dark",
  "deep-ocean-blue",
  "light-blue",
  "orange-sunset",
  "forest-green",
  "light-green",
  "bordeaux-night",
  "lavender-mist",
  "obsidian-gold",  "robot",
];

const ACCENT_COLORS = ["amber", "steel", "sage", "coral"];
const FIRST_DAY_OF_WEEK_VALUES = ["monday", "sunday"];
const ANIMATION_VALUES = ["subtle", "reduced", "off"];
const CONTRACT_TYPE_VALUES = ["35h", "39h", "freelance", "custom"];
const AVATAR_STYLE_VALUES = ["monogram", "illustration", "logo"];
const FONT_SIZE_VALUES = ["comfort", "compact", "large"];
const ONBOARDING_STATUS_VALUES = ["not_started", "in_progress", "completed", "skipped"];
const TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;

function normalizeBoolean(value, fallback = false) {
  if (typeof value === "boolean") {
    return value;
  }
  if (typeof value === "number") {
    return value !== 0;
  }
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (["1", "true", "yes", "on"].includes(normalized)) {
      return true;
    }
    if (["0", "false", "no", "off"].includes(normalized)) {
      return false;
    }
  }
  return fallback;
}

function normalizeChoice(value, allowedValues, fallback) {
  return allowedValues.includes(value) ? value : fallback;
}

function normalizeTime(value, fallback) {
  return typeof value === "string" && TIME_PATTERN.test(value.trim()) ? value.trim() : fallback;
}

function parseMinutesValue(value, fallback) {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.round(value);
  }
  if (typeof value !== "string") {
    return fallback;
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return fallback;
  }
  if (TIME_PATTERN.test(trimmed)) {
    const [hours, minutes] = trimmed.split(":").map(Number);
    return hours * 60 + minutes;
  }
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? Math.round(parsed) : fallback;
}

function normalizeDailyGoal(value) {
  const normalized = parseMinutesValue(value, DEFAULT_SETTINGS.dailyGoal);
  return Math.max(0, Math.min(24 * 60, normalized));
}

function normalizeWeeklyGoal(value) {
  const normalized = parseMinutesValue(value, DEFAULT_SETTINGS.weeklyGoal);
  return Math.max(0, Math.min(7 * 24 * 60, normalized));
}

function normalizeDefaultPause(value) {
  const normalized = parseMinutesValue(value, DEFAULT_SETTINGS.defaultPause);
  return Math.max(0, Math.min(24 * 60, normalized));
}

function normalizeNotifications(value) {
  const input =
    value && typeof value === "object" && !Array.isArray(value) ? value : DEFAULT_SETTINGS.notifications;
  return {
    missingEntry: normalizeBoolean(input.missingEntry, DEFAULT_SETTINGS.notifications.missingEntry),
    incompleteEntry: normalizeBoolean(input.incompleteEntry, DEFAULT_SETTINGS.notifications.incompleteEntry),
    weeklyRisk: normalizeBoolean(input.weeklyRisk, DEFAULT_SETTINGS.notifications.weeklyRisk),
    weeklyOvertime: normalizeBoolean(input.weeklyOvertime, DEFAULT_SETTINGS.notifications.weeklyOvertime),
    weeklyOvertimeThreshold: Math.max(
      15,
      Math.min(24 * 60, parseMinutesValue(input.weeklyOvertimeThreshold, DEFAULT_SETTINGS.notifications.weeklyOvertimeThreshold))
    ),
    periodEnding: normalizeBoolean(input.periodEnding, DEFAULT_SETTINGS.notifications.periodEnding),
    unsavedDraft: normalizeBoolean(input.unsavedDraft, DEFAULT_SETTINGS.notifications.unsavedDraft),
  };
}

function normalizeText(value, fallback = "", maxLength = 160) {
  if (typeof value !== "string") {
    return fallback;
  }
  return value.trim().slice(0, maxLength);
}

function normalizeEmail(value, fallback = "") {
  if (typeof value !== "string") {
    return fallback;
  }
  return value.trim().slice(0, 160).toLowerCase();
}

const MAX_IMAGE_DATA_BYTES = 2 * 1024 * 1024;

function hasValidPngChunkCrc(bytes, offset, length) {
  let crc = 0xffffffff;
  for (let index = offset + 4; index < offset + 8 + length; index++) {
    crc ^= bytes[index];
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return ((crc ^ 0xffffffff) >>> 0) === bytes.readUInt32BE(offset + 8 + length);
}

function isWellFormedImage(format, bytes) {
  const kind = format.toLowerCase();
  if (kind === "png") {
    if (bytes.length < 45 || !bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return false;
    let offset = 8;
    let hasHeader = false;
    let hasData = false;
    let hasEnd = false;
    while (offset + 12 <= bytes.length) {
      const length = bytes.readUInt32BE(offset);
      const end = offset + 12 + length;
      if (end > bytes.length) return false;
      const type = bytes.toString("ascii", offset + 4, offset + 8);
      if (!hasValidPngChunkCrc(bytes, offset, length)) return false;
      if (!hasHeader) {
        if (type !== "IHDR" || length !== 13) return false;
        if (!bytes.readUInt32BE(offset + 8) || !bytes.readUInt32BE(offset + 12)) return false;
        hasHeader = true;
      } else if (type === "IDAT" && length > 0) hasData = true;
      if (type === "IEND") {
        if (length !== 0 || end !== bytes.length) return false;
        hasEnd = true;
        break;
      }
      offset = end;
    }
    return hasHeader && hasData && hasEnd;
  }
  if (kind === "jpeg") {
    if (bytes.length < 12 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[bytes.length - 2] !== 0xff || bytes[bytes.length - 1] !== 0xd9) return false;
    let offset = 2;
    let hasFrame = false;
    while (offset < bytes.length - 2) {
      if (bytes[offset++] !== 0xff) return false;
      while (bytes[offset] === 0xff) offset++;
      const marker = bytes[offset++];
      if (marker === 0xda) {
        if (!hasFrame || offset + 2 > bytes.length) return false;
        const scanLength = bytes.readUInt16BE(offset);
        return scanLength >= 2 && offset + scanLength < bytes.length - 2;
      }
      if (marker === 0xd9 || marker === 0x00) return false;
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      if (offset + 2 > bytes.length) return false;
      const length = bytes.readUInt16BE(offset);
      if (length < 2 || offset + length > bytes.length) return false;
      if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker)) {
        if (length < 7 || !bytes.readUInt16BE(offset + 3) || !bytes.readUInt16BE(offset + 5)) return false;
        hasFrame = true;
      }
      offset += length;
    }
    return false;
  }
  if (kind === "webp") {
    if (bytes.length < 20 || bytes.toString("ascii", 0, 4) !== "RIFF" || bytes.toString("ascii", 8, 12) !== "WEBP" || bytes.readUInt32LE(4) + 8 !== bytes.length) return false;
    let offset = 12;
    while (offset + 8 <= bytes.length) {
      const type = bytes.toString("ascii", offset, offset + 4);
      const length = bytes.readUInt32LE(offset + 4);
      const end = offset + 8 + length + (length % 2);
      if (end > bytes.length) return false;
      if (["VP8 ", "VP8L", "VP8X"].includes(type) && length > 0) return true;
      offset = end;
    }
  }
  return false;
}

function normalizeImageData(value) {
  if (typeof value !== "string") {
    return "";
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return "";
  }
  const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/i.exec(trimmed);
  if (!match || trimmed.length > Math.ceil(MAX_IMAGE_DATA_BYTES * 4 / 3) + 64) return "";
  const [, format, payload] = match;
  const bytes = Buffer.from(payload, "base64");
  if (!bytes.length || bytes.length > MAX_IMAGE_DATA_BYTES || bytes.toString("base64") !== payload) return "";
  return isWellFormedImage(format, bytes) ? trimmed : "";
}

function normalizeOnboarding(value) {
  const input =
    value && typeof value === "object" && !Array.isArray(value) ? value : DEFAULT_SETTINGS.onboarding;
  return {
    status: normalizeChoice(input.status, ONBOARDING_STATUS_VALUES, DEFAULT_SETTINGS.onboarding.status),
    currentStep: Math.max(1, Math.min(6, Number.parseInt(input.currentStep, 10) || 1)),
    completedAt: normalizeText(input.completedAt, "", 40),
    skippedAt: normalizeText(input.skippedAt, "", 40),
  };
}

function normalizeSettingValue(key, value) {
  switch (key) {
    case "theme":
      return normalizeChoice(value, THEMES, DEFAULT_SETTINGS.theme);
    case "accentColor":
      return normalizeChoice(value, ACCENT_COLORS, DEFAULT_SETTINGS.accentColor);
    case "dailyGoal":
      return normalizeDailyGoal(value);
    case "weeklyGoal":
      return normalizeWeeklyGoal(value);
    case "workingDays":
      return Array.isArray(value)
        ? [...new Set(value.filter(day => Number.isInteger(day) && day >= 0 && day <= 6))].sort()
        : [...DEFAULT_SETTINGS.workingDays];
    case "defaultPause":
      return normalizeDefaultPause(value);
    case "defaultStartTime":
      return normalizeTime(value, DEFAULT_SETTINGS.defaultStartTime);
    case "defaultEndTime":
      return normalizeTime(value, DEFAULT_SETTINGS.defaultEndTime);
    case "firstDayOfWeek":
      return normalizeChoice(value, FIRST_DAY_OF_WEEK_VALUES, DEFAULT_SETTINGS.firstDayOfWeek);
    case "contractType":
      return normalizeChoice(value, CONTRACT_TYPE_VALUES, DEFAULT_SETTINGS.contractType);
    case "profileName":
      return normalizeText(value, DEFAULT_SETTINGS.profileName, 120);
    case "companyName":
      return normalizeText(value, DEFAULT_SETTINGS.companyName, 160);
    case "profileRole":
      return normalizeText(value, DEFAULT_SETTINGS.profileRole, 120);
    case "profileEmail":
      return normalizeEmail(value, DEFAULT_SETTINGS.profileEmail);
    case "profilePhoto":
      return normalizeImageData(value);
    case "companyLogo":
      return normalizeImageData(value);
    case "avatarStyle":
      return normalizeChoice(value, AVATAR_STYLE_VALUES, DEFAULT_SETTINGS.avatarStyle);
    case "compactMode":
      return normalizeBoolean(value, DEFAULT_SETTINGS.compactMode);
    case "animations":
      return normalizeChoice(value, ANIMATION_VALUES, DEFAULT_SETTINGS.animations);
    case "fontSize":
      return normalizeChoice(value, FONT_SIZE_VALUES, DEFAULT_SETTINGS.fontSize);
    case "notifications":
      return normalizeNotifications(value);
    case "exportFilenamePattern":
      return normalizeText(value, DEFAULT_SETTINGS.exportFilenamePattern, 120);
    case "exportSignature":
      return normalizeText(value, DEFAULT_SETTINGS.exportSignature, 160);
    case "onboarding":
      return normalizeOnboarding(value);
    default:
      return undefined;
  }
}

function normalizeSettings(input = {}) {
  const normalized = {};
  for (const key of SETTING_KEYS) {
    const rawValue = Object.prototype.hasOwnProperty.call(input, key)
      ? input[key]
      : DEFAULT_SETTINGS[key];
    normalized[key] = normalizeSettingValue(key, rawValue);
  }
  return normalized;
}

function normalizeSettingsPatch(input = {}) {
  const normalized = {};
  for (const key of SETTING_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(input, key)) {
      continue;
    }
    normalized[key] = normalizeSettingValue(key, input[key]);
  }
  return normalized;
}

function mergeSettings(...values) {
  return Object.assign({}, DEFAULT_SETTINGS, ...values.map((value) => normalizeSettingsPatch(value)));
}

function formatMinutesAsHHMM(totalMinutes) {
  const safeMinutes = Math.max(0, Number(totalMinutes) || 0);
  const hours = Math.floor(safeMinutes / 60);
  const minutes = safeMinutes % 60;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

module.exports = {
  SETTING_KEYS,
  DEFAULT_SETTINGS,
  THEMES,
  ACCENT_COLORS,
  FIRST_DAY_OF_WEEK_VALUES,
  ANIMATION_VALUES,
  CONTRACT_TYPE_VALUES,
  AVATAR_STYLE_VALUES,
  FONT_SIZE_VALUES,
  normalizeSettings,
  normalizeSettingsPatch,
  mergeSettings,
  formatMinutesAsHHMM,
  normalizeImageData,
};
