import { initials } from '../format.js';

const TONES = 5;

export function Avatar({ name, id }: { name: string; id: string }) {
  const tone = [...id].reduce((sum, char) => sum + char.charCodeAt(0), 0) % TONES;
  return (
    <span className="avatar" data-tone={tone} aria-hidden="true">
      {initials(name)}
    </span>
  );
}
