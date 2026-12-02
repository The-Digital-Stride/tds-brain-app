/** The real Cortex Time service for the running server and for `tds-brain doctor`: real programs, files and launchd. */

import { CORTEX_TIME_LAUNCH_AGENT_LABEL } from '../../shared/cortex-time-contract.ts';
import { createLaunchctl, defaultLaunchRunner } from '../install/launchctl.ts';
import { createRealExec } from './exec.ts';
import { type CortexTimeService, createCortexTimeService } from './service.ts';

export interface RealCortexTimeOptions {
  home: string;
  dataDir: string;
  appRoot: string;
  port: number;
  log: (line: string) => void;
}

export interface RealCortexTime {
  service: CortexTimeService;
  /** Stops a running build (the server is shutting down). */
  stop(): void;
}

export function createRealCortexTime(o: RealCortexTimeOptions): RealCortexTime {
  const real = createRealExec(o.home);
  const uid = process.getuid?.() ?? 501;
  const service = createCortexTimeService({
    platform: process.platform,
    home: o.home,
    dataDir: o.dataDir,
    appRoot: o.appRoot,
    port: o.port,
    exec: real.exec,
    launchctl: createLaunchctl(defaultLaunchRunner, uid, CORTEX_TIME_LAUNCH_AGENT_LABEL),
    log: o.log,
  });
  return { service, stop: () => real.killAll() };
}
