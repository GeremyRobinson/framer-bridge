// connected.html: where Vercel and Supabase send people back to after they allow Bridge.
// It hands the one-time code to Bridge's server function, keeps the access it gets in
// this browser, and returns to where the person was. It shows itself only while that
// takes a moment, when the person has to confirm, or when something went wrong.

import { createRoot } from "react-dom/client";
import { useEffect, useState } from "react";
import "../styles.css";
import { Mark } from "../ui/brand.jsx";
import { finishConnect, NAMES } from "../lib/connect.js";

const search = location.search;
// The code is used once: it leaves the address bar (and the history) before anything else.
history.replaceState(null, "", location.pathname);
const leave = (to) => location.replace(to || "./");

function Connected() {
  const [s, setS] = useState({ at: "working" });
  const run = (confirmed) => {
    setS((p) => ({ ...p, at: "working" }));
    finishConnect(search, { confirmed }).then(
      (r) => (r.ask ? setS({ at: "ask", service: r.service }) : r.cancelled ? setS({ at: "cancelled", service: r.service, back: r.back }) : leave(r.next || r.back)),
      (err) => setS({ at: "error", message: err.message }),
    );
  };
  useEffect(() => { run(false); }, []);
  const name = NAMES[s.service] || "";
  const back = <button type="button" className="btn primary wide" onClick={() => leave(s.back)}>Back to Bridge</button>;
  return (
    <div className="connected">
      <div className="signin">
        <span className="br-mark"><Mark /></span>
        {s.at === "working" && <><p className="br-title">Connecting…</p><p className="br-sub mu">One moment.</p></>}
        {s.at === "ask" && (
          <>
            <p className="br-title">Connect {name} to Bridge?</p>
            <p className="br-sub mu">Bridge will show this {name} account's deploys and domains, in this browser.</p>
            <div className="br-acts">
              <button type="button" className="btn primary wide" onClick={() => run(true)}>Connect {name}</button>
              <button type="button" className="btn quiet wide" onClick={() => leave()}>Not now</button>
            </div>
          </>
        )}
        {s.at === "cancelled" && <><p className="br-title">{name || "It"} wasn't connected</p><p className="br-sub mu">Nothing was changed.</p><div className="br-acts">{back}</div></>}
        {s.at === "error" && <><p className="br-title">That didn't connect</p><p className="br-sub mu" role="alert">{s.message}</p><div className="br-acts">{back}</div></>}
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")).render(<Connected />);
