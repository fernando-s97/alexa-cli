import Module from 'module';
import { createScriptedAlexa } from './scripted-alexa';

function ScriptedAlexa(this: unknown): unknown {
  return createScriptedAlexa();
}

const original = Module.prototype.require;
Module.prototype.require = function (this: NodeJS.Module, id: string): unknown {
  if (id === 'alexa-remote2') return ScriptedAlexa;
  return original.call(this, id);
} as typeof Module.prototype.require;
