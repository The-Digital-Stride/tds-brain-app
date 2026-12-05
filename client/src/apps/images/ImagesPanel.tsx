import type { LibraryItem } from '../../../../shared/contract.ts';
import { pictureWords } from '../shared/library.ts';
import { DetailActions } from '../shared/parts.tsx';
import { Thumb } from '../shared/Thumb.tsx';
import { dateWords, sizeWords } from '../shared/words.ts';

/** A picture's details: the preview, the actions on it and the facts the file itself holds. The Files panel places it. */
export function ImageDetails({
  image,
  onAsk,
  onOpen,
  onDelete,
}: {
  image: LibraryItem;
  onAsk: () => void;
  /** Null when the picture can't be shown in the viewer. */
  onOpen: (() => void) | null;
  onDelete: () => void;
}) {
  const size = pictureWords(image);
  return (
    <div className="lib-detail">
      <div className="lib-preview">
        <Thumb item={image} width={320} label={`Preview of ${image.name}`} iconSize={32} />
      </div>
      <h3 className="lib-name">{image.name}</h3>
      <DetailActions item={image} name={image.name} onAsk={onAsk} onOpen={onOpen} onDelete={onDelete} />
      <dl className="kv">
        <dt>Type</dt>
        <dd>{image.ext.toUpperCase()}</dd>
        {size ? (
          <>
            <dt>Dimensions</dt>
            <dd>{size}</dd>
          </>
        ) : null}
        <dt>Size</dt>
        <dd>{sizeWords(image.bytes)}</dd>
        <dt>Group</dt>
        <dd>{image.group}</dd>
        <dt>Changed</dt>
        <dd>{dateWords(image.modified)}</dd>
        <dt className="kv-wide">File path</dt>
        <dd className="kv-wide">
          <code className="terminal-cmd">{image.path}</code>
        </dd>
      </dl>
    </div>
  );
}
