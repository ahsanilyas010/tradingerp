// What people see when a part of TradeDesk fails, instead of a blank page. React takes away the part that failed;
// everything outside the nearest <Catch> goes on working: the menu around a screen, the screen behind a form, and saving
// around the whole workspace.
// Its look does not use the theme or shared components on purpose, because one of those can be what failed.
import { Component } from "react";
import { report } from "../lib/failures.js";
import { linkTo, parseRoute, screenPath } from "../lib/router.js";
import { useSite } from "../lib/site.js";

/** `instead` is what to show after a failure. It gets the other props, plus `told` (did the report arrive, null while sending) and `onAgain`. */
export class Catch extends Component {
  state = { failed: false, told: null };
  static getDerivedStateFromError() { return { failed: true, told: null }; }
  componentDidCatch(error, { componentStack }) { report(error, this.props.part, componentStack).then(told => this.setState({ told })); }
  render() {
    const { instead: Instead, children, ...rest } = this.props;
    return this.state.failed ? <Instead {...rest} told={this.state.told} onAgain={() => this.setState({ failed: false })} /> : children;
  }
}
/** Draws a screen that is a plain function as a step of its own. Called directly, its failure would be its caller's. */
export const Draw = ({ it }) => it();

const button = { background: "#4F46E5", color: "#fff", border: "1.5px solid #4F46E5", borderRadius: 10, padding: "10px 18px", font: "inherit", fontWeight: 700, fontSize: 14, cursor: "pointer", textDecoration: "none" };
const second = { ...button, background: "#fff", color: "#4F46E5" };

function Box({ title, children, actions, told }) {
  const { whatsapp, email } = useSite(), a = { color: "#4F46E5", fontWeight: 700 };
  const text = `Hi, this page of TradeDesk stopped working: ${document.title}`;
  return (
    <div role="alert" style={{ background: "#fff", color: "#0F172A", borderRadius: 16, maxWidth: 460, margin: "0 auto", padding: 26, textAlign: "center", boxShadow: "0 2px 16px rgba(15,23,42,0.12)", fontFamily: "'DM Sans',system-ui,sans-serif", fontSize: 14, lineHeight: 1.6 }}>
      <h2 style={{ margin: "0 0 8px", fontSize: 20 }}>{title}</h2>
      <p style={{ margin: "0 0 18px", color: "#475569" }}>{children}</p>
      <div style={{ display: "flex", gap: 10, justifyContent: "center", flexWrap: "wrap" }}>{actions}</div>
      {told !== null && <p style={{ margin: "18px 0 0", fontSize: 13, color: "#475569" }}>{told ? "We have been told about it. If it stops your work, contact us" : "Please tell us about it"} on <a style={a} href={`https://wa.me/${whatsapp}?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer">WhatsApp</a> or at <a style={a} href={`mailto:${email}`}>{email}</a>.</p>}
    </div>
  );
}

export function ScreenFailed({ told, onAgain }) {
  const at = parseRoute(window.location.pathname), home = screenPath(at.page === "demo" ? `/demo/${at.edition}` : "/app", "dashboard");
  return <Box title="This screen stopped working" told={told} actions={<><button style={button} onClick={onAgain}>Try again</button>{at.screen !== "dashboard" && <a style={second} {...linkTo(home)}>Go to Dashboard</a>}</>}>
    The other screens still work, and records you have already saved are safe. Anything you were typing here has to be entered again.
  </Box>;
}

export const FormFailed = ({ told, onClose }) => (
  <div style={{ position: "fixed", inset: 0, zIndex: 1200, background: "rgba(0,0,0,0.6)", display: "flex", alignItems: "center", padding: 12 }}>
    <Box title="This window stopped working" told={told} actions={<button style={button} onClick={onClose}>Close</button>}>The rest of TradeDesk still works. If you had just pressed Save, check whether your entry is there before you enter it again.</Box>
  </div>
);

export const PageFailed = ({ told, onSignOut }) => (
  <div style={{ minHeight: "100vh", display: "flex", alignItems: "center", padding: 16, boxSizing: "border-box", background: "#F1F5F9" }}>
    <Box title="TradeDesk stopped working" told={told} actions={<><button style={button} onClick={() => window.location.reload()}>Reload the page</button>{onSignOut && <button style={second} onClick={onSignOut}>Sign out</button>}</>}>Reload the page to carry on. Records you have already saved are safe. If you changed something just before this, check that it is there.</Box>
  </div>
);
