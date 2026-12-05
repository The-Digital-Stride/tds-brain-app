import { type ReactNode, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { TeamMember } from '../../../../shared/contract.ts';
import { isRestricted } from '../../../../shared/project-visibility.ts';
import type { ProjectCard, ProjectList as ProjectListData } from '../../../../shared/projects-contract.ts';
import { Icon } from '../../shell/Icon.tsx';
import { RestrictedBadge } from '../../shell/RestrictedBadge.tsx';
import { Seg } from '../../shell/Seg.tsx';
import { ShowAllLine } from '../../shell/WorkingOnLine.tsx';
import { clientSlugOf } from '../../state/client-choice.ts';
import { useShowAll } from '../../state/place-fit.ts';
import { useWorkingOn, workingOnLabel } from '../../state/working-on.ts';
import {
  ARCHIVED,
  didYouMean,
  dotState,
  type Filters,
  filterProjects,
  groupProjects,
  NO_FILTERS,
  needsCard,
  ownersIn,
  personName,
  rowMeta,
  STATUS_WORDS,
  STATUSES,
  servicesIn,
  serviceWords,
} from './logic.ts';
import { useProjectChange } from './useChange.ts';

const VIEWS: { value: 'all' | 'mine'; label: string }[] = [
  { value: 'all', label: 'Everyone' },
  { value: 'mine', label: 'Mine' },
];

/** In Working on's client ('' = My projects, the personal ones)? */
function inScope(c: ProjectCard, slug: string | null): boolean {
  return slug === '' ? c.space === 'personal' || c.client === null : c.client === slug;
}

function Select({
  label,
  value,
  onChange,
  any,
  options,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  any: string;
  options: { value: string; label: string }[];
}) {
  const id = useId();
  return (
    <span className="proj-filter">
      <label className="visually-hidden" htmlFor={id}>
        {label}
      </label>
      <select id={id} className="field" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{any}</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </span>
  );
}

function Row({ card, onOpen, current }: { card: ProjectCard; onOpen: () => void; current?: boolean }) {
  const dot = dotState(card.health);
  return (
    <li className="line proj-row">
      <button type="button" className="proj-open" data-focus={`proj:${card.key}`} onClick={onOpen}>
        <span className="dot" data-state={dot} aria-hidden="true" />
        <span className="line-text">
          <span className="line-title">
            {card.title}
            {isRestricted(card) ? <RestrictedBadge /> : null}
            {current ? (
              <>
                <span className="visually-hidden">, </span>
                <span className="badge">Working on</span>
              </>
            ) : null}
          </span>
          <span className="line-meta">{rowMeta(card)}</span>
        </span>
      </button>
    </li>
  );
}

/** The list: grouped by client (personal last), with filters and the Mine view. */
export function ProjectListView({
  data,
  me,
  team,
  clients,
  onOpen,
  action,
}: {
  data: ProjectListData;
  me: string;
  team: readonly TeamMember[] | undefined;
  clients: readonly { slug: string; name: string }[];
  onOpen: (card: ProjectCard) => void;
  /** The primary action (New project): last in the tools row, at the right end. */
  action?: ReactNode;
}) {
  const working = useWorkingOn(clients);
  const [showAll] = useShowAll('projects');
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  // Working on narrows first (a project means its client's projects; My projects means the personal ones), then
  // Mine, the filters and the search. Show all lifts it until Working on changes.
  const slug = working.active ? (clientSlugOf(working.on.client) ?? '') : null;
  const narrowing = slug !== null && !showAll;
  const scope = useMemo(
    () => (narrowing ? data.projects.filter((c) => inScope(c, slug)) : data.projects),
    [data.projects, narrowing, slug],
  );
  const shown = useMemo(() => filterProjects(scope, filters, me), [scope, filters, me]);
  // Matches of the current filters and search that narrowing hides: what Show all would add.
  const elsewhere = useMemo(
    () =>
      slug === null
        ? 0
        : filterProjects(
            data.projects.filter((c) => !inScope(c, slug)),
            filters,
            me,
          ).length,
    [data.projects, slug, filters, me],
  );
  const clientName = workingOnLabel({ client: working.on.client, project: '' }, clients);
  const groups = useMemo(() => groupProjects(shown, clients), [shown, clients]);
  const owners = useMemo(() => ownersIn(data.projects), [data.projects]);
  const services = useMemo(() => servicesIn(data.projects), [data.projects]);
  // Decision 12: archived projects sit outside the count and the empty state; the Archived filter shows them.
  const live = useMemo(() => scope.filter((c) => !c.archived), [scope]);
  const archivedCount = scope.length - live.length;
  const cardless = useMemo(() => live.filter(needsCard).length, [live]);
  const change = useProjectChange();
  const [codesBusy, setCodesBusy] = useState(false);
  const [codesNote, setCodesNote] = useState('');
  const [codesProblem, setCodesProblem] = useState('');
  const searchId = useId();
  const codeless = live.filter((c) => c.refState === 'missing').length;
  const canGiveCodes = data.canRefAll === true && data.canChange && codeless > 0;
  const guesses = useMemo(
    () => (shown.length === 0 && filters.query ? didYouMean(filters.query, scope) : []),
    [shown.length, filters.query, scope],
  );
  const giveCodes = async () => {
    if (codesBusy) return;
    setCodesBusy(true);
    setCodesNote('');
    setCodesProblem('');
    const res = await change({ kind: 'ref', all: true });
    setCodesBusy(false);
    if (!res.ok) {
      setCodesProblem(res.message);
      return;
    }
    const withCode = (cards: readonly ProjectCard[]) => cards.filter((c) => c.ref).length;
    const given = Math.max(0, withCode(res.list.projects) - withCode(data.projects));
    setCodesNote(
      given === 0
        ? 'No projects were given a code.'
        : `${given} project${given === 1 ? ' was' : 's were'} given a code.`,
    );
  };
  const codesNoteRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (codesNote) codesNoteRef.current?.focus();
  }, [codesNote]);
  const set = (patch: Partial<Filters>) => setFilters((f) => ({ ...f, ...patch }));

  return (
    <>
      {cardless > 0 ? (
        <div className="notice" data-level="info" data-shape="box">
          <span>
            {cardless} project{cardless === 1 ? ' needs' : 's need'} a card
          </span>
          <button
            type="button"
            className="btn"
            data-size="small"
            aria-pressed={filters.noCard}
            onClick={() => set({ noCard: !filters.noCard })}
          >
            {filters.noCard ? 'Show all' : 'Show them'}
          </button>
        </div>
      ) : null}
      {canGiveCodes ? (
        <div className="notice" data-level="info" data-shape="box">
          <span>
            {codeless} project{codeless === 1 ? ' has' : 's have'} no code yet
          </span>
          <button
            type="button"
            className="btn"
            data-size="small"
            aria-disabled={codesBusy || undefined}
            onClick={() => void giveCodes()}
          >
            Give projects codes
          </button>
        </div>
      ) : null}
      <div role="status">
        {codesNote ? (
          <p ref={codesNoteRef} className="notice" data-level="info" data-shape="box" tabIndex={-1}>
            {codesNote}
          </p>
        ) : null}
      </div>
      {codesProblem ? (
        <p className="notice" data-level="error" data-shape="box" role="alert">
          {codesProblem}
        </p>
      ) : null}
      <div className="proj-tools">
        <Seg
          label="Show"
          value={filters.mine ? 'mine' : 'all'}
          options={VIEWS}
          onChange={(v) => set({ mine: v === 'mine' })}
        />
        <Select
          label="Status"
          value={filters.status}
          any="Any status"
          options={[
            ...STATUSES.map((s) => ({ value: s, label: STATUS_WORDS[s] })),
            ...(archivedCount > 0 || filters.status === ARCHIVED
              ? [{ value: ARCHIVED, label: 'Archived' }]
              : []),
          ]}
          onChange={(v) => set({ status: v as Filters['status'] })}
        />
        <Select
          label="Account Owner"
          value={filters.owner}
          any="Any Account Owner"
          options={owners.map((o) => ({ value: o, label: personName(o, team) }))}
          onChange={(v) => set({ owner: v })}
        />
        <Select
          label="Service"
          value={filters.service}
          any="Any service"
          options={services.map((s) => ({ value: s, label: serviceWords(s) }))}
          onChange={(v) => set({ service: v })}
        />
        <div className="lib-search">
          <Icon name="search" size={16} />
          <label className="visually-hidden" htmlFor={searchId}>
            Search projects
          </label>
          <input
            id={searchId}
            type="search"
            className="field"
            placeholder="Search by name or code"
            value={filters.query}
            onChange={(e) => set({ query: e.target.value })}
          />
        </div>
        <p className="lib-summary" role="status">
          {filters.status === ARCHIVED
            ? `${shown.length} of ${archivedCount} archived project${archivedCount === 1 ? '' : 's'}`
            : `${shown.length} of ${live.length} project${live.length === 1 ? '' : 's'}`}
        </p>
        {action}
      </div>
      {slug !== null ? (
        <ShowAllLine
          place="projects"
          variant="library"
          noun="projects"
          label={clientName}
          extra={elsewhere > 0 ? `, ${elsewhere} more elsewhere` : ''}
          anyHidden={elsewhere > 0}
        />
      ) : null}
      {live.length === 0 && filters.status !== ARCHIVED ? (
        <p className="proj-note">
          {narrowing
            ? slug === ''
              ? 'You have no personal projects yet.'
              : `No projects for ${clientName} yet.`
            : 'No projects yet. Use New project to add the first one.'}
          {archivedCount > 0 ? (
            <>
              {' '}
              <button type="button" className="link-btn" onClick={() => set({ status: ARCHIVED })}>
                {archivedCount} archived
              </button>
            </>
          ) : null}
        </p>
      ) : shown.length === 0 ? (
        <p className="proj-note">
          No projects match these filters.{' '}
          {guesses.map((g) => (
            <button
              key={g}
              type="button"
              className="btn"
              data-size="small"
              onClick={() => setFilters({ ...NO_FILTERS, query: g })}
            >
              Did you mean {g}?
            </button>
          ))}{' '}
          <button type="button" className="btn" data-size="small" onClick={() => setFilters(NO_FILTERS)}>
            Clear filters
          </button>
          {archivedCount > 0 && filters.status !== ARCHIVED ? (
            <>
              {' '}
              <button type="button" className="link-btn" onClick={() => set({ status: ARCHIVED })}>
                {archivedCount} archived
              </button>
            </>
          ) : null}
        </p>
      ) : (
        <div className="tray lib-tray">
          {groups.map((g) => (
            <section className="card" key={g.id} aria-labelledby={`proj-g-${g.id}`}>
              <div className="card-head">
                <h3 id={`proj-g-${g.id}`}>{g.title}</h3>
                <span className="count">{g.items.length}</span>
              </div>
              <ul className="lib-list">
                {g.items.map((c) => (
                  <Row key={c.key} card={c} current={working.on.project === c.key} onOpen={() => onOpen(c)} />
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
      {data.skippedFolders > 0 ? (
        <p className="proj-note">
          {data.skippedFolders} folder{data.skippedFolders === 1 ? ' was' : 's were'} skipped because the name
          can't be used for a project.
        </p>
      ) : null}
    </>
  );
}
