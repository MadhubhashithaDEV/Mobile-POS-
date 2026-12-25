/**
 * Structured logger that redacts sensitive payment and auth credentials.
 * Plan.md §8.2: Keep payment credentials and PINs out of application logs.
 */

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

const REDACTED_KEYS = new Set([
  'pin',
  'pinhash',
  'pinsalt',
  'password',
  'cvv',
  'cvc',
  'cardnumber',
  'pan',
  'secret',
  'apikey',
  'token',
  'authorization',
  'accountnumber',
]);

export function redactSensitive(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) return value.map(redactSensitive);
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (REDACTED_KEYS.has(key.toLowerCase())) {
        out[key] = '[REDACTED]';
      } else {
        out[key] = redactSensitive(val);
      }
    }
    return out;
  }
  return value;
}

export interface LogEntry {
  level: LogLevel;
  message: string;
  context?: unknown;
  timestamp: string;
}

export type LogSink = (entry: LogEntry) => void;

export class Logger {
  private readonly entries: LogEntry[] = [];

  constructor(private readonly sink?: LogSink) {}

  private log(level: LogLevel, message: string, context?: unknown): void {
    const entry: LogEntry = {
      level,
      message,
      context: context !== undefined ? redactSensitive(context) : undefined,
      timestamp: new Date().toISOString(),
    };
    this.entries.push(entry);
    this.sink?.(entry);
  }

  debug(message: string, context?: unknown): void {
    this.log('debug', message, context);
  }

  info(message: string, context?: unknown): void {
    this.log('info', message, context);
  }

  warn(message: string, context?: unknown): void {
    this.log('warn', message, context);
  }

  error(message: string, context?: unknown): void {
    this.log('error', message, context);
  }

  getHistory(): readonly LogEntry[] {
    return this.entries;
  }
}
