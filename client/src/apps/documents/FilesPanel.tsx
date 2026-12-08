import type { LibraryItem } from '../../../../shared/contract.ts';
import { validLink } from '../../../../shared/links.ts';
import { useShell } from '../../shell/ShellProvider.tsx';
import { useStore } from '../../store.tsx';
import { ImageDetails } from '../images/ImagesPanel.tsx';
import { linkSourceWords } from '../links/words.ts';
import { ShareButton } from '../share/ShareButton.tsx';
import { SharedSection } from '../share/SharedSection.tsx';
import { ShareSheet } from '../share/ShareSheet.tsx';
import { shareStore, useShareHost } from '../share/store.ts';
import { liveShare } from '../share/words.ts';
import { artifactWords, validArtifact } from '../shared/artifact-words.ts';
import { DetailActions, focusLibrarySummary } from '../shared/parts.tsx';
import { Thumb } from '../shared/Thumb.tsx';
import { dateWords, sizeWords } from '../shared/words.ts';
import { FORMAT_ICONS } from './icons.ts';
import { fileChatDraft, typeWords } from './library.ts';
import { docsStore, useDocs } from './store.ts';

interface DetailsProps {
  onAsk: () => void;
  onOpen: (() => void) | null;
  onDelete: () => void;
}

/** A document's (or saved link's) details: the preview, the actions on it and the facts the file itself holds. */
function DocDetails({ doc, onAsk, onOpen, onDelete }: DetailsProps & { doc: LibraryItem }) {
  const artifact = validArtifact(doc.artifact);
  const webLink = validLink(doc.link);
  const share = useShareHost(doc, 'panel');
  // The share sheet takes the panel's place while it is open; its Cancel or Done brings the details back.
  if (share.sheet) {
    return (
      <div className="lib-detail">
        <ShareSheet
          item={doc}
          mode={share.sheet.mode}
          place="panel"
          {...(share.sheet.documentId ? { documentId: share.sheet.documentId } : {})}
          onClose={() => shareStore.closeSheet()}
        />
      </div>
    );
  }
  return (
    <div className="lib-detail">
      <div className="lib-preview doc-preview">
        <Thumb
          item={doc}
          width={320}
          label={`Preview of ${doc.title}`}
          icon={FORMAT_ICONS[doc.format ?? 'doc']}
          iconSize={32}
          first
        />
      </div>
      <h3 className="lib-name">{doc.title}</h3>
      <p className="lib-file">{doc.name}</p>
      <DetailActions item={doc} onAsk={onAsk} onOpen={onOpen} onDelete={onDelete} />
      {/* A file with a live share has Add someone in its Shared with client section instead. */}
      {share.data?.shareable && !liveShare(share.data) ? (
        <div className="lib-actions-row">
          <ShareButton item={doc} data={share.data} place="panel" buttonRef={share.button} />
        </div>
      ) : null}
      {webLink ? (
        <div className="lib-actions-row">
          <a className="btn" href={webLink.url} target="_blank" rel="noopener noreferrer">
            Open link
            <span className="visually-hidden"> (opens in a new tab)</span>
          </a>
        </div>
      ) : null}
      <dl className="kv">
        <dt>Type</dt>
        <dd>{typeWords(doc.ext)}</dd>
        {webLink ? null : (
          <>
            <dt>Size</dt>
            <dd>{sizeWords(doc.bytes)}</dd>
          </>
        )}
        <dt>Group</dt>
        <dd>{doc.group}</dd>
        <dt>Changed</dt>
        <dd>{dateWords(doc.modified)}</dd>
        {artifact ? (
          <>
            <dt>Source</dt>
            <dd>{artifactWords(artifact)}</dd>
          </>
        ) : null}
        {webLink ? (
          <>
            <dt>Source</dt>
            <dd>{linkSourceWords(webLink)}</dd>
            {webLink.note ? (
              <>
                <dt>Note</dt>
                <dd>{webLink.note}</dd>
              </>
            ) : null}
          </>
        ) : null}
        <dt className="kv-wide">File path</dt>
        <dd className="kv-wide">
          <code className="terminal-cmd">{doc.path}</code>
        </dd>
      </dl>
      <SharedSection item={doc} data={share.data} place="panel" />
    </div>
  );
}

/** The right panel for the Files app: the chosen file, drawn as a picture or as a document by its kind. */
export function FilesPanel() {
  const { current: file } = useDocs();
  const { newChat, deleteFile, hiddenFileIds } = useStore();
  const { dispatch, modes } = useShell();
  // The file opens in the viewer drawer. A floating panel would sit under it, so it closes; a docked one stays.
  const open = (item: LibraryItem) => {
    if (modes.panelOverlays) dispatch({ type: 'set-panel', open: false });
    dispatch({ type: 'open-viewer', viewer: { item } });
  };
  if (!file || hiddenFileIds.has(file.id))
    return <p className="dock-empty">Choose a file to see its details.</p>;

  const props: DetailsProps = {
    onAsk: () => newChat({ draft: fileChatDraft([file]) }),
    onOpen: file.view ? () => open(file) : null,
    onDelete: () => {
      // A picture is named by its file name, a document by its title.
      if (file.kind === 'image') deleteFile(file, file.name);
      else deleteFile(file);
      docsStore.set({ current: null });
      focusLibrarySummary();
    },
  };
  return file.kind === 'image' ? (
    <ImageDetails image={file} {...props} />
  ) : (
    <DocDetails doc={file} {...props} />
  );
}
