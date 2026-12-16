import {
  ADS_ERROR_MESSAGES,
  ADS_ROUTES,
  type AdsAccount,
  type AdsApprovals,
  type AdsBoard,
  type AdsCapabilities,
  type AdsChangeAction,
  type AdsChangeReply,
  type AdsRequests,
  type AdsTaskResultReply,
  type AdsTaskResultRequest,
  type AdsTaskRunReply,
  type AdsTaskRunRequest,
  type AdsTriageReply,
  type ProposalFull,
} from '../../shared/ads-contract.ts';
import type {
  ChatSummaryDraft,
  ChatSummaryDraftRequest,
  UnsavedChatsResponse,
} from '../../shared/chat-summary-contract.ts';
import type { ChatContextDetail } from '../../shared/context-contract.ts';
import type {
  ApiError,
  ApiErrorCode,
  AppPrefs,
  AskedTodoList,
  Bootstrap,
  ChangelogResponse,
  ChangeTodoRequest,
  ChatFileChanges,
  ChatKind,
  ClientGuessRequest,
  ClientGuessResponse,
  ClientPickOutcomeRequest,
  ClientPickReported,
  CompleteTodoRequest,
  DoneTodoList,
  EngineChoices,
  LibraryAllResponse,
  LibraryItem,
  LibraryItemsResponse,
  LibraryKind,
  LibraryListing,
  LibraryRecentResponse,
  LibraryScope,
  LibrarySearchResponse,
  LibraryText,
  OkResponse,
  PermissionReply,
  QuestionReply,
  RenameChatRequest,
  RenameChatResponse,
  SendMessageRequest,
  SessionList,
  SetChatKindRequest,
  StartSessionRequest,
  StartSessionResponse,
  SyncStatus,
  TeamTodo,
  TodoAction,
  TodoHistoryResponse,
  TodoList,
  TodoUploadRequest,
  TodoUploadResponse,
  UploadInfo,
  UploadResponse,
} from '../../shared/contract.ts';
import { ROUTES, UPLOAD_NAME_HEADER } from '../../shared/contract.ts';
import {
  CORTEX_TIME_ROUTES,
  type CortexTimeInstallRequest,
  type CortexTimeInstallResponse,
  type CortexTimeStatus,
} from '../../shared/cortex-time-contract.ts';
import type { HomeMeetingsResponse } from '../../shared/home-meetings-contract.ts';
import {
  SETUP_ROUTES,
  type SetBrainRequest,
  type SetBrainResponse,
  type SetupCandidatesResponse,
} from '../../shared/install-contract.ts';
import { type SavingsSummary, USAGE_SAVINGS_PATH } from '../../shared/kits-contract.ts';
import type {
  ChatLevelRequest,
  LevelTier,
  SetSkillLevelRequest,
  SkillLevels,
  TurnLevel,
} from '../../shared/levels-contract.ts';
import type { LibraryUploadRequest, LibraryUploadResponse } from '../../shared/library-upload-contract.ts';
import type { PageAskRequest } from '../../shared/pages-contract.ts';
import type { PerformanceRefreshReply, PerformanceReport } from '../../shared/performance-contract.ts';
import type { ProjectActivityResponse, ProjectSeenRequest } from '../../shared/project-activity-contract.ts';
import type { ProjectBusinessResponse } from '../../shared/project-business-contract.ts';
import type { ProjectChatsResponse } from '../../shared/project-chats-contract.ts';
import type {
  EmailDraftApproveRequest,
  EmailDraftDismissRequest,
  EmailDraftsResponse,
} from '../../shared/project-email-contract.ts';
import type { ProjectMeetingsResponse } from '../../shared/project-meetings-contract.ts';
import type { ProjectUpdatesResponse } from '../../shared/project-updates-contract.ts';
import type {
  ProjectAction,
  ProjectArtifactRequest,
  ProjectArtifactResponse,
  ProjectFilesResponse,
  ProjectKey,
  ProjectLinkEditRequest,
  ProjectLinkEditResponse,
  ProjectList,
  ProjectMoveCheckResponse,
  ProjectMoveRequest,
  ProjectMoveResult,
  ProjectRemoveCheckResponse,
  ProjectRemoveRequest,
  ProjectRemoveResult,
  ProjectTodosResponse,
  ProjectWebLinkRequest,
  ProjectWebLinkResponse,
  TidyApply,
  TidyList,
} from '../../shared/projects-contract.ts';
import {
  CORTEX_SHARE_ROUTES,
  type CortexShareForFile,
  type CortexShareForScope,
  type CortexShareSendRequest,
  type CortexShareState,
  type ShareLinkUrlAnswer,
  type ShareRecipientInput,
} from '../../shared/share-contract.ts';
import {
  type AddEntryRequest,
  type ConfirmAnswer,
  type ConnectAnswer,
  type DayView,
  type EntryPatchRequest,
  type LogTimeAnswer,
  type LogTimeRequest,
  type NoteTaskAnswer,
  type NoteTaskRequest,
  type ProjectItemAnswer,
  type ProjectItemRequest,
  type ProjectLinkRequest,
  type ProjectLinksAnswer,
  type RemoveTaskRecordRequest,
  type SuggestAnswer,
  TIME_ROUTES,
  type TimerAnswer,
  type TimerAnswerRequest,
  type TimerStartRequest,
  type TimerState,
  type TimeStatus,
  type WorkItemsAnswer,
} from '../../shared/time-contract.ts';
import { type StartUpdateRequest, UPDATE_ROUTES, type UpdateStatus } from '../../shared/update-contract.ts';

