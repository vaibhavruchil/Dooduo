export const MAX_AVATAR_BYTES = 5 * 1024 * 1024; // 5 MB (matches private avatars bucket)
export const ALLOWED_AVATAR_MIME_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export interface ValidationResult {
  valid: boolean;
  error?: string;
}

export function validateEmail(raw: string): ValidationResult {
  const value = raw.trim();
  if (!value) {
    return { valid: false, error: 'Enter your email address.' };
  }
  if (value.length > 254 || !EMAIL_REGEX.test(value)) {
    return { valid: false, error: 'Enter a valid email address.' };
  }
  return { valid: true };
}

export function validatePassword(password: string): ValidationResult {
  if (!password) {
    return { valid: false, error: 'Enter a password.' };
  }
  if (password.length < 10) {
    return { valid: false, error: 'Password must be at least 10 characters long.' };
  }
  if (!/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
    return { valid: false, error: 'Include at least one letter and one number.' };
  }
  return { valid: true };
}

export function validateDisplayName(raw: string): ValidationResult {
  const value = raw.trim();
  if (value.length < 1) {
    return { valid: false, error: 'Enter a display name.' };
  }
  if (value.length > 60) {
    return { valid: false, error: 'Display name must be 60 characters or fewer.' };
  }
  return { valid: true };
}

export function validateBio(raw: string): ValidationResult {
  if (raw.length > 160) {
    return { valid: false, error: 'Bio must be 160 characters or fewer.' };
  }
  return { valid: true };
}

export function validateAvatarFile(file: { type: string; size: number }): ValidationResult {
  if (!ALLOWED_AVATAR_MIME_TYPES.has(file.type)) {
    return { valid: false, error: 'Avatar must be a PNG, JPEG, or WebP image.' };
  }
  if (file.size <= 0 || file.size > MAX_AVATAR_BYTES) {
    return { valid: false, error: 'Avatar image must be 5 MB or smaller.' };
  }
  return { valid: true };
}

export function formatPairingCode(code: string): string {
  const clean = code.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (clean.length === 8) {
    return `${clean.slice(0, 4)}-${clean.slice(4)}`;
  }
  return clean;
}

/**
 * Extracts either a UUID invite token (from a link or direct paste)
 * or a normalized 6..12 char pairing code.
 */
export function parsePairingInput(raw: string): {
  valid: boolean;
  normalized?: string;
  kind?: 'code' | 'token';
  error?: string;
} {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { valid: false, error: 'Enter a pairing code or invitation link.' };
  }

  // Handle full https:// or dooduo://invite/<token> links
  if (trimmed.includes('://') || trimmed.includes('invite=')) {
    try {
      const normalizedUrl = trimmed.startsWith('dooduo://')
        ? trimmed.replace('dooduo://', 'https://dooduo.local/')
        : trimmed;
      const parsed = new URL(normalizedUrl);
      const queryInvite = parsed.searchParams.get('invite') ?? parsed.searchParams.get('token');
      const queryCode = parsed.searchParams.get('code');

      if (queryInvite && UUID_REGEX.test(queryInvite)) {
        return { valid: true, normalized: queryInvite.toLowerCase(), kind: 'token' };
      }
      if (queryCode) {
        const clean = queryCode.toUpperCase().replace(/[^A-Z0-9]/g, '');
        if (clean.length >= 6 && clean.length <= 12) {
          return { valid: true, normalized: clean, kind: 'code' };
        }
      }

      const pathParts = parsed.pathname.split('/').filter(Boolean);
      const lastSegment = pathParts[pathParts.length - 1];
      if (lastSegment && UUID_REGEX.test(lastSegment)) {
        return { valid: true, normalized: lastSegment.toLowerCase(), kind: 'token' };
      }
    } catch {
      // Fall through to raw code/token checks
    }
  }

  if (UUID_REGEX.test(trimmed)) {
    return { valid: true, normalized: trimmed.toLowerCase(), kind: 'token' };
  }

  const cleanCode = trimmed.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (cleanCode.length >= 6 && cleanCode.length <= 12) {
    return { valid: true, normalized: cleanCode, kind: 'code' };
  }

  return {
    valid: false,
    error: 'Enter an 8-character pairing code (e.g. ABCD-EF23) or a valid invitation link.',
  };
}
