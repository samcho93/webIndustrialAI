import { Component as ReactComponent, type ReactNode } from 'react';
export { createRoot } from 'react-dom/client';

/** Last-resort boundary: a bad row or chart must not blank the whole app or strand the user's data. */
export class Component extends ReactComponent<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="crash">
        <h1>화면을 표시하지 못했습니다</h1>
        <p>회사 데이터는 브라우저에 그대로 저장되어 있습니다. 새로고침해 주세요.</p>
        <pre>{this.state.error.message}</pre>
        <button className="btn primary" onClick={() => { location.hash = ''; location.reload(); }}>새로고침</button>
      </div>
    );
  }
}
