import { describe, expect, it } from 'vitest';
import { approvalSubject, MAX_WHAT_CHARS } from './approval-subject.ts';

const BRAIN = '/Users/sam/agencybrain';
/** What is "really there" in the made-up Brain. */
const THERE = new Set(
  [
    '.claude/skills/gads-proxy/scripts/query.cjs',
    '.claude/skills/jev/scripts/a.cjs',
    'tools/log-usage.cjs',
    'clients/acme',
    'clients/acme/notes.md',
    'send.js',
  ].map((p) => `${BRAIN}/${p}`),
);
const ctx = {
  brainRoot: BRAIN,
  uploadsRoot: '/Users/sam/data/uploads',
  home: '/Users/sam',
  exists: (p: string) => THERE.has(p),
};
const bash = (command: string) => approvalSubject('Bash', { command }, ctx).what;

describe('approvalSubject: commands', () => {
  it('keeps the program and a Brain script, and drops what follows', () => {
    expect(bash('node .claude/skills/gads-proxy/scripts/query.cjs --customer 123-456 "SELECT x"')).toBe(
      'node .claude/skills/gads-proxy/scripts/query.cjs …',
    );
  });

  it('shows a Brain script by its place in the Brain, however it was written', () => {
    expect(bash(`node ${BRAIN}/.claude/skills/jev/scripts/a.cjs`)).toBe(
      'node .claude/skills/jev/scripts/a.cjs',
    );
    expect(bash(`node "${BRAIN}/.claude/skills/jev/scripts/a.cjs" --x`)).toBe(
      'node .claude/skills/jev/scripts/a.cjs …',
    );
    expect(bash('node ~/agencybrain/tools/log-usage.cjs')).toBe('node tools/log-usage.cjs');
    expect(bash(`cd ${BRAIN} && node tools/log-usage.cjs`)).toBe('cd . && node tools/log-usage.cjs');
  });

  it('keeps plain flags, and one sub-command straight after the program', () => {
    expect(bash('git commit -m "client said the budget is 4000"')).toBe('git commit …');
    expect(bash('git status')).toBe('git status');
    expect(bash('pnpm install')).toBe('pnpm install');
    // Only programs known to take a sub-command keep one: anywhere else the word may be a value.
    expect(bash('echo letmein | sudo -S rm -rf /tmp/x')).toBe('echo … && sudo -S …');
    expect(bash('say hello')).toBe('say …');
    expect(bash('rm -rf out')).toBe('rm -rf …');
    expect(bash('ls')).toBe('ls');
  });

  it('never keeps a value, a quoted word, a web address or a secret', () => {
    const risky = [
      'export TOKEN=abc123 && curl -s -H "Authorization: Bearer abc123" https://api.example.com/?key=abc123',
      'curl https://api.example.com/v1/users?api_key=abc123',
      'curl https://hooks.example.com/services/abc123/hunter2',
      'API_KEY=sk-live-123 node send.js',
      'mysql -psecret123 -u root',
      'sshpass -p hunterpass ssh host',
      'echo "password is hunter2"',
      'echo Hunter2x',
      'python3 -c "print(open(\'/etc/passwd\').read())"',
      'echo $(cat ~/.ssh/id_rsa)',
      'scp notes.md sam@example.com:/srv/abc123',
      'git commit -m "fix \\"the\\" bug; hunterpass and more"',
      'git commit \\\n  -m msg \\\n  hunterpass',
      '# hunterpass is the client code\nls',
    ];
    expect(risky.map(bash)).toEqual([
      'export … && curl -s -H …',
      'curl …',
      'curl …',
      'API_KEY=… node send.js',
      'mysql …',
      'sshpass -p …',
      'echo …',
      'echo …',
      'python3 -c …',
      'echo …',
      'scp (relative path) …',
      'git commit …',
      'git commit …',
      '… && ls',
    ]);
    for (const shape of risky.map(bash))
      for (const secret of [
        'abc123',
        'hunter2',
        'Hunter2x',
        'hunterpass',
        'sk-live',
        'secret123',
        'passwd',
        'id_rsa',
        'example.com',
      ])
        expect(shape).not.toContain(secret);
  });

  it('reads nothing of a heredoc', () => {
    expect(bash('cat <<EOF > notes.md\nclient budget is confidential\nredundancy list for march\nEOF')).toBe(
      'cat …',
    );
    expect(bash("python3 - <<'PY'\nimport os\nprint(os.environ)\nPY")).toBe('python3 …');
  });

  it('does not split inside quotes', () => {
    expect(bash('echo "a; rm secret-plan.md && b"')).toBe('echo …');
  });

  it('never names a file outside the Brain', () => {
    expect(bash('cat /Users/sam/Documents/payroll.xlsx')).toBe('cat (outside the brain)');
    expect(bash('/Users/sam/bin/deploy.sh now')).toBe('deploy.sh …');
    expect(bash('/usr/bin/python3 -m venv')).toBe('python3 -m …');
    expect(bash('~/Desktop/fire-john-smith-acme.sh --dry-run')).toBe('(outside the brain) --dry-run');
    expect(bash('/Users/sam/Documents/HR/redundancy-list-2027.py')).toBe('(outside the brain)');
    expect(bash('cat ../other-client/notes.md')).toBe('cat (relative path)');
    expect(bash('cat ~root/.ssh/id_rsa.md')).toBe('cat …');
  });

  it('shows a relative path only when it is really in the Brain', () => {
    expect(bash('cat clients/acme/notes.md')).toBe('cat clients/acme/notes.md');
    expect(bash('mkdir -p clients/acme/reports')).toBe('mkdir -p (relative path)');
    expect(bash('cat redundancies-john-smith.md')).toBe('cat (relative path)');
    expect(bash('cat "clients/acme/notes.md"')).toBe('cat (relative path)');
  });

  it('stops trusting relative paths after a cd anywhere but the Brain folder', () => {
    expect(bash('cd ~/Documents/HR && cat redundancies-john-smith.md')).toBe(
      'cd (outside the brain) && cat (relative path)',
    );
    // The same name exists in the Brain, but the shell is somewhere else.
    expect(bash(`cd ${BRAIN}/clients/acme && cat send.js`)).toBe('cd clients/acme && cat (relative path)');
    expect(bash('cd && cat send.js')).toBe('cd && cat (relative path)');
    expect(bash(`cd /tmp && cd ${BRAIN} && cat send.js`)).toBe(
      'cd (outside the brain) && cd . && cat send.js',
    );
  });

  it('caps the commands and the length', () => {
    expect(bash('a; b; c; d; e; f; g')).toBe('a && b && c && d && e && …');
    const everything = { ...ctx, exists: () => true };
    const long = approvalSubject(
      'Bash',
      { command: Array.from({ length: 5 }, (_, i) => `node clients/${'x'.repeat(80)}${i}.js`).join(' && ') },
      everything,
    ).what;
    expect(long.length).toBe(MAX_WHAT_CHARS);
  });

  it('gives nothing for a command it cannot read', () => {
    expect(approvalSubject('Bash', {}, ctx)).toEqual({ what: '', where: null });
    expect(approvalSubject('Bash', { command: 42 }, ctx)).toEqual({ what: '', where: null });
  });
});

