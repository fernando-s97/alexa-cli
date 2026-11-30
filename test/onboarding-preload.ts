// Test-only preload; never used by a real login.
import Module from 'node:module';
import { installNetworkGuard, registration } from './helpers';
import './fake-alexa-preload';

installNetworkGuard();
const original = Module.prototype.require;
Module.prototype.require = function (this: NodeJS.Module, id: string): unknown {
  if (id === 'alexa-cookie2') return {
    generateAlexaCookie(_email: unknown, _password: unknown, _options: unknown, callback: (err: Error | null, result: unknown) => void) {
      callback(new Error('Please open http://127.0.0.1:4321/ with your browser and login to Amazon.'), null);
      if (process.env.ALEXA_TEST_LOGIN_FAIL === '1') callback(new Error('Fixture login failed'), null);
      else callback(null, registration());
    },
    stopProxyServer(callback: () => void) { callback(); },
  };
  return original.call(this, id);
} as typeof Module.prototype.require;
