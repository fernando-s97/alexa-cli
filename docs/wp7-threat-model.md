# WP7 threat model and canonical operation risk inventory

Baseline: `41a18551d6aef5bc479b25e6ea31ab6c2ff0a4f5`. Issue #26. This records the risk inventory and implemented policy candidate. Enforcement and CI acceptance are separate evidence. Review exact upstream semantics before widening any permission or claiming idempotency. The policy applies equally to CLI and MCP; transport is not identity.

## Trust boundaries and abuse cases

| Boundary | Threat / impact | Proposed control | Verification / status |
| --- | --- | --- | --- |
| Local host and agent | Untrusted host or prompt injection invokes powerful tool; user session treated as principal | Explicit operator-controlled launch grants, deny sensitive/mutating operations by default, invocation-time authorization before side effects; discovery is not permission | Prior default allowed every known capability; replaced in this candidate with explicit launch grants. Test denied operations before repository/store/network access. |
| Configuration | Agent supplies executable path, argv or env names and thereby gains local execution | Separate operator-only configuration mutation from normal agent capability; require trusted launch opt-in, no in-band self-grant; absolute path, no shell, selected environment | Prior setup/configure default was insufficient; candidate separates config-only launch from normal operations. Synthetic arbitrary command and revision tests required. |
| Credentials | Provider output, input, stderr or error exposes registration; subprocess stalls or forks | Bounded streams/deadline, safe structured diagnostics, no raw output, no automatic replay, external store authority; document descendants not cancelled | Current bounds exist; PR #29 adds cause taxonomy; broader observability/stream tests pending. |
| Browser login | Untrusted port, proxy lifecycle abuse, unsolicited login, unknown write effect | Loopback-only, explicit login grant, bounded login time, one owned attempt, readback verification, cleanup failure remains fail-closed | Existing baseline; test unauthorized login, cancellation, callback, cleanup and postwrite reconciliation. |
| Local filesystem/concurrency | Symlink/ACL attack, stale revision, process crash or concurrent writer | Existing native ACL/permissions and resource reservation; no global lock daemon or unsafe lock breaking | Existing tests; repeat on installed artifact and independent CLI/MCP processes. |
| Upstream endpoints | Untrusted messages, opaque JSON, malicious instructions or secret-bearing errors | Treat as data, minimize sensitive output, no raw diagnostics; enforce response budgets and no retries for unknown side effects | Broad output schemas and generic upstream error text require further review. |
| Physical/device/communications | Arbitrary command or routine affects devices, messages or account; bulk deletion | Default deny; explicit separate capability grants; classify physical and bulk effects; never treat an annotation as authorization or confirmation | No real destructive acceptance. Synthetic policy and bounded inputs. |
| Dependency/install | Malicious package or CI workflow, secrets in history, package tarball includes private files | Exact pins, ignore-scripts, upstream integrity, audit/signatures/SBOM, Betterleaks and explicit package inclusion, no publication workflow | Existing CI plus Betterleaks; installed package audit and provenance pending. |
| Diagnostics | Untrusted input in logs, unbounded queue, sink failure or correlation leak | Typed allowlist, opaque generated IDs, bounded stdout-independent stderr sink, no automatic telemetry, explicit debug level | PR #29 provides failure detail; shared events, metrics, sink backpressure/failure tests pending. |

## Policy decision and implementation candidate

Candidate defaults permit local configuration inspection and auth status only, not session inspection, private account history, communications, device identifiers, or mutations. The operator chooses exact grants outside the tool protocol (for example trusted process launch environment); never accept an operation input that grants itself permission. Configuration mutation must be a distinct explicitly trusted setup/update invocation; CLI is not intrinsically trusted and MCP is not intrinsically untrusted. Explicit login is a separately granted capability; this preserves interactive host login without allowing unauthorized executable configuration. The operator must provision the external credential store independently. Denied commands must not resolve configuration, invoke the store, acquire an Alexa session or dispatch an upstream operation. Do not use read-only annotations as security controls. Reassess whether even session inspection exposes sensitive endpoints; configuration status must not disclose a local path to an untrusted host. Implemented candidate syntax: ALEXA_PERMISSIONS is an exact comma-separated list, with config:write alone entering configuration-only mode. Invalid, unknown, duplicate or mixed configuration grants deny everything. Network detail and bulk deletion permissions are separate. Configuration status output omits local path. CI acceptance remains required.

## Canonical operation inventory

