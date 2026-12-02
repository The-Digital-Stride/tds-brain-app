import { describe, expect, it } from 'vitest';
import { CORTEX_TIME_LAUNCH_AGENT_LABEL } from '../../shared/cortex-time-contract.ts';
import { escapeXml, renderCortexTimeAgent } from './plist.ts';

const spec = {
  label: CORTEX_TIME_LAUNCH_AGENT_LABEL,
  executable: '/Users/sam/Applications/Cortex Time.app/Contents/MacOS/cortex-time',
  timerFile: '/Users/sam/Library/Application Support/TDS Brain/data/time/timer.json',
  port: 3877,
};

describe('renderCortexTimeAgent', () => {
  it('starts at login, stays quit after Quit, and only in the graphical session', () => {
    const xml = renderCortexTimeAgent(spec);
    expect(xml).toMatch(/<key>RunAtLoad<\/key>\s*<true\/>/);
    expect(xml).toMatch(/<key>KeepAlive<\/key>\s*<false\/>/);
    expect(xml).toMatch(/<key>LimitLoadToSessionType<\/key>\s*<string>Aqua<\/string>/);
    expect(xml).toContain(`<string>${CORTEX_TIME_LAUNCH_AGENT_LABEL}</string>`);
  });

  it('passes the program and the timer file as arguments, paths with spaces intact', () => {
    const xml = renderCortexTimeAgent(spec);
    expect(xml).toContain(`<string>${spec.executable}</string>`);
    expect(xml).toContain('<string>--timer-file</string>');
    expect(xml).toContain(`<string>${spec.timerFile}</string>`);
    expect(xml.indexOf(spec.executable)).toBeLessThan(xml.indexOf('--timer-file'));
    expect(xml.indexOf('--timer-file')).toBeLessThan(xml.indexOf(spec.timerFile));
  });

  it('escapes the characters XML reserves, in every path', () => {
    const xml = renderCortexTimeAgent({
      ...spec,
      executable: '/Users/a&b/Apps <x>/"q"/it\'s/cortex-time',
      timerFile: '/data/a&b/<t>.json',
    });
    expect(xml).toContain('/Users/a&amp;b/Apps &lt;x&gt;/&quot;q&quot;/it&apos;s/cortex-time');
    expect(xml).toContain('/data/a&amp;b/&lt;t&gt;.json');
    expect(xml).not.toMatch(/a&b/);
    expect(escapeXml('&<>"\'')).toBe('&amp;&lt;&gt;&quot;&apos;');
  });

  it('hands the app the server port only when it is not the default', () => {
    expect(renderCortexTimeAgent(spec)).not.toContain('EnvironmentVariables');
    const xml = renderCortexTimeAgent({ ...spec, port: 4001 });
    expect(xml).toMatch(/<key>TDS_BRAIN_APP_PORT<\/key>\s*<string>4001<\/string>/);
  });

  it('holds nothing about capture: no permission, key, screenshot or extra environment', () => {
    for (const xml of [renderCortexTimeAgent(spec), renderCortexTimeAgent({ ...spec, port: 4001 })]) {
      expect(xml).not.toMatch(/screen|capture|anthropic|api[-_]?key|record/i);
      // The only keys are the ones listed here (plus the port variable when it is not the default).
      const keys = [...xml.matchAll(/<key>([^<]+)<\/key>/g)].map((m) => m[1]);
      expect(
        keys.every((k) =>
          [
            'Label',
            'ProgramArguments',
            'RunAtLoad',
            'KeepAlive',
            'LimitLoadToSessionType',
            'EnvironmentVariables',
            'TDS_BRAIN_APP_PORT',
          ].includes(k as string),
        ),
      ).toBe(true);
    }
  });
});
