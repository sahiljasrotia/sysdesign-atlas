"use client";

import { Component, ReactNode } from "react";

/** Keeps a broken diagram or simulator from taking down the whole lesson page. */
export class VisualBoundary extends Component<{ children: ReactNode; resetKey?: string }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidUpdate(prev: { resetKey?: string }) {
    if (prev.resetKey !== this.props.resetKey && this.state.failed) this.setState({ failed: false });
  }

  render() {
    if (this.state.failed) {
      return (
        <div className="w-warn">
          This visual hit an error.{" "}
          <button className="link-btn" style={{ display: "inline" }} onClick={() => this.setState({ failed: false })}>
            Reload it
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
