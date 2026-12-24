/** Reads a required environment variable, failing fast at start-up with a clear message. */
export function requireEnv(name: string, minLength = 1): string {
  const value = process.env[name];
  if (!value || value.length < minLength) {
    throw new Error(`Environment variable ${name} must be set${minLength > 1 ? ` (at least ${minLength} characters)` : ''}`);
  }
  return value;
}
