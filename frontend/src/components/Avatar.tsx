// A person's first initial in a soft circle (no photos in the demo).
import { fonts } from '../brand/tokens';

/** onPage: on the warm page background (white circle) rather than inside a white card. */
export function Avatar({ name, size = 44, onPage = false }: { name: string; size?: number; onPage?: boolean }) {
  return (
    <span
      aria-hidden="true"
      style={{
        width: size,
        height: size,
        borderRadius: size,
        flexShrink: 0,
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: onPage ? 'rgb(255,255,255)' : 'rgb(244,243,241)',
        fontFamily: fonts.serif,
        fontSize: size * 0.45,
        color: 'rgb(17,17,17)',
      }}
    >
      {name.trim().charAt(0).toUpperCase()}
    </span>
  );
}