/** Every failure from the server, or from reaching it, arrives as one of these. */
export class ApiFailure extends Error {
  readonly code: ApiErrorCode | 'network';
  readonly status: number;
  /** The run's output, sent only with an ads `unknown-outcome` so the person can check the account. */
  readonly output?: string;
  constructor(code: ApiErrorCode | 'network', message: string, status: number, output?: string) {
    super(message);
    this.name = 'ApiFailure';
    this.code = code;
    this.status = status;
    if (output) this.output = output;
  }
  /** A 401 means the page was not opened from the launcher. */
  get notSignedIn(): boolean {
    return this.status === 401;
  }
}

/** `keepalive` lets a request finish after the page closes (used to send held to-dos, files and chat deletes). */
export interface SendOptions {
  keepalive?: boolean;
  /** Aborts the request (the global search drops a search the person has typed past). */
  signal?: AbortSignal;
}

async function request<T>(
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  body?: unknown,
  raw?: { body: BodyInit; headers: Record<string, string> },
  opts?: SendOptions,
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      credentials: 'same-origin',
      keepalive: opts?.keepalive === true,
      ...(opts?.signal ? { signal: opts.signal } : {}),
      // Every changing request (DELETE included) is JSON: the server's request check refuses any that isn't.
      headers: raw
        ? raw.headers
        : method === 'GET'
          ? { Accept: 'application/json' }
          : { 'Content-Type': 'application/json' },
      body: raw ? raw.body : method === 'GET' ? undefined : JSON.stringify(body ?? {}),
    });
  } catch (err) {
    // An aborted request is the caller's own doing: let it through as it is.
    if (opts?.signal?.aborted) throw err;
    throw new ApiFailure('network', 'Could not reach TDS Cortex. Is it still running on this computer?', 0);
  }
  if (!res.ok) {
    let code: ApiErrorCode = res.status === 401 ? 'unauthorised' : 'internal';
    let message = 'Something went wrong. Please try again.';
    let output: string | undefined;
    try {
      const data = (await res.json()) as Partial<ApiError> | { error?: unknown; code?: unknown };
      if (data.error && typeof data.error === 'object') {
        const nested = data.error as ApiError['error'];
        code = nested.code;
        message = nested.message;
        const out = (nested as { output?: unknown }).output;
        if (typeof out === 'string' && out) output = out;
      } else if (typeof data.error === 'string') {
        // A flat `{ error, code }` body (the library delete's contract wording) reads the same way.
        message = data.error;
        if (typeof (data as { code?: unknown }).code === 'string') {
          code = (data as { code: ApiErrorCode }).code;
        }
      }
    } catch {
      // The reply was not JSON; keep the plain defaults.
    }
    throw new ApiFailure(code, message, res.status, output);
  }
  // A 204 (the library delete) has no body to read.
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

/** `task-result` takes the browser's request (the server picks the file); every other change takes AdsRequests. */
type AdsChangeBody<A extends AdsChangeAction> = A extends 'task-result'
  ? AdsTaskResultRequest
  : AdsRequests[A];
