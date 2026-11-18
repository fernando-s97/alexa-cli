import AlexaRemote from 'alexa-remote2';
import alexaCookie from 'alexa-cookie2';
import { createScriptedAlexa } from './scripted-alexa';
import type { AlexaSession, Dependencies } from './types';

export function defaultDependencies(): Dependencies {
  return {
    createAlexaRemote: () =>
      process.env.ALEXA_CLI_FAKE === '1' ? createScriptedAlexa() : (new AlexaRemote() as unknown as AlexaSession),
    alexaCookie,
    env: process.env,
    stdout: process.stdout,
    stderr: process.stderr,
    stdoutIsTTY: process.stdout.isTTY === true,
    processStdout: process.stdout,
  };
}
