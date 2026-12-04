# Command reference

Generated from the canonical operation registry. Do not edit manually.

Administrative capabilities are available without an Alexa session. Functional operations require a verified session. Required arguments have no suffix; optional arguments end with `?`.

## Administration

| MCP tool | Permission | CLI |
| --- | --- | --- |
| `setup` | `config:write` | `setup` |
| `get_config_status` | `config:read` | `config status` |
| `validate_config` | `config:read` | `config validate` |
| `configure` | `config:write` | `config update --expected-revision REVISION` |
| `login` | `auth:login` | `login [--device-name <name>]` |
| `get_auth_status` | `auth:status` | `auth status` |
| `cancel_login` | `auth:cancel` | Ctrl-C during CLI login |

Configuration JSON for setup/validate/update is read from CLI stdin or supplied as MCP configuration input. MCP attempt status/cancel uses attemptId.

## Alexa operations

CLI command names and MCP tool names below are identical.

| Operation | Permission | Parameters |
| --- | --- | --- |
| `isWsMqttConnected` | `session:read` | None |
| `isPushConnected` | `session:read` | None |
| `checkAuthentication` | `session:read` | None |
| `getEndpoints` | `session:read` | None |
| `getDevices` | `devices:read` | None |
| `getCards` | `account:read` | `--limit <number>?`, `--beforeCreationTime <text>?` |
| `getUsersMe` | `account:read` | None |
| `getHousehold` | `account:read` | None |
| `getMedia` | `media:read` | `--serialOrName <jsonish>` |
| `getPlayerInfo` | `media:read` | `--serialOrName <jsonish>` |
| `getLists` | `lists:read` | None |
| `getListsV2` | `lists:read` | None |
| `getList` | `lists:read` | `--listId <text>` |
| `getListV2` | `lists:read` | `--listId <text>`, `--limit <number>?` |
| `getListItems` | `lists:read` | `--listId <text>`, `--options <json>?` |
| `getListItemsV2` | `lists:read` | `--listId <text>`, `--options <json>?` |
| `addListItem` | `lists:write` | `--listId <text>`, `--options <json>` |
| `updateListItem` | `lists:write` | `--listId <text>`, `--listItemId <text>`, `--options <json>` |
| `deleteListItem` | `lists:delete` | `--listId <text>`, `--listItemId <text>`, `--options <json>` |
| `getWakeWords` | `devices:read` | None |
| `getReminders` | `notifications:read` | `--cached <boolean>?` |
| `getNotifications` | `notifications:read` | `--cached <boolean>?` |
| `getNotificationSounds` | `notifications:read` | `--serialOrName <jsonish>`, `--alertType <text>?` |
| `getDeviceNotificationState` | `notifications:read` | `--serialOrName <jsonish>` |
| `setDeviceNotificationVolume` | `notifications:write` | `--serialOrName <jsonish>`, `--volumeLevel <number>` |
| `setDeviceNotificationDefaultSound` | `notifications:write` | `--serialOrName <jsonish>`, `--notificationType <text>`, `--soundId <text>` |
| `getDeviceNotificationDefaultSound` | `notifications:read` | `--serialOrName <jsonish>`, `--notificationType <text>` |
| `getAscendingAlarmState` | `notifications:read` | `--serialOrName <jsonish>?` |
| `setDeviceAscendingAlarmState` | `notifications:write` | `--serialOrName <jsonish>`, `--ascendingAlarmEnabled <boolean>` |
| `getSkills` | `account:read` | None |
| `getWholeHomeAudioGroups` | `media:read` | None |
| `createNotificationObject` | `notifications:write` | `--serialOrName <jsonish>`, `--type <text>`, `--label <text>?`, `--value <value>?`, `--status <text>?`, `--sound <json>?`, `--recurring <json>?` |
| `convertNotificationToV2` | `notifications:write` | `--notification <json>` |
| `parseValue4Notification` | `notifications:write` | `--notification <json>`, `--value <value>` |
| `createNotification` | `notifications:write` | `--notification <json>` |
| `changeNotification` | `notifications:write` | `--notification <json>`, `--value <value>` |
| `setNotification` | `notifications:write` | `--notification <json>` |
| `setNotificationV2` | `notifications:write` | `--notificationIndex <text>`, `--notification <json>` |
| `activateNotificationV2` | `notifications:write` | `--notificationIndex <text>`, `--notification <json>` |
| `deactivateNotificationV2` | `notifications:write` | `--notificationIndex <text>` |
| `deleteNotification` | `notifications:delete` | `--notification <json>` |
| `cancelNotification` | `notifications:delete` | `--notification <json>` |
| `getDoNotDisturb` | `devices:read` | None |
| `getDeviceStatusList` | `devices:read` | None |
| `getBluetooth` | `devices:read` | `--cached <boolean>?` |
| `tuneinSearchRaw` | `media:read` | `--query <text>` |
| `tuneinSearch` | `media:read` | `--query <text>` |
| `setTunein` | `media:write` | `--serialOrName <jsonish>`, `--guideId <text>`, `--contentType <text>` |
| `getCustomerHistoryRecords` | `history:read` | `--options <json>?` |
| `getAccount` | `account:read` | `--includeActors <boolean>?` |
| `getContacts` | `communications:read` | `--options <json>?` |
| `getConversations` | `communications:read` | `--options <json>?` |
| `connectBluetooth` | `devices:write` | `--serialOrName <jsonish>`, `--btAddress <text>` |
| `disconnectBluetooth` | `devices:write` | `--serialOrName <jsonish>`, `--btAddress <text>` |
| `setDoNotDisturb` | `devices:write` | `--serialOrName <jsonish>`, `--enabled <boolean>` |
| `find` | `devices:read` | `--serialOrName <jsonish>` |
| `setAlarmVolume` | `notifications:write` | `--serialOrName <jsonish>`, `--volume <number>` |
| `sendCommand` | `devices:command` | `--serialOrName <jsonish>`, `--command <text>`, `--value <value>` |
| `sendMessage` | `devices:command` | `--serialOrName <jsonish>`, `--command <text>`, `--value <value>` |
| `createSequenceNode` | `routines:execute` | `--command <text>`, `--value <value>`, `--serialOrName <jsonish>?`, `--overrideCustomerId <text>?` |
| `buildSequenceNodeStructure` | `routines:execute` | `--serialOrName <jsonish>`, `--commands <json>`, `--sequenceType <text>?`, `--overrideCustomerId <text>?` |
| `sendMultiSequenceCommand` | `routines:execute` | `--serialOrName <jsonish>`, `--commands <json>`, `--sequenceType <text>?`, `--overrideCustomerId <text>?` |
| `sendSequenceCommand` | `routines:execute` | `--serialOrName <jsonish>`, `--command <jsonish>`, `--value <value>?`, `--overrideCustomerId <text>?` |
| `getAutomationRoutines` | `routines:read` | `--limit <number>?` |
| `executeAutomationRoutine` | `routines:execute` | `--serialOrName <jsonish>`, `--routine <jsonish>` |
| `getRoutineSkillCatalog` | `routines:read` | `--catalogId <text>?`, `--limit <number>?` |
| `getMusicProviders` | `media:read` | None |
| `playMusicProvider` | `media:write` | `--serialOrName <jsonish>`, `--providerId <text>`, `--searchPhrase <text>` |
| `playAudible` | `media:write` | `--serialOrName <jsonish>`, `--searchPhrase <text>` |
| `sendTextMessage` | `communications:write` | `--conversationId <text>`, `--text <text>` |
| `deleteConversation` | `communications:delete` | `--conversationId <text>`, `--lastMessageId <number>?` |
| `setReminder` | `notifications:write` | `--serialOrName <jsonish>`, `--timestamp <number>`, `--label <text>` |
| `getHomeGroup` | `account:read` | None |
| `getDevicePreferences` | `devices:read` | `--serialOrName <jsonish>?` |
| `setDevicePreferences` | `devices:write` | `--serialOrName <jsonish>`, `--preferences <json>` |
| `getDeviceWifiDetails` | `devices:network-read` | `--serialOrName <jsonish>` |
| `getAllDeviceVolumes` | `devices:read` | None |
| `getSmarthomeDevices` | `smart-home:read` | None |
| `getSmarthomeDevicesV2` | `smart-home:read` | None |
| `getSmarthomeGroups` | `smart-home:read` | None |
| `getSmarthomeEntities` | `smart-home:read` | None |
| `getFireTVEntities` | `media:read` | None |
| `getSmarthomeBehaviourActionDefinitions` | `smart-home:read` | None |
| `getRoutineSoundList` | `notifications:read` | None |
| `renameDevice` | `devices:write` | `--serialOrName <jsonish>`, `--newName <text>` |
| `deleteSmarthomeDevice` | `smart-home:delete` | `--smarthomeDevice <jsonish>` |
| `setEnablementForSmarthomeDevice` | `smart-home:write` | `--smarthomeDevice <jsonish>`, `--enabled <boolean>` |
| `deleteSmarthomeGroup` | `smart-home:delete` | `--smarthomeGroup <jsonish>` |
| `deleteAllSmarthomeDevices` | `smart-home:delete-all` | None |
| `discoverSmarthomeDevice` | `smart-home:write` | None |
| `querySmarthomeDevices` | `smart-home:read` | `--toQuery <json>`, `--entityType <text>?`, `--maxTimeout <number>?` |
| `executeSmarthomeDeviceAction` | `smart-home:write` | `--entityIds <json>`, `--parameters <json>`, `--entityType <text>` |
| `unpaireBluetooth` | `devices:write` | `--serialOrName <jsonish>`, `--btAddress <text>` |
| `deleteDevice` | `devices:delete` | `--serialOrName <jsonish>` |
| `getDeviceSettings` | `devices:read` | `--serialOrName <jsonish>`, `--settingName <text>` |
| `setDeviceSettings` | `devices:write` | `--serialOrName <jsonish>`, `--settingName <text>`, `--value <value>` |
| `getConnectedSpeakerOptionSetting` | `devices:read` | `--serialOrName <jsonish>` |
| `setConnectedSpeakerOptionSetting` | `devices:write` | `--serialOrName <jsonish>`, `--speakerType <text>` |
| `getAttentionSpanSetting` | `devices:read` | `--serialOrName <jsonish>` |
| `setAttentionSpanSetting` | `devices:write` | `--serialOrName <jsonish>`, `--enabled <boolean>` |
| `getAlexaGesturesSetting` | `devices:read` | `--serialOrName <jsonish>` |
| `setAlexaGesturesSetting` | `devices:write` | `--serialOrName <jsonish>`, `--enabled <boolean>` |
| `getDisplayPowerSetting` | `devices:read` | `--serialOrName <jsonish>` |
| `setDisplayPowerSetting` | `devices:write` | `--serialOrName <jsonish>`, `--enabled <boolean>` |
| `getAdaptiveBrightnessSetting` | `devices:read` | `--serialOrName <jsonish>` |
| `setAdaptiveBrightnessSetting` | `devices:write` | `--serialOrName <jsonish>`, `--enabled <boolean>` |
| `getClockTimeFormatSetting` | `devices:read` | `--serialOrName <jsonish>` |
| `setClockTimeFormatSetting` | `devices:write` | `--serialOrName <jsonish>`, `--format <text>` |
| `getBrightnessSetting` | `devices:read` | `--serialOrName <jsonish>` |
| `setBrightnessSetting` | `devices:write` | `--serialOrName <jsonish>`, `--brightness <number>` |
| `getEqualizerEnabled` | `devices:read` | `--serialOrName <jsonish>` |
| `getEqualizerRange` | `devices:read` | `--serialOrName <jsonish>` |
| `getEqualizerSettings` | `devices:read` | `--serialOrName <jsonish>` |
| `setEqualizerSettings` | `devices:write` | `--serialOrName <jsonish>`, `--bass <number>`, `--midrange <number>`, `--treble <number>` |
| `getAuxControllerState` | `devices:read` | `--serialOrName <jsonish>` |
| `setAuxControllerPortDirection` | `devices:write` | `--serialOrName <jsonish>`, `--direction <text>`, `--port <text>?` |
| `getPlayerQueue` | `media:read` | `--serialOrName <jsonish>`, `--size <number>?` |

Regenerate after changing the registry:

```sh
npm run build
node scripts/command-reference.mjs > docs/commands.md
```
