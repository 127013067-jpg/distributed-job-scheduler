export type LogLevelName = 'info' | 'warn' | 'error' | 'debug';

class Logger {
  private format(level: LogLevelName, message: string, meta?: unknown) {
    const timestamp = new Date().toISOString();
    const logObj: Record<string, unknown> = {
      timestamp,
      level: level.toUpperCase(),
      message,
    };
    if (meta !== undefined) {
      logObj.meta = meta;
    }
    return JSON.stringify(logObj);
  }

  info(message: string, meta?: unknown) {
    console.log(this.format('info', message, meta));
  }

  warn(message: string, meta?: unknown) {
    console.warn(this.format('warn', message, meta));
  }

  error(message: string, meta?: unknown) {
    console.error(this.format('error', message, meta));
  }

  debug(message: string, meta?: unknown) {
    if (process.env.NODE_ENV === 'development' || process.env.DEBUG) {
      console.debug(this.format('debug', message, meta));
    }
  }
}

export const logger = new Logger();
export default logger;
