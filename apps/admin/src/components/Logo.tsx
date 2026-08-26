/**
 * A signed update: the arrow is what a person experiences — a new version arriving — and
 * the octagon around it is a seal, because nothing leaves this server unsigned.
 *
 * The arrow is a second subpath under `evenodd` rather than a light-coloured shape on top,
 * so the mark holds on whatever it is placed on. Kept byte-identical to public/favicon.svg.
 */
const SEAL = 'M8.8 2h6.4L22 8.8v6.4L15.2 22H8.8L2 15.2V8.8z';
const ARROW = 'M13.15 6.4h-2.3v5.62H7.9L12 16.9l4.1-4.88h-2.95z';

export function Logo({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <path fill="currentColor" fillRule="evenodd" clipRule="evenodd" d={`${SEAL} ${ARROW}`} />
    </svg>
  );
}