type AdsChangeResult<A extends AdsChangeAction> = A extends 'task-result'
  ? AdsTaskResultReply
  : AdsChangeReply;

const adsQuery = (params: Record<string, string>) => `?${new URLSearchParams(params).toString()}`;

export const api = {
  // Ad Manager (plan 2026-11-16-workbench-ad-manager). Apply is never retried; a network failure on it is an
  // unknown outcome, not a plain "could not reach", because the request may have got through.
  adsCapabilities: () => request<AdsCapabilities>('GET', ADS_ROUTES.capabilities),
  adsAccounts: () => request<AdsAccount[]>('GET', ADS_ROUTES.accounts),
  adsApprovals: (client?: string) =>
    request<AdsApprovals>('GET', `${ADS_ROUTES.approvals}${client ? adsQuery({ client }) : ''}`),
  adsProposal: (client: string, id: string) =>
    request<ProposalFull>('GET', `${ADS_ROUTES.proposal}${adsQuery({ client, id })}`),
  adsBoard: (account: string) => request<AdsBoard>('GET', `${ADS_ROUTES.board}${adsQuery({ account })}`),
  adsStandupBrief: (account: string) =>
    request<unknown>('GET', `${ADS_ROUTES.standupBrief}${adsQuery({ account })}`),
  /** The file as a library item, for the file viewer (`{ kind: 'file', item }`). */
  adsFile: (path: string) => request<LibraryItem>('GET', `${ADS_ROUTES.file}${adsQuery({ p: path })}`),
  /** Every account's latest standup verdict, worst first (only when the skill lists ADS_TRIAGE_CAPABILITY). */
  adsTriage: () => request<AdsTriageReply>('GET', ADS_ROUTES.triage),
  adsChange: async <A extends AdsChangeAction>(
    action: A,
    body: AdsChangeBody<A>,
  ): Promise<AdsChangeResult<A>> => {
    try {
      return await request<AdsChangeResult<A>>('POST', ADS_ROUTES.change(action), body);
    } catch (err) {
      if (action === 'apply' && err instanceof ApiFailure && err.code === 'network') {
        throw new ApiFailure('internal', ADS_ERROR_MESSAGES['unknown-outcome'], 0);
      }
      throw err;
    }
  },
  /** Records a task run in the brain (only when the skill lists ADS_TASK_RUNS_CAPABILITY). */
  adsTaskRun: (body: AdsTaskRunRequest) =>
    request<AdsTaskRunReply>('POST', ADS_ROUTES.change('task-run'), body),
  adsClearInflight: (client: string, id: string) =>
    request<OkResponse>('POST', ADS_ROUTES.clearInflight, { client, id }),
  bootstrap: () => request<Bootstrap>('GET', ROUTES.bootstrap),
  todos: () => request<TodoList>('GET', ROUTES.todos),
  /** To-dos passed on to others (its own request: it never blocks or fails `todos`). */
  askedTodos: () => request<AskedTodoList>('GET', ROUTES.askedTodos),
  /** Every finished to-do this person may see, newest first (its own request, like `askedTodos`). */
  doneTodos: () => request<DoneTodoList>('GET', ROUTES.doneTodos),
  /** One teammate's open to-do, read only (404 when it has gone). */
  teamTodo: (id: string) => request<TeamTodo>('GET', `${ROUTES.teamTodo}?id=${encodeURIComponent(id)}`),
  todoHistory: (key: string) =>
    request<TodoHistoryResponse>('GET', `${ROUTES.todoHistory}?key=${encodeURIComponent(key)}`),
  sync: () => request<SyncStatus>('GET', ROUTES.sync),
  changelog: () => request<ChangelogResponse>('GET', ROUTES.changelog),
  /**
   * `scope` and `expect` tick a personal to-do through the brain script. `note` is an update written with the tick
   * (task updates plan, "Add update and mark as done"); the server then runs the script's tick for it too.
   */
  completeTodo: (
    id: string,
    opts?: SendOptions,
    extra?: { scope?: 'personal'; expect?: string; note?: string },
  ) =>
    request<TodoList>(
      'POST',
      ROUTES.completeTodo,
      { id, ...(extra ?? {}) } satisfies CompleteTodoRequest,
      undefined,
      opts,
    ),
  changeTodo: (action: TodoAction, opts?: SendOptions) =>
    request<TodoList>('POST', ROUTES.changeTodo, action satisfies ChangeTodoRequest, undefined, opts),
  /** Files a staged upload into the library and links it to the to-do (release 3). */
  uploadTodoFile: (req: TodoUploadRequest) => request<TodoUploadResponse>('POST', ROUTES.todoUpload, req),
  /** Files a staged upload into a client's or the personal library, or a project (plan 2026-11-26-file-types-and-uploads). */
  libraryUpload: (req: LibraryUploadRequest) =>
    request<LibraryUploadResponse>('POST', ROUTES.libraryUpload, req),
  /** Projects R1 (plan 2026-11-20-projects-system). */
  projects: () => request<ProjectList>('GET', ROUTES.projects),
  /** Chat summaries as project updates (plan 2026-11-24-chat-summary-updates): Claude's draft of the review form. */
  chatSummaryDraft: (req: ChatSummaryDraftRequest) =>
    request<ChatSummaryDraft>('POST', ROUTES.chatSummaryDraft, req),
  /** This Mac's chats for a project that have new messages since they were last saved there. */
  projectUnsavedChats: (key: string) =>
    request<UnsavedChatsResponse>('GET', `${ROUTES.projectUnsavedChats}?key=${encodeURIComponent(key)}`),
  /** Every chat this Mac has for a project, with whether each was saved there (plan 2026-11-26-project-chats-tab). */
  projectChats: (key: string) =>
    request<ProjectChatsResponse>('GET', `${ROUTES.projectChats}?key=${encodeURIComponent(key)}`),
  changeProject: (action: ProjectAction) => request<ProjectList>('POST', ROUTES.projectsChange, action),
  checkProjectMove: (req: Omit<ProjectMoveRequest, 'check' | 'dropPersonal'>) =>
    request<ProjectMoveCheckResponse>('POST', ROUTES.projectsMove, { ...req, check: true }),
  moveProject: (req: Omit<ProjectMoveRequest, 'check'>) =>
    request<ProjectMoveResult>('POST', ROUTES.projectsMove, req),
  /** Archive plan: what archive, unarchive or delete would touch. Writes nothing. */
  checkProjectRemove: (req: Omit<ProjectRemoveRequest, 'check' | 'todos'>) =>
    request<ProjectRemoveCheckResponse>(
      'POST',
      req.action === 'delete' ? ROUTES.projectsDelete : ROUTES.projectsArchive,
      { ...req, check: true },
    ),
  /** Archive, unarchive or delete (with each open to-do's choice). */
  removeProject: (req: Omit<ProjectRemoveRequest, 'check'>) =>
    request<ProjectRemoveResult>(
      'POST',
      req.action === 'delete' ? ROUTES.projectsDelete : ROUTES.projectsArchive,
      req,
    ),
  projectFiles: (key: ProjectKey, kind: LibraryKind) =>
    request<ProjectFilesResponse>(
      'GET',
      `${ROUTES.projectFiles}?key=${encodeURIComponent(key)}&kind=${encodeURIComponent(kind)}`,
    ),
  /** Add a claude.ai page to a project as a link card (the server never fetches claude.ai). */
  projectArtifact: (req: ProjectArtifactRequest) =>
    request<ProjectArtifactResponse>('POST', ROUTES.projectArtifact, req),
  /** Save a web address in a project under a name (the server never visits it). */
  projectWebLink: (req: ProjectWebLinkRequest) =>
    request<ProjectWebLinkResponse>('POST', ROUTES.projectWebLink, req),
  /** Change a saved link (web link or claude.ai card) in place (the server never visits it). */
  projectLinkEdit: (req: ProjectLinkEditRequest) =>
    request<ProjectLinkEditResponse>('POST', ROUTES.projectLinkEdit, req),
  projectUpdates: (key: ProjectKey, before?: string) =>
    request<ProjectUpdatesResponse>(
      'GET',
      `${ROUTES.projectUpdates}?key=${encodeURIComponent(key)}${before ? `&before=${encodeURIComponent(before)}` : ''}`,
    ),
  /** Projects R2 phase 5: emails waiting for this person's OK (optionally only those routed to one project). */
  projectEmailDrafts: (key?: ProjectKey) =>
    request<EmailDraftsResponse>(
      'GET',
      key ? `${ROUTES.projectEmailDrafts}?key=${encodeURIComponent(key)}` : ROUTES.projectEmailDrafts,
    ),
  /** Save one waiting email to a project, or say it is not for a project. */
  projectEmailDraftAct: (req: EmailDraftApproveRequest | EmailDraftDismissRequest) =>
    request<{ ok: true } | { ok: false; code: string; key?: string; byName?: string }>(
      'POST',
      ROUTES.projectEmailDrafts,
      req,
    ),
  /** Projects R2 phase 3: what changed since this person last looked, and what is due soon. */
  projectActivity: (key: ProjectKey) =>
    request<ProjectActivityResponse>('GET', `${ROUTES.projectActivity}?key=${encodeURIComponent(key)}`),
  /** Commits the snapshot a projectActivity read held (by its token). Answers 204. */
  projectSeen: (req: ProjectSeenRequest) => request<void>('POST', ROUTES.projectSeen, req),
  /** Projects R2 phase 4: this person's last and next meeting for the project, from their own calendar. */
  projectMeetings: (key: ProjectKey) =>
    request<ProjectMeetingsResponse>('GET', `${ROUTES.projectMeetings}?key=${encodeURIComponent(key)}`),
  /** The client's business background for a project's Overview (read only; changed in the brain). */
  projectBusiness: (key: ProjectKey) =>
    request<ProjectBusinessResponse>('GET', `${ROUTES.projectBusiness}?key=${encodeURIComponent(key)}`),
  /** Home meetings: every upcoming meeting from this person's own calendar, project or not. */
  homeMeetings: () => request<HomeMeetingsResponse>('GET', ROUTES.homeMeetings),
  projectTodos: (key: ProjectKey) =>
    request<ProjectTodosResponse>('GET', `${ROUTES.projectTodos}?key=${encodeURIComponent(key)}`),
  tidy: () => request<TidyList>('GET', ROUTES.projectsTidy),
  applyTidy: (apply: TidyApply) => request<TidyList>('POST', ROUTES.projectsTidy, apply),
  updatePrefs: (patch: Partial<AppPrefs>, opts?: SendOptions) =>
    request<AppPrefs>('PUT', ROUTES.prefs, patch, undefined, opts),
  engineChoices: () => request<EngineChoices>('GET', ROUTES.engineChoices),
  sessions: () => request<SessionList>('GET', ROUTES.sessions),
  startSession: (req: StartSessionRequest) => request<StartSessionResponse>('POST', ROUTES.sessions, req),
  sendMessage: (id: string, text: string, attachments?: string[]) =>
    request<OkResponse>('POST', ROUTES.sessionMessages(id), {
      text,
      ...(attachments?.length ? { attachments } : {}),
    } satisfies SendMessageRequest),
  answerPermission: (id: string, reply: PermissionReply) =>
    request<OkResponse>('POST', ROUTES.sessionPermission(id), reply),
  answerQuestion: (id: string, reply: QuestionReply) =>
    request<OkResponse>('POST', ROUTES.sessionAnswer(id), reply),
  interrupt: (id: string) => request<OkResponse>('POST', ROUTES.sessionInterrupt(id), {}),
  /** Sends again a message a hook in Claude Code held back. */
  resend: (id: string) => request<OkResponse>('POST', ROUTES.sessionResend(id), {}),
  close: (id: string) => request<OkResponse>('POST', ROUTES.sessionClose(id), {}),
  /** Moves an earlier chat's history to the macOS Bin (the server refuses an open chat). */
  /** Asks Claude, in that chat, to change a page or turn it into a TDS-branded document. */
  askPage: (sessionId: string, key: string, req: PageAskRequest) =>
    request<OkResponse>('POST', ROUTES.chatPageAsk(sessionId, key), req),
  /**
   * Moves an earlier chat to the Mac's Bin. Always `keepalive`: the delete is held for its Undo time first,
   * and closing the page sends it at once, so it must be able to finish while the page goes.
   */
  deletePastChat: (id: string) =>
    request<Record<string, never>>('DELETE', ROUTES.pastSession(id), undefined, undefined, {
      keepalive: true,
    }),
  renameChat: (id: string, title: string) =>
    request<RenameChatResponse>('POST', ROUTES.sessionTitle(id), { title } satisfies RenameChatRequest),
  setChatKind: (id: string, kind: ChatKind) =>
    request<StartSessionResponse>('POST', ROUTES.sessionKind(id), { kind } satisfies SetChatKindRequest),
  /**
   * Deletes a library file (it moves to the brain's holding folder for 30 days). JSON body like every
   * changing request: `{ expect }` (the version the person saw) or `{}`. `keepalive` lets it finish while
   * the page closes. Answers 204.
   */
  deleteLibraryFile: (id: string, expect?: string, opts?: SendOptions) =>
    request<void>('DELETE', ROUTES.libraryItem(id), expect ? { expect } : {}, undefined, opts),
  libraryItems: (ids: string[]) => request<LibraryItemsResponse>('POST', ROUTES.libraryItems, { ids }),
  libraryScopes: () => request<LibraryScope[]>('GET', ROUTES.libraryScopes),
  library: (scope: string) => request<LibraryListing>('GET', ROUTES.library(scope)),
  /** Global search over every library folder the person can see; `kind` is sent as `image` or `doc`. */
  librarySearch: (q: string, kind: LibraryKind, opts?: SendOptions) =>
    request<LibrarySearchResponse>(
      'GET',
      `${ROUTES.librarySearch}?q=${encodeURIComponent(q)}&kind=${kind === 'document' ? 'doc' : 'image'}`,
      undefined,
      undefined,
      opts,
    ),
  /** The Files area's All work view: every client and shared file, newest first (never personal). */
  libraryAll: () => request<LibraryAllResponse>('GET', ROUTES.libraryAll),
  /** Home's Recent documents / images: the newest files of one kind, optionally one project's or one library's. */
  libraryRecent: (kind: LibraryKind, project?: string, scope?: string, opts?: SendOptions) =>
    request<LibraryRecentResponse>(
      'GET',
      `${ROUTES.libraryRecent}?kind=${kind === 'document' ? 'doc' : 'image'}${
        project ? `&project=${encodeURIComponent(project)}` : ''
      }${scope ? `&scope=${encodeURIComponent(scope)}` : ''}`,
      undefined,
      undefined,
      opts,
    ),
  libraryText: (id: string) => request<LibraryText>('GET', ROUTES.libraryText(id)),
  chatFileChanges: (sessionId: string, key: string) =>
    request<ChatFileChanges>('GET', ROUTES.sessionFileChanges(sessionId, key)),
  clientGuess: (req: ClientGuessRequest) => request<ClientGuessResponse>('POST', ROUTES.clientGuess, req),
  /** Counted in the app's data folder only; a failure is ignored by the caller. */
  clientPickOutcome: (outcome: ClientPickReported) =>
    request<Record<string, never>>('POST', ROUTES.clientPickOutcome, {
      outcome,
    } satisfies ClientPickOutcomeRequest),
  performance: () => request<PerformanceReport>('GET', ROUTES.performance),
  performanceRefresh: () => request<PerformanceRefreshReply>('POST', ROUTES.performanceRefresh),
  skillLevels: () => request<SkillLevels>('GET', ROUTES.skillLevels),
  setSkillLevel: (req: SetSkillLevelRequest) => request<SkillLevels>('POST', ROUTES.skillLevels, req),
  setChatLevel: (sessionId: string, tier: LevelTier | null) =>
    request<{ level: TurnLevel }>('POST', ROUTES.chatLevel(sessionId), {
      tier,
    } satisfies ChatLevelRequest),
  chatContext: (sessionId: string) => request<ChatContextDetail>('GET', ROUTES.chatContext(sessionId)),
  /** Tokens saved and reused, for Settings. */
  usageSavings: () => request<SavingsSummary>('GET', USAGE_SAVINGS_PATH),
  updateStatus: () => request<UpdateStatus>('GET', UPDATE_ROUTES.status),
  updateCheck: () => request<UpdateStatus>('POST', UPDATE_ROUTES.check),
  updateStart: () =>
    request<UpdateStatus>('POST', UPDATE_ROUTES.start, { confirm: true } satisfies StartUpdateRequest),
  // My day (plan 2026-11-28-time-my-day): owners and scouts only; anyone else gets a 404.
  // Cortex Time, the menu bar app: owners and scouts on a Mac; anyone else gets a 404. The POST body is always `{}`.
  cortexTimeStatus: () => request<CortexTimeStatus>('GET', CORTEX_TIME_ROUTES.status),
  cortexTimeInstall: () =>
    request<CortexTimeInstallResponse>(
      'POST',
      CORTEX_TIME_ROUTES.install,
      {} satisfies CortexTimeInstallRequest,
    ),
  // Share with client (plan 2026-12-07-share-with-clients). Cortex's own server holds the Toolbox token; the browser
  // only ever talks to these routes. Every changing call is a JSON POST, so the server's request check accepts it.
  shareState: () => request<CortexShareState>('GET', CORTEX_SHARE_ROUTES.state),
  shareForFile: (item: string) =>
    request<CortexShareForFile>('GET', `${CORTEX_SHARE_ROUTES.forFile}?item=${encodeURIComponent(item)}`),
  shareForScope: (scope: string) =>
    request<CortexShareForScope>('GET', `${CORTEX_SHARE_ROUTES.forScope}?scope=${encodeURIComponent(scope)}`),
  shareSend: (req: CortexShareSendRequest) =>
    request<CortexShareForFile>('POST', CORTEX_SHARE_ROUTES.send, req),
  shareUpdate: (req: { item: string; documentId: string; notify: boolean }) =>
    request<CortexShareForFile>('POST', CORTEX_SHARE_ROUTES.update, req),
  shareAddRecipients: (req: {
    item: string;
    documentId: string;
    recipients: ShareRecipientInput[];
    confirmedOffList: boolean;
    message?: string;
  }) => request<CortexShareForFile>('POST', CORTEX_SHARE_ROUTES.addRecipients, req),
  shareStop: (req: { item: string; documentId: string }) =>
    request<CortexShareForFile>('POST', CORTEX_SHARE_ROUTES.stop, req),
  shareLinkOff: (req: { item: string; linkId: string }) =>
    request<CortexShareForFile>('POST', CORTEX_SHARE_ROUTES.linkOff, req),
  shareResend: (req: { item: string; linkId: string }) =>
    request<CortexShareForFile>('POST', CORTEX_SHARE_ROUTES.resend, req),
  /** The secret link, asked for only when someone presses Copy link. */
  shareLinkUrl: (req: { linkId: string }) =>
    request<ShareLinkUrlAnswer>('POST', CORTEX_SHARE_ROUTES.linkUrl, req),
  timeStatus: () => request<TimeStatus>('GET', TIME_ROUTES.status),
  timeConnect: () => request<ConnectAnswer>('POST', TIME_ROUTES.connect),
  timeDisconnect: () => request<TimeStatus>('POST', TIME_ROUTES.disconnect),
  timeAddress: (url: string | null) => request<TimeStatus>('POST', TIME_ROUTES.address, { url }),
  timeWorkItems: (refresh = false) =>
    request<WorkItemsAnswer>('GET', `${TIME_ROUTES.workItems}${refresh ? '?refresh=1' : ''}`),
  timeDay: (date: string) => request<DayView>('GET', TIME_ROUTES.day(date)),
  timeRefresh: (date: string) => request<DayView>('POST', TIME_ROUTES.refresh(date)),
  timeAddEntry: (date: string, req: AddEntryRequest) =>
    request<DayView>('POST', TIME_ROUTES.entries(date), req),
  timeChangeEntry: (date: string, id: string, req: EntryPatchRequest) =>
    request<DayView>('PATCH', TIME_ROUTES.entry(date, id), req),
  timeDeleteEntry: (date: string, id: string, asPrivate: boolean) =>
    request<DayView>('DELETE', `${TIME_ROUTES.entry(date, id)}${asPrivate ? '?private=1' : ''}`),
  timeConfirm: (date: string) => request<ConfirmAnswer>('POST', TIME_ROUTES.confirm(date)),
  // "Suggest from chat" (decision 33): changes nothing on the server.
  timeSuggest: (date: string, id: string) => request<SuggestAnswer>('POST', TIME_ROUTES.suggest(date, id)),
  // Log time and the timer (plan 2026-11-30-time-log-and-timer). `timer` is also the server's heartbeat.
  timeTimer: () => request<TimerState>('GET', TIME_ROUTES.timer),
  timeTimerStart: (req: TimerStartRequest) => request<TimerState>('POST', TIME_ROUTES.timerStart, req),
  timeTimerStop: () => request<TimerAnswer>('POST', TIME_ROUTES.timerStop, {}),
  // Pause and Resume (plan 2026-11-30-timer-chip-pause): the timer stays running; worked time leaves pauses out.
  timeTimerPause: () => request<TimerState>('POST', TIME_ROUTES.timerPause, {}),
  timeTimerResume: () => request<TimerState>('POST', TIME_ROUTES.timerResume, {}),
  timeTimerAnswer: (req: TimerAnswerRequest) => request<TimerAnswer>('POST', TIME_ROUTES.timerAnswer, req),
  timeLog: (req: LogTimeRequest) => request<LogTimeAnswer>('POST', TIME_ROUTES.log, req),
  // Task records in My day (plan 2026-12-10-task-records-in-my-day): a prompt to add time, never time itself.
  timeNoteTask: (req: NoteTaskRequest) => request<NoteTaskAnswer>('POST', TIME_ROUTES.taskRecords, req),
  timeRemoveTaskRecord: (date: string, req: RemoveTaskRecordRequest) =>
    request<DayView>('POST', TIME_ROUTES.taskRecordRemove(date), req),
  timeProjectLinks: () => request<ProjectLinksAnswer>('GET', TIME_ROUTES.projectLinks),
  timeProjectItem: (req: ProjectItemRequest) =>
    request<ProjectItemAnswer>('POST', TIME_ROUTES.projectItem, req),
  timeSetProjectLink: (req: ProjectLinkRequest) =>
    request<ProjectLinksAnswer>('POST', TIME_ROUTES.projectLinks, req),
  getSetupCandidates: () => request<SetupCandidatesResponse>('GET', SETUP_ROUTES.candidates),
  saveBrainFolder: (path: string) =>
    request<SetBrainResponse>('PUT', SETUP_ROUTES.brain, { path } satisfies SetBrainRequest),
};

