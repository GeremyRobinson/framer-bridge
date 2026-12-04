// Bridge's mark: four dots together in a square, just touching. Your systems, together.
// step: how many of the four are there; the rest are left as faint places. Filled in the current colour, on a 24 grid.

const DOTS = [[7, 7], [17, 7], [17, 17], [7, 17]];

export function Mark({ step = 4, size }) {
  return (
    <svg className="bmark" viewBox="0 0 24 24" width={size} height={size} aria-hidden="true">
      {DOTS.map(([x, y], i) => <circle key={i} cx={x} cy={y} r="5" className={i < step ? undefined : "off"} />)}
    </svg>
  );
}

