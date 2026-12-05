import type { LibraryItem } from '../../../../shared/contract.ts';
import { useShell } from '../../shell/ShellProvider.tsx';
import { useStore } from '../../store.tsx';
import { useKeepCurrent, useLibraryData } from '../shared/data.ts';
import type { View } from '../shared/LibraryBrowser.tsx';
import { LibraryBrowser } from '../shared/LibraryBrowser.tsx';
import { useSheetUpload } from '../shared/upload.tsx';
import type { FileType } from './file-types.ts';
import { FILES } from './kind.tsx';
import { fileChatDraft } from './library.ts';
import { type DocsState, docsStore, useDocs } from './store.ts';

/**
 * The Files app: the pictures, documents and links in one library, by folder, on one of seven type tabs,
 * newest first or A to Z. Pictures open as a grid, every other tab as a list; each is remembered apart.
 */
export function FilesSheet() {
  const s = useDocs();
  const { state, dispatch } = useShell();
  const { newChat } = useStore();
  // Both kinds: the server lists them side by side, and the tabs split them.
  const data = useLibraryData(docsStore);
  // A file just uploaded is chosen (its details show in the panel) and brought into view.
  const up = useSheetUpload(data, (item) => docsStore.set({ current: item }), s.current?.id);
  useKeepCurrent(docsStore, data);

  const open = (file: LibraryItem) => {
    docsStore.set({ current: file });
    if (!state.panelOpen) dispatch({ type: 'set-panel', open: true });
  };

  // A file opens in the viewer drawer over the right of the page, the same everywhere in the app.
  const view = (file: LibraryItem) => {
    docsStore.set({ current: file });
    dispatch({
      type: 'open-viewer',
      viewer: { item: file, place: (data.all ? file.group : data.scopeName) || undefined },
    });
  };

  // The browser shows one layout; which of the two remembered ones it is depends on the tab.
  const onImages = s.format === 'image';
  const shown: View = { ...s, layout: onImages ? s.imageLayout : s.layout };
  const change = (patch: Partial<View>) => {
    const { layout, format, ...rest } = patch;
    const next: Partial<DocsState> = { ...(rest as Partial<DocsState>) };
    if (format !== undefined) next.format = format as FileType;
    if (layout) next[onImages ? 'imageLayout' : 'layout'] = layout;
    docsStore.set(next);
  };

  return (
    <LibraryBrowser
      spec={FILES}
      view={shown}
      onView={change}
      data={data}
      pickers={{
        scopes: data.scopes,
        scope: data.scope,
        onScope: (scope) => docsStore.set({ scope }),
      }}
      onChoose={open}
      onOpen={view}
      actions={up.actions}
      upload={up.status}
      selection={{ onAsk: (picked) => newChat({ draft: fileChatDraft(picked) }) }}
    />
  );
}