117 Alexa operations plus 7 administrative operations. Inventory generated from the exact source catalog and administrative names, with conservative permission-based classification. All remote reads can initialize a session, invoke a trusted reader and disclose data; read-only is not an assurance of confidentiality, upstream idempotency or automatic retry safety. Local helper operations with broad upstream permissions are deliberately classified conservatively pending direct source review. Device writes, routine/sequence builders and opaque commands require specific semantic review before any permission split. Bulk delete requires particular scrutiny. No destructive live tests.

| Operation | Existing permission | Data / risk | Effect | Retry posture | Proposed default |
| --- | --- | --- | --- | --- | --- |
| `setup` | `config:write` | Executable trust / persistent configuration | local mutation; later code execution | no | operator only |
| `get_config_status` | `config:read` | Local metadata; status may execute configured read command | read/status | read-only status | default; minimize output |
| `validate_config` | `config:read` | Local metadata; status may execute configured read command | read/status | read-only status | default; minimize output |
| `configure` | `config:write` | Executable trust / persistent configuration | local mutation; later code execution | no | operator only |
| `login` | `auth:login` | Authentication and external store | browser and credential write | no | explicit grant |
| `get_auth_status` | `auth:status` | Local metadata; status may execute configured read command | read/status | read-only status | default; minimize output |
| `cancel_login` | `auth:cancel` | Authentication state | local attempt cancel; no rollback | no | explicit grant |
| `isWsMqttConnected` | `session:read` | Session and endpoint metadata | read; session initialization possible | read-only; no automatic replay | explicit grant |
| `isPushConnected` | `session:read` | Session and endpoint metadata | read; session initialization possible | read-only; no automatic replay | explicit grant |
| `checkAuthentication` | `session:read` | Session and endpoint metadata | read; session initialization possible | read-only; no automatic replay | explicit grant |
| `getEndpoints` | `session:read` | Session and endpoint metadata | read; session initialization possible | read-only; no automatic replay | explicit grant |
| `getDevices` | `devices:read` | Device/household identifiers and state | read; session initialization possible | read-only; no automatic replay | explicit grant |
| `getCards` | `account:read` | High-sensitivity personal/account/network information | read; session initialization possible | read-only; no automatic replay | explicit grant |
| `getUsersMe` | `account:read` | High-sensitivity personal/account/network information | read; session initialization possible | read-only; no automatic replay | explicit grant |
| `getHousehold` | `account:read` | High-sensitivity personal/account/network information | read; session initialization possible | read-only; no automatic replay | explicit grant |
| `getMedia` | `media:read` | Private account/device/content metadata | read; session initialization possible | read-only; no automatic replay | explicit grant |
| `getPlayerInfo` | `media:read` | Private account/device/content metadata | read; session initialization possible | read-only; no automatic replay | explicit grant |
| `getLists` | `lists:read` | Private account/device/content metadata | read; session initialization possible | read-only; no automatic replay | explicit grant |
| `getListsV2` | `lists:read` | Private account/device/content metadata | read; session initialization possible | read-only; no automatic replay | explicit grant |
| `getList` | `lists:read` | Private account/device/content metadata | read; session initialization possible | read-only; no automatic replay | explicit grant |
| `getListV2` | `lists:read` | Private account/device/content metadata | read; session initialization possible | read-only; no automatic replay | explicit grant |
| `getListItems` | `lists:read` | Private account/device/content metadata | read; session initialization possible | read-only; no automatic replay | explicit grant |
| `getListItemsV2` | `lists:read` | Private account/device/content metadata | read; session initialization possible | read-only; no automatic replay | explicit grant |
| `addListItem` | `lists:write` | Persistent state or device/content mutation | external mutation or helper classified conservatively | no | explicit grant |
| `updateListItem` | `lists:write` | Persistent state or device/content mutation | external mutation or helper classified conservatively | no | explicit grant |
| `deleteListItem` | `lists:delete` | Destructive or irreversible change | deletion | no | explicit grant; bulk separately review |
| `getWakeWords` | `devices:read` | Device/household identifiers and state | read; session initialization possible | read-only; no automatic replay | explicit grant |
| `getReminders` | `notifications:read` | Private account/device/content metadata | read; session initialization possible | read-only; no automatic replay | explicit grant |
| `getNotifications` | `notifications:read` | Private account/device/content metadata | read; session initialization possible | read-only; no automatic replay | explicit grant |
| `getNotificationSounds` | `notifications:read` | Private account/device/content metadata | read; session initialization possible | read-only; no automatic replay | explicit grant |
| `getDeviceNotificationState` | `notifications:read` | Private account/device/content metadata | read; session initialization possible | read-only; no automatic replay | explicit grant |
| `setDeviceNotificationVolume` | `notifications:write` | Persistent state or device/content mutation | external mutation or helper classified conservatively | no | explicit grant |
| `setDeviceNotificationDefaultSound` | `notifications:write` | Persistent state or device/content mutation | external mutation or helper classified conservatively | no | explicit grant |
| `getDeviceNotificationDefaultSound` | `notifications:read` | Private account/device/content metadata | read; session initialization possible | read-only; no automatic replay | explicit grant |
| `getAscendingAlarmState` | `notifications:read` | Private account/device/content metadata | read; session initialization possible | read-only; no automatic replay | explicit grant |
| `setDeviceAscendingAlarmState` | `notifications:write` | Persistent state or device/content mutation | external mutation or helper classified conservatively | no | explicit grant |
| `getSkills` | `account:read` | Private account/device/content metadata | read; session initialization possible | read-only; no automatic replay | explicit grant |
| `getWholeHomeAudioGroups` | `media:read` | Private account/device/content metadata | read; session initialization possible | read-only; no automatic replay | explicit grant |
| `createNotificationObject` | `notifications:write` | Persistent state or device/content mutation | external mutation or helper classified conservatively | no | explicit grant |
| `convertNotificationToV2` | `notifications:write` | Persistent state or device/content mutation | external mutation or helper classified conservatively | no | explicit grant |
| `parseValue4Notification` | `notifications:write` | Persistent state or device/content mutation | external mutation or helper classified conservatively | no | explicit grant |
| `createNotification` | `notifications:write` | Persistent state or device/content mutation | external mutation or helper classified conservatively | no | explicit grant |
| `changeNotification` | `notifications:write` | Persistent state or device/content mutation | external mutation or helper classified conservatively | no | explicit grant |
| `setNotification` | `notifications:write` | Persistent state or device/content mutation | external mutation or helper classified conservatively | no | explicit grant |
| `setNotificationV2` | `notifications:write` | Persistent state or device/content mutation | external mutation or helper classified conservatively | no | explicit grant |
| `activateNotificationV2` | `notifications:write` | Persistent state or device/content mutation | external mutation or helper classified conservatively | no | explicit grant |
| `deactivateNotificationV2` | `notifications:write` | Persistent state or device/content mutation | external mutation or helper classified conservatively | no | explicit grant |
| `deleteNotification` | `notifications:delete` | Destructive or irreversible change | deletion | no | explicit grant; bulk separately review |
| `cancelNotification` | `notifications:delete` | Destructive or irreversible change | deletion | no | explicit grant; bulk separately review |
| `getDoNotDisturb` | `devices:read` | Device/household identifiers and state | read; session initialization possible | read-only; no automatic replay | explicit grant |
| `getDeviceStatusList` | `devices:read` | Device/household identifiers and state | read; session initialization possible | read-only; no automatic replay | explicit grant |
| `getBluetooth` | `devices:read` | Device/household identifiers and state | read; session initialization possible | read-only; no automatic replay | explicit grant |
| `tuneinSearchRaw` | `media:read` | Private account/device/content metadata | read; session initialization possible | read-only; no automatic replay | explicit grant |
| `tuneinSearch` | `media:read` | Private account/device/content metadata | read; session initialization possible | read-only; no automatic replay | explicit grant |
| `setTunein` | `media:write` | Persistent state or device/content mutation | external mutation or helper classified conservatively | no | explicit grant |
| `getCustomerHistoryRecords` | `history:read` | High-sensitivity personal/account/network information | read; session initialization possible | read-only; no automatic replay | explicit grant |
| `getAccount` | `account:read` | High-sensitivity personal/account/network information | read; session initialization possible | read-only; no automatic replay | explicit grant |
| `getContacts` | `communications:read` | High-sensitivity personal/account/network information | read; session initialization possible | read-only; no automatic replay | explicit grant |
| `getConversations` | `communications:read` | High-sensitivity personal/account/network information | read; session initialization possible | read-only; no automatic replay | explicit grant |
| `connectBluetooth` | `devices:write` | Persistent state or device/content mutation | external mutation or helper classified conservatively | no | explicit grant |
| `disconnectBluetooth` | `devices:write` | Persistent state or device/content mutation | external mutation or helper classified conservatively | no | explicit grant |
| `setDoNotDisturb` | `devices:write` | Persistent state or device/content mutation | external mutation or helper classified conservatively | no | explicit grant |
| `find` | `devices:read` | Device/household identifiers and state | read; session initialization possible | read-only; no automatic replay | explicit grant |
| `setAlarmVolume` | `notifications:write` | Persistent state or device/content mutation | external mutation or helper classified conservatively | no | explicit grant |
| `sendCommand` | `devices:command` | Physical-world or opaque downstream effects | external/physical; may be broad | no | explicit grant; granular review |
| `sendMessage` | `devices:command` | Physical-world or opaque downstream effects | external/physical; may be broad | no | explicit grant; granular review |
| `createSequenceNode` | `routines:execute` | Physical-world or opaque downstream effects | external/physical; may be broad | no | explicit grant; granular review |
| `buildSequenceNodeStructure` | `routines:execute` | Physical-world or opaque downstream effects | external/physical; may be broad | no | explicit grant; granular review |
| `sendMultiSequenceCommand` | `routines:execute` | Physical-world or opaque downstream effects | external/physical; may be broad | no | explicit grant; granular review |
| `sendSequenceCommand` | `routines:execute` | Physical-world or opaque downstream effects | external/physical; may be broad | no | explicit grant; granular review |
| `getAutomationRoutines` | `routines:read` | Private account/device/content metadata | read; session initialization possible | read-only; no automatic replay | explicit grant |
| `executeAutomationRoutine` | `routines:execute` | Physical-world or opaque downstream effects | external/physical; may be broad | no | explicit grant; granular review |
| `getRoutineSkillCatalog` | `routines:read` | Private account/device/content metadata | read; session initialization possible | read-only; no automatic replay | explicit grant |
| `getMusicProviders` | `media:read` | Private account/device/content metadata | read; session initialization possible | read-only; no automatic replay | explicit grant |
| `playMusicProvider` | `media:write` | Persistent state or device/content mutation | external mutation or helper classified conservatively | no | explicit grant |
| `playAudible` | `media:write` | Persistent state or device/content mutation | external mutation or helper classified conservatively | no | explicit grant |
| `sendTextMessage` | `communications:write` | Third-party communication | external message | no | explicit grant |
| `deleteConversation` | `communications:delete` | Destructive or irreversible change | deletion | no | explicit grant; bulk separately review |
| `setReminder` | `notifications:write` | Persistent state or device/content mutation | external mutation or helper classified conservatively | no | explicit grant |
| `getHomeGroup` | `account:read` | High-sensitivity personal/account/network information | read; session initialization possible | read-only; no automatic replay | explicit grant |
| `getDevicePreferences` | `devices:read` | Device/household identifiers and state | read; session initialization possible | read-only; no automatic replay | explicit grant |
| `setDevicePreferences` | `devices:write` | Persistent state or device/content mutation | external mutation or helper classified conservatively | no | explicit grant |
| `getDeviceWifiDetails` | `devices:network-read` | High-sensitivity personal/account/network information | read; session initialization possible | read-only; no automatic replay | explicit grant |
| `getAllDeviceVolumes` | `devices:read` | Device/household identifiers and state | read; session initialization possible | read-only; no automatic replay | explicit grant |
| `getSmarthomeDevices` | `smart-home:read` | Private account/device/content metadata | read; session initialization possible | read-only; no automatic replay | explicit grant |
| `getSmarthomeDevicesV2` | `smart-home:read` | Private account/device/content metadata | read; session initialization possible | read-only; no automatic replay | explicit grant |
| `getSmarthomeGroups` | `smart-home:read` | Private account/device/content metadata | read; session initialization possible | read-only; no automatic replay | explicit grant |
| `getSmarthomeEntities` | `smart-home:read` | Private account/device/content metadata | read; session initialization possible | read-only; no automatic replay | explicit grant |
| `getFireTVEntities` | `media:read` | Private account/device/content metadata | read; session initialization possible | read-only; no automatic replay | explicit grant |
| `getSmarthomeBehaviourActionDefinitions` | `smart-home:read` | Private account/device/content metadata | read; session initialization possible | read-only; no automatic replay | explicit grant |
| `getRoutineSoundList` | `notifications:read` | Private account/device/content metadata | read; session initialization possible | read-only; no automatic replay | explicit grant |
| `renameDevice` | `devices:write` | Persistent state or device/content mutation | external mutation or helper classified conservatively | no | explicit grant |
| `deleteSmarthomeDevice` | `smart-home:delete` | Destructive or irreversible change | deletion | no | explicit grant; bulk separately review |
| `setEnablementForSmarthomeDevice` | `smart-home:write` | Physical-world or opaque downstream effects | external/physical; may be broad | no | explicit grant; granular review |
| `deleteSmarthomeGroup` | `smart-home:delete` | Destructive or irreversible change | deletion | no | explicit grant; bulk separately review |
| `deleteAllSmarthomeDevices` | `smart-home:delete-all` | Destructive or irreversible change | bulk deletion | no | explicit grant; bulk separately review |
| `discoverSmarthomeDevice` | `smart-home:write` | Physical-world or opaque downstream effects | external/physical; may be broad | no | explicit grant; granular review |
| `querySmarthomeDevices` | `smart-home:read` | Private account/device/content metadata | read; session initialization possible | read-only; no automatic replay | explicit grant |
| `executeSmarthomeDeviceAction` | `smart-home:write` | Physical-world or opaque downstream effects | external/physical; may be broad | no | explicit grant; granular review |
| `unpaireBluetooth` | `devices:write` | Persistent state or device/content mutation | external mutation or helper classified conservatively | no | explicit grant |
| `deleteDevice` | `devices:delete` | Destructive or irreversible change | deletion | no | explicit grant; bulk separately review |
| `getDeviceSettings` | `devices:read` | Device/household identifiers and state | read; session initialization possible | read-only; no automatic replay | explicit grant |
| `setDeviceSettings` | `devices:write` | Persistent state or device/content mutation | external mutation or helper classified conservatively | no | explicit grant |
| `getConnectedSpeakerOptionSetting` | `devices:read` | Device/household identifiers and state | read; session initialization possible | read-only; no automatic replay | explicit grant |
| `setConnectedSpeakerOptionSetting` | `devices:write` | Persistent state or device/content mutation | external mutation or helper classified conservatively | no | explicit grant |
| `getAttentionSpanSetting` | `devices:read` | Device/household identifiers and state | read; session initialization possible | read-only; no automatic replay | explicit grant |
| `setAttentionSpanSetting` | `devices:write` | Persistent state or device/content mutation | external mutation or helper classified conservatively | no | explicit grant |
| `getAlexaGesturesSetting` | `devices:read` | Device/household identifiers and state | read; session initialization possible | read-only; no automatic replay | explicit grant |
| `setAlexaGesturesSetting` | `devices:write` | Persistent state or device/content mutation | external mutation or helper classified conservatively | no | explicit grant |
| `getDisplayPowerSetting` | `devices:read` | Device/household identifiers and state | read; session initialization possible | read-only; no automatic replay | explicit grant |
| `setDisplayPowerSetting` | `devices:write` | Persistent state or device/content mutation | external mutation or helper classified conservatively | no | explicit grant |
| `getAdaptiveBrightnessSetting` | `devices:read` | Device/household identifiers and state | read; session initialization possible | read-only; no automatic replay | explicit grant |
| `setAdaptiveBrightnessSetting` | `devices:write` | Persistent state or device/content mutation | external mutation or helper classified conservatively | no | explicit grant |
| `getClockTimeFormatSetting` | `devices:read` | Device/household identifiers and state | read; session initialization possible | read-only; no automatic replay | explicit grant |
| `setClockTimeFormatSetting` | `devices:write` | Persistent state or device/content mutation | external mutation or helper classified conservatively | no | explicit grant |
| `getBrightnessSetting` | `devices:read` | Device/household identifiers and state | read; session initialization possible | read-only; no automatic replay | explicit grant |
| `setBrightnessSetting` | `devices:write` | Persistent state or device/content mutation | external mutation or helper classified conservatively | no | explicit grant |
| `getEqualizerEnabled` | `devices:read` | Device/household identifiers and state | read; session initialization possible | read-only; no automatic replay | explicit grant |
| `getEqualizerRange` | `devices:read` | Device/household identifiers and state | read; session initialization possible | read-only; no automatic replay | explicit grant |
| `getEqualizerSettings` | `devices:read` | Device/household identifiers and state | read; session initialization possible | read-only; no automatic replay | explicit grant |
| `setEqualizerSettings` | `devices:write` | Persistent state or device/content mutation | external mutation or helper classified conservatively | no | explicit grant |
| `getAuxControllerState` | `devices:read` | Device/household identifiers and state | read; session initialization possible | read-only; no automatic replay | explicit grant |
| `setAuxControllerPortDirection` | `devices:write` | Persistent state or device/content mutation | external mutation or helper classified conservatively | no | explicit grant |
| `getPlayerQueue` | `media:read` | Private account/device/content metadata | read; session initialization possible | read-only; no automatic replay | explicit grant |

## Remaining gates

1. Implement trusted operator grants and reject malformed grants without broadening access; add exhaustive catalog coverage, independently launched CLI/MCP tests and documentation.
2. Review upstream read output and action semantics at exact pinned sources; narrow overbroad schemas and sensitive fields with evidence, not guesses.
3. Complete shared observability events, bounded sink, metrics and safe support procedure, including installed-artifact proof.
4. Run all normal CI and Betterleaks against exact final tree, plus synthetic adversarial cases. Record any security blocker; no public visibility or marketplace publication.
