import path from 'node:path';
import os from 'node:os';
import { OperationError } from '../../shared/errors';

export function isFullyQualifiedPath(value: string, platform = process.platform): boolean {
  if (!value || value.includes('\0')) return false;
  if (platform !== 'win32') return path.posix.isAbsolute(value);
  // A root-relative Windows path is not independent of the current drive.
  // Device namespaces and alternate streams are outside the V1 local path contract.
  if (!/^[A-Za-z]:[\\/]/.test(value)) return false;
  // Win32 normalizes trailing spaces/dots and treats DOS device names specially.
  // Reject these aliases so a config file cannot be addressed with another lock name.
  return value.slice(3).split(/[\\/]/).every(part => {
    if (part === '' || part === '.' || part === '..') return true;
    return !/[. ]$/.test(part) && !/[<>:"|?*]/.test(part)
      && !Array.from(part).some(character => character.charCodeAt(0) < 32)
      && !/^(?:CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)/i.test(part);
  });
}

interface PathOptions {
  platform?: NodeJS.Platform;
  home?: string;
  env?: NodeJS.ProcessEnv;
  explicit?: string;
}

export function resolveConfigurationPath(options: PathOptions = {}): string {
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  const home = options.home ?? os.homedir();
  const p = platform === 'win32' ? path.win32 : path.posix;
  const explicit = options.explicit ?? env.ALEXA_CONFIG_PATH;
  const qualified = (value: string) => isFullyQualifiedPath(value, platform);
  const invalid = () => new OperationError('Configuration path must be a fully qualified local path', 'INVALID_CONFIG');
  if (explicit !== undefined) {
    if (!qualified(explicit)) throw invalid();
    return p.normalize(explicit);
  }
  let base: string;
  if (platform === 'win32') {
    base = env.LOCALAPPDATA ?? '';
  } else if (platform === 'darwin') {
    if (!qualified(home)) throw invalid();
    base = p.join(home, 'Library', 'Application Support');
  } else {
    const xdg = env.XDG_CONFIG_HOME;
    if (xdg && qualified(xdg)) base = xdg;
    else {
      if (!qualified(home)) throw invalid();
      base = p.join(home, '.config');
    }
  }
  if (!qualified(base)) throw invalid();
  return p.join(base, 'alexa-cli', 'config.json');
}
