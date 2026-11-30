import AlexaRemote from 'alexa-remote2';
import alexaCookie from 'alexa-cookie2';
import type { AlexaSession, Dependencies } from '../infrastructure/alexa/types';

export function defaultDependencies(): Dependencies {
  return {
    createAlexaRemote: () => new AlexaRemote() as unknown as AlexaSession,
    alexaCookie,
    env: process.env,
    stdout: process.stdout,
    stderr: process.stderr,
    stdoutIsTTY: process.stdout.isTTY === true,
    processStdout: process.stdout,
  };
}
