import { createRequire } from 'node:module';
import type { AlexaCookieApi, AlexaSession, Dependencies } from '../infrastructure/alexa/types';

const load = createRequire(__filename);

/** Provider modules load only at an authorized provider effect, never during discovery/help. */
export function defaultDependencies(): Dependencies {
  const cookie = () => load('alexa-cookie2') as AlexaCookieApi;
  return {
    createAlexaRemote: () => {
      const AlexaRemote = load('alexa-remote2') as new () => AlexaSession;
      return new AlexaRemote();
    },
    alexaCookie: {
      generateAlexaCookie: (...args) => cookie().generateAlexaCookie(...args),
      stopProxyServer: (...args) => cookie().stopProxyServer(...args),
    },
    env: process.env,
    stdout: process.stdout,
    stderr: process.stderr,
  };
}