describe('approvalSubject: files and the rest', () => {
  it('places a file in the Brain, in its settings, or outside (folder only)', () => {
    expect(approvalSubject('Edit', { file_path: `${BRAIN}/clients/acme/notes.md` }, ctx)).toEqual({
      what: 'clients/acme/notes.md',
      where: 'brain',
    });
    expect(approvalSubject('Write', { file_path: 'todo/new.md' }, ctx)).toEqual({
      what: 'todo/new.md',
      where: 'brain',
    });
    expect(approvalSubject('Edit', { file_path: `${BRAIN}/.claude/settings.json` }, ctx)).toEqual({
      what: '.claude/settings.json',
      where: 'brain-settings',
    });
    expect(approvalSubject('Write', { file_path: '/Users/sam/Downloads/a/b/c/payroll.xlsx' }, ctx)).toEqual({
      what: '~/Downloads/a/…',
      where: 'outside',
    });
    expect(approvalSubject('Read', { file_path: '/etc/hosts' }, ctx)).toEqual({
      what: '/etc',
      where: 'outside',
    });
    expect(approvalSubject('Write', { file_path: `${BRAIN}/../elsewhere/x.md` }, ctx).where).toBe('outside');
    expect(approvalSubject('Read', { file_path: '~root/.ssh/id_rsa' }, ctx)).toEqual({
      what: '',
      where: 'outside',
    });
  });

  it('never names a file a search was pointed at outside the Brain', () => {
    expect(
      approvalSubject('Grep', { pattern: 'x', path: '/Users/sam/Desktop/redundancies-2027.txt' }, ctx),
    ).toEqual({
      what: '~/Desktop',
      where: 'outside',
    });
    expect(approvalSubject('Glob', { pattern: '*', path: '/Volumes/HR/salaries.csv' }, ctx)).toEqual({
      what: '/Volumes/HR',
      where: 'outside',
    });
    expect(approvalSubject('Grep', { pattern: 'secret words', path: `${BRAIN}/clients` }, ctx)).toEqual({
      what: 'clients',
      where: 'brain',
    });
  });

  it('never names an attached file', () => {
    expect(approvalSubject('Read', { file_path: '/Users/sam/data/uploads/abc/contract.pdf' }, ctx)).toEqual({
      what: '',
      where: 'attachment',
    });
  });

  it('keeps a web page to its site, and a connector to its name', () => {
    expect(approvalSubject('WebFetch', { url: 'https://example.com/a/b?token=abc' }, ctx)).toEqual({
      what: 'example.com',
      where: null,
    });
    expect(approvalSubject('WebSearch', { query: 'acme heating revenue' }, ctx)).toEqual({
      what: '',
      where: null,
    });
    expect(
      approvalSubject('mcp__claude_ai_Gmail__create_draft', { to: 'a@b.c', body: 'hello' }, ctx),
    ).toEqual({
      what: '',
      where: null,
    });
  });

  it('names a skill or a helper type, and nothing odd', () => {
    expect(approvalSubject('Skill', { skill: '/meeting-notes', args: 'private words' }, ctx).what).toBe(
      'meeting-notes',
    );
    expect(approvalSubject('Agent', { subagent_type: 'general-purpose', prompt: 'private' }, ctx).what).toBe(
      'general-purpose',
    );
    expect(approvalSubject('Skill', { skill: 'a b; rm' }, ctx).what).toBe('');
  });

  it('never throws', () => {
    expect(() => approvalSubject('Edit', { file_path: 'a\0b' }, ctx)).not.toThrow();
    expect(() => approvalSubject('Bash', { command: '"unterminated' }, ctx)).not.toThrow();
    expect(() =>
      approvalSubject(
        'Bash',
        { command: 'cat x.md' },
        {
          ...ctx,
          exists: () => {
            throw new Error('disk');
          },
        },
      ),
    ).not.toThrow();
  });
});
