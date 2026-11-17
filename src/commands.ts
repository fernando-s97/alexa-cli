export type ParamType = 'text' | 'number' | 'boolean' | 'json' | 'jsonish' | 'value';

export interface CommandParam {
  name: string;
  type: ParamType;
  required: boolean;
  afterCallback?: boolean;
}

export interface CommandSpec {
  name: string;
  params: CommandParam[];
  sync?: boolean;
  authentication?: boolean;
}

function param(
  name: string,
  type: ParamType,
  required: boolean,
  afterCallback = false,
): CommandParam {
  return afterCallback ? { name, type, required, afterCallback } : { name, type, required };
}

const text = (name: string, required = true) => param(name, 'text', required);
const num = (name: string, required = true) => param(name, 'number', required);
const bool = (name: string, required = true) => param(name, 'boolean', required);
const json = (name: string, required = true) => param(name, 'json', required);
const jsonish = (name: string, required = true) => param(name, 'jsonish', required);
const value = (name: string, required = true) => param(name, 'value', required);
const device = (required = true) => jsonish('serialOrName', required);

function cmd(
  name: string,
  params: CommandParam[] = [],
  extras?: { sync?: boolean; authentication?: boolean },
): CommandSpec {
  return { name, params, sync: extras?.sync, authentication: extras?.authentication };
}