/** Sends one file's bytes to the app's staging folder. It goes with a message later, by its id. */
export async function uploadFile(file: File | Blob, name: string): Promise<UploadInfo> {
  const { upload } = await request<UploadResponse>('POST', ROUTES.uploads, undefined, {
    body: file,
    headers: { 'Content-Type': 'application/octet-stream', [UPLOAD_NAME_HEADER]: encodeURIComponent(name) },
  });
  return upload;
}

/** Deletes an upload that was never sent. `keepalive` lets it finish while the page is going away. */
export async function discardUpload(id: string, keepalive = false): Promise<void> {
  try {
    await fetch(ROUTES.uploadDiscard(id), {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
      keepalive,
    });
  } catch {
    // The staging folder sweeps unsent files anyway.
  }
}

/** The URL for the one event stream a tab holds. */
export function streamUrl(sessionId: string | null, after: number): string {
  return ROUTES.stream(sessionId, after, true, true, true);
}

/** The file name in a Content-Disposition header (plain or RFC 5987 form), or null. */
export function dispositionName(header: string | null): string | null {
  if (!header) return null;
  const star = /filename\*\s*=\s*(?:UTF-8|utf-8)''([^;]+)/.exec(header);
  if (star?.[1]) {
    try {
      return decodeURIComponent(star[1].trim());
    } catch {
      // fall through to the plain form
    }
  }
  const plain = /filename\s*=\s*(?:"([^"]+)"|([^;]+))/.exec(header);
  const name = (plain?.[1] ?? plain?.[2] ?? '').trim();
  return name || null;
}

/**
 * Fetches a TDS-branded copy of a page (same-origin GET) and saves it through a temporary object URL.
 * `partial` is true when the server could not make it fully self-contained (`X-Page-Self-Contained`).
 * Throws an `ApiFailure` when the fetch fails.
 */
export async function downloadBranded(path: string, title: string): Promise<{ partial: boolean }> {
  let res: Response;
  try {
    res = await fetch(path, { method: 'GET', credentials: 'same-origin', headers: { Accept: 'text/html' } });
  } catch {
    throw new ApiFailure('network', 'Could not reach TDS Cortex. Is it still running on this computer?', 0);
  }
  if (!res.ok) {
    throw new ApiFailure('internal', "Couldn't download the page. Please try again.", res.status);
  }
  const blob = await res.blob();
  const fallback = `${title.replace(/[^\w .-]+/g, '').trim() || 'page'}-tds.html`;
  const name = dispositionName(res.headers.get('Content-Disposition')) ?? fallback;
  const url = URL.createObjectURL(blob);
  try {
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return { partial: res.headers.get('X-Page-Self-Contained') === 'partial' };
}
