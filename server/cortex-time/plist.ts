/**
 * The Cortex Time LaunchAgent (plan 2026-12-01-cortex-time-app, C2, decision 6 and 7). Its own small renderer
 * rather than `renderLaunchAgent`, which always sets `KeepAlive` true and a throttle: Quit in the menu must stay
 * quit until the next login. Pure.
 *
 * It holds the program and the timer file's path, and nothing else: no environment of the server's, no log
 * path, no capture setting of any kind.
 */
import { DEFAULT_PORT } from '../../shared/contract.ts';
import { CORTEX_TIME_TIMER_ARG } from '../../shared/cortex-time-contract.ts';

export interface CortexTimeAgentSpec {
  label: string;
  /** `<home>/Applications/Cortex Time.app/Contents/MacOS/cortex-time` */
  executable: string;
  /** `<dataDir>/time/timer.json` */
  timerFile: string;
  /** The server's port. The app reads `TDS_BRAIN_APP_PORT` to find Cortex; set only when it is not the default. */
  port: number;
}

export const escapeXml = (s: string): string =>
  s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');

export function renderCortexTimeAgent(spec: CortexTimeAgentSpec): string {
  const env =
    spec.port === DEFAULT_PORT
      ? ''
      : `  <key>EnvironmentVariables</key>
  <dict>
    <key>TDS_BRAIN_APP_PORT</key>
    <string>${escapeXml(String(spec.port))}</string>
  </dict>
`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${escapeXml(spec.label)}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${escapeXml(spec.executable)}</string>
    <string>${CORTEX_TIME_TIMER_ARG}</string>
    <string>${escapeXml(spec.timerFile)}</string>
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <false/>
  <key>LimitLoadToSessionType</key>
  <string>Aqua</string>
${env}</dict>
</plist>
`;
}
