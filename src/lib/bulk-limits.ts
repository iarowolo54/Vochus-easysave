// Limits shared by the bulk-message page and the server (no server imports, so the browser can load it).
export const SMS_MAX = 918 // 6 plain pages
export const SUBJECT_MAX = 120
export const EMAIL_BODY_MAX = 5000
export const MIN_AHEAD_MS = 5 * 60_000
export const MAX_AHEAD_MS = 30 * 86_400_000
