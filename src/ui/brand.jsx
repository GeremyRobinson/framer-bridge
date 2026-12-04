// Bridge's mark: four dots together in a square, just touching. Your systems, together.
// step: how many of the four are there (the sign-in shows 1 to 4, one by one); the rest
// are left as faint places. Filled in the current colour, on a 24 grid.

const DOTS = [[7, 7], [17, 7], [17, 17], [7, 17]];

export function Mark({ step = 4, size }) {
  return (
    <svg className="bmark" viewBox="0 0 24 24" width={size} height={size} aria-hidden="true">
      {DOTS.map(([x, y], i) => <circle key={i} cx={x} cy={y} r="5" className={i < step ? undefined : "off"} />)}
    </svg>
  );
}

/** The mark's four steps in a row, (01) to (04), the dots arriving one by one. */
export const Steps = () => (
  <div className="br-steps" aria-hidden="true">
    {[1, 2, 3, 4].map((s) => <span key={s} className="br-step"><span className="sq"><Mark step={s} /></span><span className="n">(0{s})</span></span>)}
  </div>
);
