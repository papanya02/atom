import React from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './ui/App';
import * as store from './core/store';
import { viewportRef } from './ui/common';

class Boundary extends React.Component<{ children: React.ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="fatal page">
        <b>ATOM hit an unexpected error</b>
        <p>{this.state.error.message}</p>
        <button className="primary" onClick={() => location.reload()}>Reload</button>
      </div>
    );
  }
}

createRoot(document.getElementById('root')!).render(<Boundary><App /></Boundary>);
void store.boot();

// Read-only helpers used by the browser tests.
Object.defineProperty(window, '__atom', {
  value: Object.freeze({
    project: () => structuredClone(store.getState().project),
    state: () => ({ selection: store.getState().selection, tool: store.getState().tool, ready: store.getState().ready }),
    camera: () => structuredClone(viewportRef.current?.cameraState),
    screenOf: (id: string, pin?: string) => viewportRef.current?.screenOf(id, pin),
  }),
});

if ('serviceWorker' in navigator && window.isSecureContext) {
  addEventListener('load', () => { void navigator.serviceWorker.register('./sw.js').catch(() => {}); });
}
