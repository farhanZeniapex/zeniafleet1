import React from "react";

/**
 * Keeps one broken screen from unmounting the entire console.
 *
 * Without this, a single render error inside a workspace page took the whole
 * shell down, nav, workspace switcher and all, which reads as "the app is
 * dead" and made unrelated routes look broken during test sweeps. It has
 * happened twice: once on a response-shape mismatch in the government contract
 * detail, once during a Phase B refactor.
 *
 * Reset on navigation: `resetKey` changes with the route, so moving to another
 * page clears the error instead of stranding the user on it.
 */
export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null, info: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    this.setState({ info });
    // keep the real stack in the console for debugging
    console.error("[screen error]", error, info?.componentStack);
  }

  componentDidUpdate(prev) {
    if (prev.resetKey !== this.props.resetKey && this.state.error) {
      this.setState({ error: null, info: null });
    }
  }

  render() {
    if (!this.state.error) return this.props.children;
    const { error, info } = this.state;
    return (
      <div className="screenerr">
        <div className="screenerr__title">This screen failed to render</div>
        <div className="screenerr__sub">
          The rest of the console is still working: use the menu to carry on, or reload this page.
        </div>
        <pre className="screenerr__msg">{String(error && error.message ? error.message : error)}</pre>
        {info?.componentStack && (
          <details className="screenerr__more">
            <summary>Component stack</summary>
            <pre>{info.componentStack.trim()}</pre>
          </details>
        )}
        <div className="screenerr__actions">
          <button className="btn small" onClick={() => this.setState({ error: null, info: null })}>Try again</button>
          <button className="btn ghost small" onClick={() => window.location.reload()}>Reload</button>
        </div>
      </div>
    );
  }
}
