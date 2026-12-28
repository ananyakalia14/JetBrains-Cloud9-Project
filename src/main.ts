// The Phase 1 lean detection harness stays available at `?lab`.
if (new URLSearchParams(window.location.search).has('lab')) {
  void import('./leanLab')
} else {
  void import('./game/app')
}
