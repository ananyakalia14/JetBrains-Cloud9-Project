// The Phase 1 lean detection harness stays available at `?lab`, the second-monitor board at `?board`.
const params = new URLSearchParams(window.location.search)

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch((error: unknown) => {
      console.warn('Offline app caching is unavailable in this browser.', error)
    })
  })
}

if (params.has('lab')) {
  void import('./leanLab')
} else if (params.has('board')) {
  void import('./board/board')
} else {
  void import('./game/app')
}
