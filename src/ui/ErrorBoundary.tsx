// Top-level crash screen: keeps a bad project/render error from white-screening the app forever.
import { Component, type CSSProperties, type ErrorInfo, type ReactNode } from 'react';
import { setLastProjectId } from '../storage/db';

interface State { error: Error | null }

export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: unknown): State {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  componentDidCatch(error: unknown, info: ErrorInfo): void {
    console.error('[aquila] UI crashed', error, info.componentStack);
  }

  private startNew = async () => {
    try {
      await setLastProjectId(null);
    } catch (e) {
      console.error('[aquila] could not clear last project', e);
    }
    location.reload();
  };

  render() {
    if (!this.state.error) return this.props.children;
    const btn: CSSProperties = {
      font: 'inherit',
      fontWeight: 700,
      padding: '8px 14px',
      border: '2px solid var(--ink)',
      borderRadius: 'var(--radius)',
      boxShadow: 'var(--shadow-sm)',
      cursor: 'pointer',
    };
    return (
      <div role="alert" style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: 16, background: 'var(--bg)', color: 'var(--text)', fontFamily: 'var(--font)' }}>
        <div style={{ maxWidth: 460, background: 'var(--panel)', border: '3px solid var(--ink)', boxShadow: 'var(--shadow)', padding: 24, transform: 'rotate(-0.6deg)' }}>
          <h1 style={{ fontFamily: 'var(--display)', fontSize: 22, margin: '0 0 12px', color: 'var(--accent)' }}>Something broke.</h1>
          <p style={{ margin: '0 0 20px', lineHeight: 1.5 }}>
            Aquila Studio hit an error and stopped drawing the screen. Your saved projects are still in this browser. If reloading
            doesn't help, start a new project — the broken one won't open automatically.
          </p>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <button style={{ ...btn, background: 'var(--accent)', color: 'var(--cloud)' }} onClick={() => void this.startNew()}>
              Start a new project
            </button>
            <button style={{ ...btn, background: 'var(--bg-2)', color: 'var(--text)' }} onClick={() => location.reload()}>
              Reload
            </button>
          </div>
        </div>
      </div>
    );
  }
}
