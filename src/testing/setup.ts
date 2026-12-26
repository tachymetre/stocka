// This environment draws nothing, so there is nothing to scroll or to animate.
HTMLElement.prototype.animate = () => ({}) as Animation;
beforeEach(() => vi.stubGlobal('scrollTo', vi.fn()));

// All spec files share one environment, so every test has to leave it as it was.
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
  document.documentElement.removeAttribute('style');
});