export const COMMANDS: CommandSpec[] = [
  cmd('stopProxyServer'),
  cmd('isWsMqttConnected', [], { sync: true }),
  cmd('isPushConnected', [], { sync: true }),
  cmd('checkAuthentication', [], { authentication: true }),
  cmd('getEndpoints'),
  cmd('getDevices'),
  cmd('getCards', [num('limit', false), text('beforeCreationTime', false)]),
  cmd('getUsersMe'),
  cmd('getHousehold'),
  cmd('getMedia', [device()]),
  cmd('getPlayerInfo', [device()]),
  cmd('getLists'),
  cmd('getListsV2'),
  cmd('getList', [text('listId')]),
  cmd('getListV2', [text('listId'), param('limit', 'number', false, true)]),
  cmd('getListItems', [text('listId'), json('options', false)]),
  cmd('getListItemsV2', [text('listId'), json('options', false)]),
  cmd('addListItem', [text('listId'), json('options')]),
  cmd('updateListItem', [text('listId'), text('listItemId'), json('options')]),
  cmd('deleteListItem', [text('listId'), text('listItemId'), json('options')]),
  cmd('getWakeWords'),
  cmd('getReminders', [bool('cached', false)]),
  cmd('getNotifications', [bool('cached', false)]),
  cmd('getNotificationSounds', [device(), text('alertType', false)]),
  cmd('getDeviceNotificationState', [device()]),
  cmd('setDeviceNotificationVolume', [device(), num('volumeLevel')]),
  cmd('setDeviceNotificationDefaultSound', [device(), text('notificationType'), text('soundId')]),
  cmd('getDeviceNotificationDefaultSound', [device(), text('notificationType')]),
  cmd('getAscendingAlarmState', [device(false)]),
  cmd('setDeviceAscendingAlarmState', [device(), bool('ascendingAlarmEnabled')]),
  cmd('getSkills'),
  cmd('getWholeHomeAudioGroups'),
  cmd(
    'createNotificationObject',
    [
      device(),
      text('type'),
      text('label', false),
      value('value', false),
      text('status', false),
      json('sound', false),
      json('recurring', false),
    ],
    { sync: true },
  ),
  cmd('convertNotificationToV2', [json('notification')], { sync: true }),
  cmd('parseValue4Notification', [json('notification'), value('value')], { sync: true }),
  cmd('createNotification', [json('notification')]),
  cmd('changeNotification', [json('notification'), value('value')]),
  cmd('setNotification', [json('notification')]),
  cmd('setNotificationV2', [text('notificationIndex'), json('notification')]),
  cmd('activateNotificationV2', [text('notificationIndex'), json('notification')]),
  cmd('deactivateNotificationV2', [text('notificationIndex')]),
  cmd('deleteNotification', [json('notification')]),
  cmd('cancelNotification', [json('notification')]),
  cmd('getDoNotDisturb'),
  cmd('getDeviceStatusList'),
  cmd('getBluetooth', [bool('cached', false)]),
  cmd('tuneinSearchRaw', [text('query')]),
  cmd('tuneinSearch', [text('query')]),
  cmd('setTunein', [device(), text('guideId'), text('contentType')]),
  cmd('getCustomerHistoryRecords', [json('options', false)]),
  cmd('getAccount', [bool('includeActors', false)]),
  cmd('getContacts', [json('options', false)]),
  cmd('getConversations', [json('options', false)]),
  cmd('connectBluetooth', [device(), text('btAddress')]),
  cmd('disconnectBluetooth', [device(), text('btAddress')]),
  cmd('setDoNotDisturb', [device(), bool('enabled')]),
  cmd('find', [device()], { sync: true }),
  cmd('setAlarmVolume', [device(), num('volume')]),
  cmd('sendCommand', [device(), text('command'), value('value')]),
  cmd('sendMessage', [device(), text('command'), value('value')]),
  cmd(
    'createSequenceNode',
    [text('command'), value('value'), device(false), text('overrideCustomerId', false)],
    { sync: true },
  ),
  cmd(
    'buildSequenceNodeStructure',
    [device(), json('commands'), text('sequenceType', false), text('overrideCustomerId', false)],
    { sync: true },
  ),
  cmd('sendMultiSequenceCommand', [
    device(),
    json('commands'),
    text('sequenceType', false),
    text('overrideCustomerId', false),
  ]),
  cmd('sendSequenceCommand', [
    device(),
    jsonish('command'),
    value('value', false),
    text('overrideCustomerId', false),
  ]),
  cmd('getAutomationRoutines', [num('limit', false)]),
  cmd('executeAutomationRoutine', [device(), jsonish('routine')]),
  cmd('getRoutineSkillCatalog', [text('catalogId', false), num('limit', false)]),
  cmd('getMusicProviders'),
  cmd('playMusicProvider', [device(), text('providerId'), text('searchPhrase')]),
  cmd('playAudible', [device(), text('searchPhrase')]),
  cmd('sendTextMessage', [text('conversationId'), text('text')]),
  cmd('deleteConversation', [text('conversationId'), num('lastMessageId', false)]),
  cmd('setReminder', [device(), num('timestamp'), text('label')]),
  cmd('getHomeGroup'),
  cmd('getDevicePreferences', [device(false)]),
  cmd('setDevicePreferences', [device(), json('preferences')]),
  cmd('getDeviceWifiDetails', [device()]),
  cmd('getAllDeviceVolumes'),
  cmd('getSmarthomeDevices'),
  cmd('getSmarthomeDevicesV2'),
  cmd('getSmarthomeGroups'),
  cmd('getSmarthomeEntities'),
  cmd('getFireTVEntities'),
  cmd('getSmarthomeBehaviourActionDefinitions'),
  cmd('getRoutineSoundList'),
  cmd('renameDevice', [device(), text('newName')]),
  cmd('deleteSmarthomeDevice', [jsonish('smarthomeDevice')]),
  cmd('setEnablementForSmarthomeDevice', [jsonish('smarthomeDevice'), bool('enabled')]),
  cmd('deleteSmarthomeGroup', [jsonish('smarthomeGroup')]),
  cmd('deleteAllSmarthomeDevices'),
  cmd('discoverSmarthomeDevice'),
  cmd('querySmarthomeDevices', [json('toQuery'), text('entityType', false), num('maxTimeout', false)]),
  cmd('executeSmarthomeDeviceAction', [json('entityIds'), json('parameters'), text('entityType')]),
  cmd('unpaireBluetooth', [device(), text('btAddress')]),
  cmd('deleteDevice', [device()]),
  cmd('getDeviceSettings', [device(), text('settingName')]),
  cmd('setDeviceSettings', [device(), text('settingName'), value('value')]),
  cmd('getConnectedSpeakerOptionSetting', [device()]),
  cmd('setConnectedSpeakerOptionSetting', [device(), text('speakerType')]),
  cmd('getAttentionSpanSetting', [device()]),
  cmd('setAttentionSpanSetting', [device(), bool('enabled')]),
  cmd('getAlexaGesturesSetting', [device()]),
  cmd('setAlexaGesturesSetting', [device(), bool('enabled')]),
  cmd('getDisplayPowerSetting', [device()]),
  cmd('setDisplayPowerSetting', [device(), bool('enabled')]),
  cmd('getAdaptiveBrightnessSetting', [device()]),
  cmd('setAdaptiveBrightnessSetting', [device(), bool('enabled')]),
  cmd('getClockTimeFormatSetting', [device()]),
  cmd('setClockTimeFormatSetting', [device(), text('format')]),
  cmd('getBrightnessSetting', [device()]),
  cmd('setBrightnessSetting', [device(), num('brightness')]),
  cmd('getEqualizerEnabled', [device()]),
  cmd('getEqualizerRange', [device()]),
  cmd('getEqualizerSettings', [device()]),
  cmd('setEqualizerSettings', [device(), num('bass'), num('midrange'), num('treble')]),
  cmd('getAuxControllerState', [device()]),
  cmd('setAuxControllerPortDirection', [device(), text('direction'), text('port', false)]),
  cmd('getPlayerQueue', [device(), num('size', false)]),
];

export const COMMAND_BY_NAME: ReadonlyMap<string, CommandSpec> = new Map(
  COMMANDS.map((command) => [command.name, command]),
);

export function commandHelp(command: CommandSpec): string {
  const lines = [`Usage: alexa-cli ${command.name} [options]`, ''];
  if (command.params.length === 0) {
    lines.push('This command takes no parameters.');
  } else {
    lines.push('Parameters:');
    for (const item of command.params) {
      lines.push(`  --${item.name} <${item.type}>${item.required ? ' (required)' : ''}`);
    }
  }
  return `${lines.join('\n')}\n`;
}

export function rootHelp(): string {
  const names = ['login', ...COMMANDS.map((command) => command.name)];
  return [
    'Usage: alexa-cli <command> [--param value]',
    '       alexa-cli login',
    '',
    'Defaults: amazon.com.br and pt-BR.',
    'Override with --amazon-page / ALEXA_AMAZON_PAGE and --accept-language / ALEXA_ACCEPT_LANGUAGE.',
    'Registration data is read from ALEXA_REGISTRATION.',
    '',
    'Commands:',
    ...names.map((name) => `  ${name}`),
    '',
  ].join('\n');
}
