/** The Sambung mark: a line that was waiting, joined to one that was sent. */
export function Seam() {
  return (
    <svg className="seam" viewBox="0 0 120 40" aria-hidden="true">
      <path className="seam-sent" d="M4 28H44C60 28 60 12 76 12" />
      <path className="seam-waiting" d="M82 12H116" />
    </svg>
  );
}
