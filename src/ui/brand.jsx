// Bridge's mark: four dots, your systems, joined one by one until the ring closes.
// step 1: four dots apart · 2: two joined · 3: four in a chain · 4: the ring, the mark.
// Filled in the current colour, on a 24 grid.

const DOTS = [[12, 4.8], [19.2, 12], [12, 19.2], [4.8, 12]];
const NECK = "M0 -2.87C5.09 -1.5 5.09 -1.5 10.18 -2.87L10.18 2.87C5.09 1.5 5.09 1.5 0 2.87Z";
const TURN = [45, 135, -135, -45];
const NECKS = { 1: 0, 2: 1, 3: 3, 4: 4 };

export function Mark({ step = 4, size }) {
  return (
    <svg className="bmark" viewBox="0 0 24 24" width={size} height={size} aria-hidden="true">
      {DOTS.map(([x, y]) => <circle key={x + "," + y} cx={x} cy={y} r="3.5" />)}
      {DOTS.slice(0, NECKS[step]).map(([x, y], i) => <path key={i} transform={`translate(${x} ${y}) rotate(${TURN[i]})`} d={NECK} />)}
    </svg>
  );
}

/** The mark's four steps in a row, (01) to (04), the last in ink: how Bridge joins things. */
export const Steps = () => (
  <div className="br-steps" aria-hidden="true">
    {[1, 2, 3, 4].map((s) => <span key={s} className="br-step"><span className="sq"><Mark step={s} /></span><span className="n">(0{s})</span></span>)}
  </div>
);

