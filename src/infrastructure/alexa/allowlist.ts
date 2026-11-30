/**
 * Prototype methods that are not CLI commands.
 * Each entry is commented with why it is internal or unsafe to expose.
 * The coverage test fails when a public method is missing from both this
 * map and the command catalog.
 */
export const METHOD_ALLOWLIST: Record<string, string> = {
  // Internal session bootstrap. Refreshes cookies and may start a proxy login.
  init: 'internal session bootstrap that refreshes cookies and may start a proxy login',

  // Writes cookie material onto the instance.
  setCookie: 'writes credential material onto the instance',

  // Internal cascade used by init to load devices, wake words, bluetooth, and notifications.
  prepare: 'internal cascade invoked by init',
  // Internal. prepare calls this; getNotifications is the command.
  initNotifications: 'internal loader invoked by prepare',
  // Internal. prepare calls this; getWakeWords is the command.
  initWakewords: 'internal loader invoked by prepare',
  // Internal. The CLI loads devices through this during startup; getDevices is the command.
  initDeviceState: 'internal device loader invoked during startup',
  // Internal. prepare calls this; getBluetooth is the command.
  initBluetoothState: 'internal loader invoked by prepare',
  // Login owns the proxy and always stops it. This method cannot see that server.
  stopProxyServer: 'proxy lifecycle is owned by login and is not a user command',

  // Push helper used only by the resident connection. Not part of the public type definitions.
  simulateActivity: 'internal push-connection helper',
  // Deprecated resident push connection. A long-lived process is out of scope.
  initWsMqttConnection: 'deprecated resident push connection',
  // Starts a resident HTTP/2 push connection. A daemon is out of scope.
  initPushConnection: 'starts a resident HTTP/2 push connection',
  // Drains the resident push activity queue.
  getPushedActivities: 'drains the resident push activity queue',
  // Tears down the refresh timer and the resident push connection.
  stop: 'tears down refresh timers and the resident push connection',

  // Password login. The login command is the only supported path and pins the proxy bind address.
  generateCookie: 'password login and proxy; login is the supported command',
  // Token refresh and rotation. Explicitly out of scope.
  refreshCookie: 'token refresh and rotation',
  // Returns a bearer access token.
  getAuthApiBearerToken: 'returns a bearer access token',
  // Rotates the API bearer token.
  updateApiBearerToken: 'rotates the API bearer token',

  // Low-level HTTP transport. Arbitrary paths can echo credential material.
  httpsGet: 'internal HTTP transport',
  // Low-level HTTP transport.
  httpsGetCall: 'internal HTTP transport',
  // Authenticated HTTP transport that obtains and sends a bearer token.
  httpsGetAuthApi: 'internal authenticated HTTP transport',
  // Low-level HTTP transport.
  httpsApiGet: 'internal HTTP transport',

  // Underscore-prefixed helper. getCustomerHistoryRecords is the command.
  _getCustomerHistoryRecords: 'underscore-prefixed internal helper',
};
